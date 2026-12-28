import { mkdirSync, readFileSync } from "node:fs";
import { readCodecDefinition, type StoredCustomCodec } from "@shared/codecs";
import {
  type Account,
  type AppPreferences,
  type ConnectionSettings,
  DEFAULT_APP_PREFERENCES,
  type FilterConfigSnapshot,
  type FilterFileSnapshot,
} from "@shared/contracts/models";
import { sanitizeFilterFileState } from "@shared/filters/filterConfig";
import {
  createDefaultInterceptConfig,
  type InterceptConfig,
  sanitizeInterceptConfig,
} from "@shared/intercept";
import { readScriptRecord, type ScriptRecord } from "@shared/scripts";
import {
  createDefaultLogSettings,
  type LogSettings,
  sanitizeLogSettings,
} from "@shared/settings/logging";
import {
  createDefaultMcpSettings,
  type McpSettings,
  sanitizeMcpSettings,
} from "@shared/settings/mcp";
import {
  createDefaultUiPreferences,
  sanitizeUiPreferences,
  type UiPreferences,
} from "@shared/settings/uiPreferences";
import { findDuplicateUsername } from "@shared/validation/validation";
import Conf from "conf";
import { z } from "zod";

const accountSchema = z.object({
  id: z.string().min(1),
  mode: z.enum(["offline", "microsoft"]),
  username: z.string().min(1),
  uuid: z.string().min(1),
  authKey: z.string().min(1).optional(),
  createdAt: z.number(),
});

const settingsSchema = z.object({
  targetHost: z.string(),
  targetPort: z.number().int(),
  version: z.string(),
  listenHost: z.string(),
  listenPort: z.number().int(),
  spoofHost: z.string(),
  spoofUuid: z.string(),
  forgeFml: z.string().default(""),
  selectedAccountId: z.string().nullable(),
});

const preferencesFileSchema = z.object({
  transferRedirects: z.enum(["ask", "allow", "deny"]).default("ask"),
  chatSigning: z.enum(["auto", "off"]).default("auto"),
});

const preferencesLoadSchema = z.object({
  transferRedirects: z.enum(["ask", "allow", "deny"]).catch("ask"),
  chatSigning: z.enum(["auto", "off"]).catch("auto"),
});

const codecsFileSchema = z.object({
  codecs: z.array(z.unknown()),
});

const scriptsFileSchema = z.object({
  scripts: z.array(z.unknown()),
});

export function defaultSettings(defaultVersion: string): ConnectionSettings {
  return {
    targetHost: "play.trexmine.com",
    targetPort: 25565,
    version: defaultVersion,
    listenHost: "127.0.0.1",
    listenPort: 25565,
    spoofHost: "",
    spoofUuid: "",
    forgeFml: "",
    selectedAccountId: null,
  };
}

export class SettingsStore {
  private readonly conf: Conf<{ settings: ConnectionSettings }>;
  private readonly fallback: ConnectionSettings;

  constructor(dataDir: string, defaultVersion: string) {
    mkdirSync(dataDir, { recursive: true });
    this.fallback = defaultSettings(defaultVersion);
    this.conf = new Conf<{ settings: ConnectionSettings }>({
      cwd: dataDir,
      configName: "settings",
      defaults: { settings: this.fallback },
    });
  }

  get(): ConnectionSettings {
    const parsed = settingsSchema.safeParse(this.conf.get("settings"));
    return parsed.success ? parsed.data : { ...this.fallback };
  }

  save(settings: ConnectionSettings): ConnectionSettings {
    const validated = settingsSchema.parse(settings);
    this.conf.set("settings", validated);
    return validated;
  }
}

/**
 * App-wide preferences stored in `preferences.json`: transfer redirects,
 * secure chat signing, logging settings (file saving is off by default), and
 * interface scale/Monitor split width.
 */
