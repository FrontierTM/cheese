import { forgeFmlHandshakeSuffix, normalizeForgeFml } from "./forge";

/** Minecraft 26.4 (protocol 778) introduced handshake host query properties. */
export const MINECRAFT_26_4_PROTOCOL = 778;
export const MAX_HANDSHAKE_HOST_LENGTH = 255;
export const MAX_HANDSHAKE_HOST_LENGTH_26_4 = 1024;

/** Milestone versions whose labels start at 26.4 (for example 26.4.1). */
const QUERY_PROPERTIES_VERSION = /^(\d+)\.(\d+)/;

const KNOWN_FORGE_MARKER = /^(?:FML\d*|FORGE\d*)$/;
const PRINTABLE_ASCII = /^[\x21-\x7e]+$/;

export function supportsHandshakeQueryProperties(protocolVersion: number): boolean {
  return protocolVersion >= MINECRAFT_26_4_PROTOCOL;
}

/**
 * Shared version-label check used by validation in both processes. The
 * protocol-number check is authoritative once a session starts.
 */
export function versionSupportsHandshakeQueryProperties(version: string): boolean {
  const match = QUERY_PROPERTIES_VERSION.exec(version.trim());
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > 26 || (major === 26 && minor >= 4);
}

export function maxHandshakeHostLength(protocolVersion: number): number {
  return supportsHandshakeQueryProperties(protocolVersion)
    ? MAX_HANDSHAKE_HOST_LENGTH_26_4
    : MAX_HANDSHAKE_HOST_LENGTH;
}

export interface ParsedClientHandshakeHost {
  /** Hostname before the first marker/query separator. */
  host: string;
  /** Known Forge NUL marker token (`FML`, `FML2`, `FML3`, `FORGE`, `FORGEN`). */
  forgeFml: string | null;
  /** Raw 26.4+ query string including its leading `?`, or an empty string. */
  queryProperties: string;
  /** Whether the query appeared before the Forge marker in the client host. */
  queryBeforeMarker: boolean;
}

function isKnownForgeMarker(token: string): boolean {
  return KNOWN_FORGE_MARKER.test(token);
}

function isValidQueryProperties(raw: string): boolean {
  return raw.startsWith("?") && raw.length > 1 && PRINTABLE_ASCII.test(raw);
}

/**
 * Splits a client handshake host into the base hostname plus only the safe,
 * recognised suffix components: known Forge NUL markers and 26.4+ query
 * properties (including reserved `_id`/`_o` and Forge's `FORGE=0`). Unknown
 * NUL payloads such as BungeeCord forwarding fields are deliberately dropped.
 */
export function parseClientHandshakeHost(
  serverHost: string,
  protocolVersion: number,
): ParsedClientHandshakeHost {
  const allowQuery = supportsHandshakeQueryProperties(protocolVersion);
  let firstSpecial = serverHost.indexOf("\0");
  if (allowQuery) {
    const queryIndex = serverHost.indexOf("?");
    if (queryIndex !== -1 && (firstSpecial === -1 || queryIndex < firstSpecial)) {
      firstSpecial = queryIndex;
    }
  }
  if (firstSpecial === -1) {
    return {
      host: serverHost,
      forgeFml: null,
      queryProperties: "",
      queryBeforeMarker: false,
    };
  }

  let marker: string | null = null;
  let queryProperties = "";
  let markerOrder = -1;
  let queryOrder = -1;
  let order = 0;
  let index = firstSpecial;

  while (index < serverHost.length) {
    const char = serverHost[index];
    if (char === "\0") {
      index += 1;
      continue;
    }

    if (allowQuery && char === "?") {
      const nul = serverHost.indexOf("\0", index);
      const end = nul === -1 ? serverHost.length : nul;
      const raw = serverHost.slice(index, end);
      if (queryOrder === -1 && isValidQueryProperties(raw)) {
        queryProperties = raw;
        queryOrder = order;
        order += 1;
      }
      index = end;
      continue;
    }

    const nul = serverHost.indexOf("\0", index);
    const nulEnd = nul === -1 ? serverHost.length : nul;
    const queryStart = allowQuery ? serverHost.indexOf("?", index) : -1;
    if (queryStart !== -1 && queryStart < nulEnd) {
      const token = serverHost.slice(index, queryStart);
      if (marker === null && isKnownForgeMarker(token)) {
        marker = token;
        markerOrder = order;
        order += 1;
        index = queryStart;
        continue;
      }
      // An unknown NUL payload might contain question marks; skip it whole so
      // it cannot inject a query property into the upstream handshake.
      index = nulEnd;
      continue;
    }

    const token = serverHost.slice(index, nulEnd);
    if (marker === null && isKnownForgeMarker(token)) {
      marker = token;
      markerOrder = order;
      order += 1;
    }
    index = nulEnd;
  }

  return {
    host: serverHost.slice(0, firstSpecial),
    forgeFml: marker,
    queryProperties,
    queryBeforeMarker: queryOrder !== -1 && (markerOrder === -1 || queryOrder < markerOrder),
  };
}

