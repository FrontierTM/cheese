import type { Account, ConnectionSettings, FieldErrors } from "@shared/contracts/models";
import { isValidForgeFml, normalizeForgeFml } from "@shared/protocol/forge";
import {
  configuredForgeFmlSuffix,
  MINECRAFT_26_4_PROTOCOL,
  maxHandshakeHostLength,
  versionSupportsHandshakeQueryProperties,
} from "@shared/protocol/handshake";

const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,30}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IPV4_PATTERN = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const HOSTNAME_LABEL = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;

export function isValidUsername(value: string): boolean {
  return USERNAME_PATTERN.test(value);
}

export function isValidUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export function isValidIpv4(value: string): boolean {
  return IPV4_PATTERN.test(value);
}

/** Accepts an IPv4 address or a DNS hostname (no scheme, port or path). */
export function isValidHost(value: string): boolean {
  const host = value.trim();
  if (host.length === 0 || host.length > 253) return false;
  if (isValidIpv4(host)) return true;
  // A dotted numeric string that is not a valid IPv4 address is not a hostname.
  if (/^[0-9.]+$/.test(host)) return false;

  const labels = host.endsWith(".") ? host.slice(0, -1).split(".") : host.split(".");
  return labels.length > 0 && labels.every((label) => HOSTNAME_LABEL.test(label));
}

export function isValidPort(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 65535;
}

export type TargetAddressParseResult =
  | { ok: true; host: string; port?: number }
  | { ok: false; error: "required" | "invalid_host" | "invalid_port" };

/**
 * Parses a target entry: an IPv4 address or DNS hostname, optionally with an
 * explicit `:port`. A bare host leaves `port` undefined so main can try a DNS
 * SRV lookup before falling back to the Port field.
 */
export function parseTargetAddress(value: string): TargetAddressParseResult {
  const raw = value.trim();
  if (!raw) return { ok: false, error: "required" };
  if (raw.includes("/")) return { ok: false, error: "invalid_host" };

  const colon = raw.indexOf(":");
  if (colon === -1) {
    return isValidHost(raw) ? { ok: true, host: raw } : { ok: false, error: "invalid_host" };
  }
  if (colon !== raw.lastIndexOf(":")) {
    return { ok: false, error: "invalid_host" };
  }

  const host = raw.slice(0, colon).trim();
  const portText = raw.slice(colon + 1);
  if (!isValidHost(host)) return { ok: false, error: "invalid_host" };
  if (!/^\d{1,5}$/.test(portText)) return { ok: false, error: "invalid_port" };
  const port = Number(portText);
  if (!isValidPort(port)) return { ok: false, error: "invalid_port" };
  return { ok: true, host, port };
}

export function normalizeUuid(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Usernames are unique per account mode: an offline account and a Microsoft
 * account may share the same username, but duplicates within one mode are
 * rejected case-insensitively.
 */
export function findDuplicateUsername(
  accounts: readonly Account[],
  username: string,
  mode: Account["mode"],
  exceptId?: string,
): Account | undefined {
  const needle = username.trim().toLowerCase();
  return accounts.find(
    (account) =>
      account.id !== exceptId && account.mode === mode && account.username.toLowerCase() === needle,
  );
}

export function validateOfflineUsername(
  username: string,
  accounts: readonly Account[],
): string | undefined {
  const value = username.trim();
  if (!isValidUsername(value)) {
    return "Use 3–30 letters, numbers or underscores.";
  }
  if (findDuplicateUsername(accounts, value, "offline")) {
    return "An offline account with this username already exists.";
  }
  return undefined;
}

function validateRequiredHost(value: string, label: string): string | undefined {
  const host = value.trim();
  if (!host) return `${label} is required.`;
  if (!isValidHost(host)) return `Enter a valid ${label.toLowerCase()} (IPv4 or hostname).`;
  return undefined;
}

function validatePort(value: number, label: string): string | undefined {
  if (!isValidPort(value)) return `${label} must be between 1 and 65535.`;
  return undefined;
}

export function validateSettings(
  settings: ConnectionSettings,
  accounts: readonly Account[],
  versions: readonly string[],
): FieldErrors {
  const errors: FieldErrors = {};

  const parsedTarget = parseTargetAddress(settings.targetHost);
  if (!parsedTarget.ok) {
    errors.targetHost =
      parsedTarget.error === "required"
        ? "Target server is required."
        : parsedTarget.error === "invalid_port"
          ? "Enter a valid target port between 1 and 65535."
          : "Enter a valid target server (IPv4, hostname or host:port).";
  }
  if (!parsedTarget.ok || parsedTarget.port === undefined) {
    const targetPort = validatePort(settings.targetPort, "Port");
    if (targetPort) errors.targetPort = targetPort;
  }

  if (!settings.version) {
    errors.version = "Select a Minecraft version.";
  } else if (versions.length > 0 && !versions.includes(settings.version)) {
    errors.version = "This version is not supported.";
  }

  const listenHost = validateRequiredHost(settings.listenHost, "Listen IP");
  if (listenHost) errors.listenHost = listenHost;

  const listenPort = validatePort(settings.listenPort, "Listen port");
  if (listenPort) errors.listenPort = listenPort;

  if (settings.spoofHost.trim() && !isValidHost(settings.spoofHost)) {
    errors.spoofHost = "Enter a valid IP address or hostname, or leave it empty.";
  }

  if (settings.spoofUuid.trim() && !isValidUuid(settings.spoofUuid.trim())) {
    errors.spoofUuid = "Use the 8-4-4-4-12 hex UUID format, or leave it empty.";
  }

  const forgeFml = normalizeForgeFml(settings.forgeFml);
  if (!isValidForgeFml(forgeFml)) {
    errors.forgeFml = "Use 1–64 printable ASCII characters without spaces, or leave it empty.";
  } else if (forgeFml) {
    const host =
      settings.spoofHost.trim() ||
      (parsedTarget.ok ? parsedTarget.host : settings.targetHost.trim());
    if (isValidHost(host)) {
      const protocolVersion = versionSupportsHandshakeQueryProperties(settings.version)
        ? MINECRAFT_26_4_PROTOCOL
        : 0;
      const maxLength = maxHandshakeHostLength(protocolVersion);
      const suffix = configuredForgeFmlSuffix(forgeFml, protocolVersion);
      if (host.length + suffix.length > maxLength) {
        errors.forgeFml = `The handshake host plus Forge FML marker must be ${maxLength} characters or fewer.`;
      }
    }
  }

  const selected = accounts.find((account) => account.id === settings.selectedAccountId);
  if (!selected) {
    errors.selectedAccountId = "Select an account before starting.";
  }

  return errors;
}

export function hasErrors(errors: FieldErrors): boolean {
  return Object.values(errors).some(Boolean);
}