export class PreferencesStore {
  private readonly conf: Conf<AppPreferences>;

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true });
    this.conf = new Conf<AppPreferences>({
      cwd: dataDir,
      configName: "preferences",
      defaults: {
        transferRedirects: DEFAULT_APP_PREFERENCES.transferRedirects,
        chatSigning: DEFAULT_APP_PREFERENCES.chatSigning,
        logging: createDefaultLogSettings(),
        ui: createDefaultUiPreferences(),
        mcp: createDefaultMcpSettings(),
      },
    });
  }

  private fallback(): AppPreferences {
    return {
      transferRedirects: DEFAULT_APP_PREFERENCES.transferRedirects,
      chatSigning: DEFAULT_APP_PREFERENCES.chatSigning,
      logging: createDefaultLogSettings(),
      ui: createDefaultUiPreferences(),
      mcp: createDefaultMcpSettings(),
    };
  }

  get(): AppPreferences {
    try {
      const parsed = preferencesLoadSchema.parse({
        transferRedirects: this.conf.get("transferRedirects"),
        chatSigning: this.conf.get("chatSigning"),
      });
      return {
        transferRedirects: parsed.transferRedirects,
        chatSigning: parsed.chatSigning,
        logging: sanitizeLogSettings(this.conf.get("logging")),
        ui: sanitizeUiPreferences(this.conf.get("ui")),
        mcp: sanitizeMcpSettings(this.conf.get("mcp")),
      };
    } catch {
      return this.fallback();
    }
  }

  save(preferences: AppPreferences): AppPreferences {
    const validated = preferencesFileSchema.parse({
      transferRedirects: preferences.transferRedirects,
      chatSigning: preferences.chatSigning,
    });
    const logging: LogSettings = sanitizeLogSettings(preferences.logging);
    const ui: UiPreferences = sanitizeUiPreferences(preferences.ui);
    const mcp: McpSettings = sanitizeMcpSettings(preferences.mcp);
    const next: AppPreferences = {
      transferRedirects: validated.transferRedirects,
      chatSigning: validated.chatSigning,
      logging,
      ui,
      mcp,
    };
    this.conf.set({
      transferRedirects: next.transferRedirects,
      chatSigning: next.chatSigning,
      logging: next.logging,
      ui: next.ui,
      mcp: next.mcp,
    });
    return next;
  }
}

export class AccountStore {
  private readonly conf: Conf<{ accounts: Account[] }>;

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true });
    this.conf = new Conf<{ accounts: Account[] }>({
      cwd: dataDir,
      configName: "accounts",
      defaults: { accounts: [] },
    });
  }

  list(): Account[] {
    const raw = this.conf.get("accounts");
    if (!Array.isArray(raw)) return [];
    const accounts: Account[] = [];
    for (const entry of raw) {
      const parsed = accountSchema.safeParse(entry);
      if (parsed.success) accounts.push(parsed.data);
    }
    return accounts;
  }

  add(account: Account): void {
    if (findDuplicateUsername(this.list(), account.username, account.mode)) {
      throw new Error(
        account.mode === "offline"
          ? "An offline account with this username already exists."
          : "A Microsoft account with this username already exists.",
      );
    }
    const accounts = this.list();
    accounts.push(account);
    this.conf.set("accounts", accounts);
  }

  remove(id: string): Account | undefined {
    const accounts = this.list();
    const removed = accounts.find((account) => account.id === id);
    if (!removed) return undefined;
    this.conf.set(
      "accounts",
      accounts.filter((account) => account.id !== id),
    );
    return removed;
  }
}

/**
 * Saved filter rules, recent searches, view-only hidden packet type lists,
 * capture detail levels, and named profiles stored together in `filters.json`.
 * Reads sanitize every field so hand-edited or corrupt files degrade safely.
 */
export class FilterStore {
  private readonly conf: Conf<FilterFileSnapshot>;

  constructor(
    dataDir: string,
    private readonly allowedVersions?: readonly string[],
  ) {
    mkdirSync(dataDir, { recursive: true });
    this.conf = new Conf<FilterFileSnapshot>({
      cwd: dataDir,
      configName: "filters",
    });
  }

  /** Load and sanitize the complete filter configuration from disk. */
  load(): FilterFileSnapshot {
    try {
      return sanitizeFilterFileState(this.conf.store, this.allowedVersions);
    } catch {
      return sanitizeFilterFileState({}, this.allowedVersions);
    }
  }