function decodeQueryComponent(raw: string): string {
  try {
    return decodeURIComponent(raw.replaceAll("+", " "));
  } catch {
    return raw;
  }
}

/** Sets a 26.4 query property, keeping all other raw property pairs intact. */
export function setQueryProperty(query: string, key: string, value: string): string {
  const raw = query.startsWith("?") ? query.slice(1) : query;
  const parts = raw ? raw.split("&").filter((part) => part.length > 0) : [];
  const encodedPair = `${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
  let replaced = false;
  const next: string[] = [];
  for (const part of parts) {
    const equals = part.indexOf("=");
    const rawKey = equals === -1 ? part : part.slice(0, equals);
    if (decodeQueryComponent(rawKey) === key) {
      if (!replaced) {
        next.push(encodedPair);
        replaced = true;
      }
      continue;
    }
    next.push(part);
  }
  if (!replaced) next.push(encodedPair);
  return `?${next.join("&")}`;
}

/** Forge 26.4+ moved the marker into the `FORGE=<netVersion>` query property. */
export function modernForgeQueryValue(marker: string): string | null {
  const match = /^FORGE(?:=?(\d*))?$/.exec(marker);
  if (!match) return null;
  const value = match[1] ?? "";
  return value.length > 0 ? value : "0";
}

/** Suffix a configured marker adds to a bare host for the given protocol. */
export function configuredForgeFmlSuffix(value: string, protocolVersion: number): string {
  const marker = normalizeForgeFml(value);
  if (!marker) return "";
  const modernValue = supportsHandshakeQueryProperties(protocolVersion)
    ? modernForgeQueryValue(marker)
    : null;
  return modernValue !== null ? `?FORGE=${modernValue}` : forgeFmlHandshakeSuffix(marker);
}

export interface UpstreamHandshakeHostOptions {
  targetHost: string;
  spoofHost?: string;
  configuredForgeFml?: string;
  clientServerHost?: string;
  /** Protocol number actually sent in the upstream handshake. */
  protocolVersion: number;
}

function assembleHandshakeHost(
  base: string,
  marker: string,
  query: string,
  queryBeforeMarker: boolean,
): string {
  const markerSuffix = marker ? forgeFmlHandshakeSuffix(marker) : "";
  if (!query) return `${base}${markerSuffix}`;
  if (!markerSuffix) return `${base}${query}`;
  return queryBeforeMarker ? `${base}${query}${markerSuffix}` : `${base}${markerSuffix}${query}`;
}

/**
 * Builds the upstream handshake `serverHost`.
 *
 * - A spoof host is an explicit override: client suffixes and query
 *   properties are not inherited, while an explicitly configured Forge FML
 *   marker is still applied.
 * - Otherwise the client's known Forge marker and 26.4+ query properties are
 *   preserved and appended to the target host.
 * - A configured Forge FML marker overrides the client's marker. On 26.4+,
 *   modern `FORGE`/`FORGE<n>` markers become the `FORGE=<n>` query property.
 */
export function buildUpstreamHandshakeHost(options: UpstreamHandshakeHostOptions): string {
  const spoofHost = options.spoofHost?.trim() ?? "";
  const base = spoofHost || options.targetHost;
  const allowQuery = supportsHandshakeQueryProperties(options.protocolVersion);
  const configured = normalizeForgeFml(options.configuredForgeFml ?? "");
  const modernQueryValue = allowQuery && configured ? modernForgeQueryValue(configured) : null;

  const build = (includeClientSuffix: boolean): string => {
    const parsed =
      includeClientSuffix && !spoofHost && options.clientServerHost
        ? parseClientHandshakeHost(options.clientServerHost, options.protocolVersion)
        : { host: "", forgeFml: null, queryProperties: "", queryBeforeMarker: false };
    let marker = configured || parsed.forgeFml || "";
    let query = allowQuery ? parsed.queryProperties : "";
    if (modernQueryValue !== null) {
      marker = "";
      query = setQueryProperty(query, "FORGE", modernQueryValue);
    }
    return assembleHandshakeHost(base, marker, query, parsed.queryBeforeMarker);
  };

  const full = build(true);
  const max = maxHandshakeHostLength(options.protocolVersion);
  if (full.length <= max) return full;

  // A longer upstream target can push a preserved client suffix over the
  // protocol limit. Keep the configured marker/query if it fits, else use the
  // bare host so the session can still start.
  const configuredOnly = build(false);
  if (configuredOnly.length <= max) return configuredOnly;
  return base;
}
