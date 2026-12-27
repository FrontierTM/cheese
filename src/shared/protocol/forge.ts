export const MAX_FORGE_FML_LENGTH = 64;

export const FORGE_FML_PRESETS = [
  { value: "FML", era: "1.7–1.12.2" },
  { value: "FML2", era: "1.13–1.17.x" },
  { value: "FML3", era: "1.18–1.20.1" },
  { value: "FORGE", era: "1.20.4+" },
] as const;

const MARKER_PATTERN = /^[\x21-\x7e]+$/;

/**
 * Normalises the marker typed in settings. Accepts plain tokens such as
 * `FML3` as well as the escaped/actual NUL-wrapped notation pasted from
 * protocol notes (for example `\0FML3\0`).
 */
export function normalizeForgeFml(value: string): string {
  let marker = value.trim();
  while (marker.startsWith("\\0") || marker.startsWith("\0")) {
    marker = marker.startsWith("\\0") ? marker.slice(2) : marker.slice(1);
    marker = marker.trimStart();
  }
  while (marker.endsWith("\\0") || marker.endsWith("\0")) {
    marker = marker.endsWith("\\0") ? marker.slice(0, -2) : marker.slice(0, -1);
    marker = marker.trimEnd();
  }
  return marker.trim();
}

export function isValidForgeFml(value: string): boolean {
  const marker = normalizeForgeFml(value);
  if (!marker) return true;
  if (marker.length > MAX_FORGE_FML_LENGTH) return false;
  return MARKER_PATTERN.test(marker);
}

/**
 * Builds the suffix appended to the upstream handshake `serverHost`.
 * Legacy FML/FML2/FML3 markers are NUL-delimited on both sides; modern
 * FORGE markers (and custom tokens) use a leading NUL only.
 */
export function forgeFmlHandshakeSuffix(value: string): string {
  const marker = normalizeForgeFml(value);
  if (!marker) return "";
  return /^FML\d*$/.test(marker) ? `\0${marker}\0` : `\0${marker}`;
}

export function appendForgeFmlMarker(host: string, value: string): string {
  return `${host}${forgeFmlHandshakeSuffix(value)}`;
}

/** Human-readable escaped suffix, e.g. `\0FML3\0`. */
export function describeForgeFmlSuffix(value: string): string {
  return forgeFmlHandshakeSuffix(value).replaceAll("\0", "\\0");
}