  /** Persist live rules/config plus profiles atomically in one file write. */
  saveConfig(config: FilterConfigSnapshot): FilterConfigSnapshot {
    const validated = sanitizeFilterFileState(config, this.allowedVersions);
    this.conf.set({
      filters: validated.filters,
      hiddenPacketTypes: validated.hiddenPacketTypes,
      detailLevels: validated.detailLevels,
      profiles: validated.profiles,
      activeProfileId: validated.activeProfileId,
    });
    return {
      filters: validated.filters,
      hiddenPacketTypes: validated.hiddenPacketTypes,
      detailLevels: validated.detailLevels,
      profiles: validated.profiles,
      activeProfileId: validated.activeProfileId,
    };
  }

  saveRecentSearches(recents: string[]): string[] {
    this.conf.set({ recentSearches: recents });
    return recents;
  }

  /** Raw file text for external-change detection; null when unreadable/missing. */
  readRawText(): string | null {
    try {
      return readFileSync(this.conf.path, "utf8");
    } catch {
      return null;
    }
  }
}

/** Custom declarative codec manifests, stored in `codecs.json`. */
export class CodecStore {
  private readonly conf: Conf<{ codecs: unknown[] }>;

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true });
    this.conf = new Conf<{ codecs: unknown[] }>({
      cwd: dataDir,
      configName: "codecs",
      defaults: { codecs: [] },
    });
  }

  list(): StoredCustomCodec[] {
    try {
      const parsed = codecsFileSchema.safeParse({ codecs: this.conf.get("codecs") });
      if (!parsed.success) return [];
      const codecs: StoredCustomCodec[] = [];
      for (const raw of parsed.data.codecs) {
        const read = readCodecDefinition(raw);
        if (!read.ok) continue;
        const record = raw as Record<string, unknown>;
        codecs.push({
          ...read.codec,
          enabled: record.enabled !== false,
          createdAt: typeof record.createdAt === "number" ? record.createdAt : 0,
          updatedAt: typeof record.updatedAt === "number" ? record.updatedAt : 0,
        });
      }
      return codecs;
    } catch {
      return [];
    }
  }

  saveAll(codecs: readonly StoredCustomCodec[]): StoredCustomCodec[] {
    const validated = codecsFileSchema.parse({ codecs: [...codecs] });
    this.conf.set("codecs", validated.codecs);
    return [...codecs];
  }
}

/** Event-driven JavaScript scripts, stored in `scripts.json`. */
export class ScriptStore {
  private readonly conf: Conf<{ scripts: unknown[] }>;

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true });
    this.conf = new Conf<{ scripts: unknown[] }>({
      cwd: dataDir,
      configName: "scripts",
      defaults: { scripts: [] },
    });
  }

  list(): ScriptRecord[] {
    try {
      const parsed = scriptsFileSchema.safeParse({ scripts: this.conf.get("scripts") });
      if (!parsed.success) return [];
      const scripts: ScriptRecord[] = [];
      for (const raw of parsed.data.scripts) {
        const record = readScriptRecord(raw);
        if (record) scripts.push(record);
      }
      return scripts;
    } catch {
      return [];
    }
  }

  saveAll(scripts: readonly ScriptRecord[]): ScriptRecord[] {
    const validated = scriptsFileSchema.parse({ scripts: [...scripts] });
    this.conf.set("scripts", validated.scripts);
    return [...scripts];
  }
}

/** Intercept pause rules and enable toggle, stored in `intercept.json`. */
export class InterceptStore {
  private readonly conf: Conf<{ config: unknown }>;

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true });
    this.conf = new Conf<{ config: unknown }>({
      cwd: dataDir,
      configName: "intercept",
      defaults: { config: createDefaultInterceptConfig() },
    });
  }

  load(): InterceptConfig {
    try {
      return sanitizeInterceptConfig(this.conf.get("config"));
    } catch {
      return createDefaultInterceptConfig();
    }
  }

  save(config: InterceptConfig): InterceptConfig {
    const sanitized = sanitizeInterceptConfig(config);
    this.conf.set("config", sanitized);
    return sanitized;
  }
}
