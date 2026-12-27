import type {
  Account,
  ActionResult,
  AppPreferences,
  ConnectionSettings,
  VersionCatalog,
} from "@shared/contracts/models";
import { readLogSettingsInput } from "@shared/settings/logging";
import {
  generateMcpAuthToken,
  readMcpSettingsInput,
  sanitizeMcpSettings,
} from "@shared/settings/mcp";
import { readUiPreferencesInput } from "@shared/settings/uiPreferences";
import { isRecord } from "@shared/validation/guards";
import { fail, ok } from "@/main/actionResult";
import { DEFAULT_VERSION, isSupportedVersion } from "@/main/protocol/catalog";
import { defaultSettings, PreferencesStore, SettingsStore } from "@/main/storage/AppStorage";
import { readSettingsShape } from "./settingsInput";

export interface AppSettingsServiceOptions {
  dataDir: string;
  catalog: VersionCatalog;
  listAccounts: () => Account[];
}

/** Owns persisted connection settings and app preferences, including RPC validation. */
export class AppSettingsService {
  private readonly settingsStore: SettingsStore;
  private readonly preferencesStore: PreferencesStore;
  private readonly catalog: VersionCatalog;
  private settings: ConnectionSettings;
  private preferences: AppPreferences;

  constructor(private readonly options: AppSettingsServiceOptions) {
    this.catalog = options.catalog;
    this.settingsStore = new SettingsStore(options.dataDir, options.catalog.defaultVersion);
    this.preferencesStore = new PreferencesStore(options.dataDir);
    this.settings = this.normalizeStoredSettings(this.settingsStore.get());
    this.preferences = this.preferencesStore.get();
    if (!this.preferences.mcp.authToken) {
      // Upgrade older preferences files with a ready-to-use local MCP token.
      this.preferences = this.preferencesStore.save({
        ...this.preferences,
        mcp: { ...this.preferences.mcp, authToken: generateMcpAuthToken() },
      });
    }
  }

  getSettings(): ConnectionSettings {
    return { ...this.settings };
  }

  getPreferences(): AppPreferences {
    return structuredClone(this.preferences);
  }

  private normalizeStoredSettings(stored: ConnectionSettings): ConnectionSettings {
    const accounts = this.options.listAccounts();
    const fallback = defaultSettings(this.catalog.defaultVersion);
    const version = isSupportedVersion(stored.version)
      ? stored.version
      : this.catalog.defaultVersion || DEFAULT_VERSION;
    const selectedAccountId = accounts.some((account) => account.id === stored.selectedAccountId)
      ? stored.selectedAccountId
      : null;

    return {
      ...fallback,
      ...stored,
      version,
      selectedAccountId,
    };
  }

  saveStartSettings(settings: ConnectionSettings): ConnectionSettings {
    this.settings = this.settingsStore.save(settings);
    return this.getSettings();
  }

  selectAccount(accountId: string | null): ConnectionSettings {
    this.settings = this.settingsStore.save({
      ...this.settings,
      selectedAccountId: accountId,
    });
    return this.getSettings();
  }

  updateSettings(input: unknown): ActionResult<{ settings: ConnectionSettings }> {
    const parsed = readSettingsShape(input);
    if (!parsed) {
      return fail("invalid_settings", "Invalid settings", "The settings payload is malformed.");
    }

    const next: ConnectionSettings = {
      ...parsed,
      targetHost: parsed.targetHost,
      targetPort: Number.isFinite(parsed.targetPort) ? Math.trunc(parsed.targetPort) : 0,
      listenPort: Number.isFinite(parsed.listenPort) ? Math.trunc(parsed.listenPort) : 0,
      version: isSupportedVersion(parsed.version) ? parsed.version : this.catalog.defaultVersion,
      selectedAccountId: this.options
        .listAccounts()
        .some((account) => account.id === parsed.selectedAccountId)
        ? parsed.selectedAccountId
        : null,
    };

    try {
      this.settings = this.settingsStore.save(next);
    } catch (error) {
      return fail(
        "settings_save_failed",
        "Could not save settings",
        "Cheese could not write your connection settings to app data.",
        "Check that the app data folder is writable, then try again.",
        error instanceof Error ? error.message : String(error),
      );
    }
    return ok({ settings: this.getSettings() });
  }

  updatePreferences(
    input: unknown,
  ): ActionResult<{ preferences: AppPreferences; previous: AppPreferences }> {
    if (!isRecord(input)) {
      return fail(
        "invalid_preferences",
        "Invalid settings",
        "The preferences payload is malformed.",
      );
    }
    const { transferRedirects, chatSigning } = input;
    if (
      transferRedirects !== "ask" &&
      transferRedirects !== "allow" &&
      transferRedirects !== "deny"
    ) {
      return fail(
        "invalid_preferences",
        "Check the settings",
        "Choose Ask every time, Always allow, or Block for transfer redirects.",
      );
    }
    if (chatSigning !== "auto" && chatSigning !== "off") {
      return fail(
        "invalid_preferences",
        "Check the settings",
        "Choose Automatic or Off for secure chat signing.",
      );
    }
    const logging = readLogSettingsInput(input.logging);
    if (!logging.ok) {
      return fail("invalid_preferences", "Check the logging settings", logging.message);
    }
    const ui = readUiPreferencesInput(input.ui);
    if (!ui.ok) {
      return fail("invalid_preferences", "Check the interface settings", ui.message);
    }
    const mcp = readMcpSettingsInput(input.mcp);
    if (!mcp.ok) {
      return fail("invalid_preferences", "Check the MCP settings", mcp.message);
    }

    const previous = this.preferences;
    let saved: AppPreferences;
    try {
      saved = this.preferencesStore.save({
        transferRedirects,
        chatSigning,
        logging: logging.settings,
        ui: ui.ui,
        mcp: sanitizeMcpSettings(mcp.settings),
      });
    } catch (error) {
      return fail(
        "preferences_save_failed",
        "Could not save settings",
        "Cheese could not write your settings to app data.",
        "Check that the app data folder is writable, then try again.",
        error instanceof Error ? error.message : String(error),
      );
    }
    this.preferences = saved;
    return ok({ preferences: this.getPreferences(), previous });
  }

  /** Persist a previous snapshot (used to roll back a settings change that failed to apply). */
  restorePreferences(preferences: AppPreferences): void {
    this.preferences = this.preferencesStore.save(preferences);
  }

  saveTransferRedirectPreference(
    policy: AppPreferences["transferRedirects"],
  ): ActionResult<{ preferences: AppPreferences }> {
    try {
      this.preferences = this.preferencesStore.save({
        ...this.preferences,
        transferRedirects: policy,
      });
    } catch (error) {
      return fail(
        "preferences_save_failed",
        "Could not save transfer preference",
        "Cheese could not write your preferences to app data.",
        "Check that the app data folder is writable, then try again.",
        error instanceof Error ? error.message : String(error),
      );
    }
    return ok({ preferences: this.getPreferences() });
  }
}
