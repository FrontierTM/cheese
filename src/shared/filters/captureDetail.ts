import type {
  CaptureDetailLevel,
  CaptureDetailLevels,
  PacketDirection,
  ProtocolState,
} from "@shared/contracts/models";
import { isRecord } from "@shared/validation/guards";
import { PACKET_DIRECTION_ORDER, PROTOCOL_STATE_ORDER } from "./hiddenPackets";

export const CAPTURE_DETAIL_LEVEL_ORDER: readonly CaptureDetailLevel[] = [
  "full",
  "metadata",
  "off",
];

export const DEFAULT_CAPTURE_DETAIL_LEVEL: CaptureDetailLevel = "full";

export interface CaptureDetailLevelMeta {
  level: CaptureDetailLevel;
  label: string;
  shortLabel: string;
  description: string;
}

export const CAPTURE_DETAIL_LEVEL_META: Record<CaptureDetailLevel, CaptureDetailLevelMeta> = {
  full: {
    level: "full",
    label: "Full detail",
    shortLabel: "Full",
    description: "Keep raw bytes and decoded fields for inspection, search, save, and resend.",
  },
  metadata: {
    level: "metadata",
    label: "Metadata only",
    shortLabel: "Metadata",
    description:
      "Keep the summary and size only; raw bytes and decoded fields are dropped on arrival.",
  },
  off: {
    level: "off",
    label: "Skip capture",
    shortLabel: "Skip",
    description: "Drop matching packets before they enter the capture buffer.",
  },
};

const PROTOCOL_STATES = PROTOCOL_STATE_ORDER;
const PACKET_DIRECTIONS = PACKET_DIRECTION_ORDER;

export function isCaptureDetailLevel(value: unknown): value is CaptureDetailLevel {
  return (
    typeof value === "string" && (CAPTURE_DETAIL_LEVEL_ORDER as readonly string[]).includes(value)
  );
}

/**
 * Validate an untrusted detail-level table from an RPC/import. Missing cells
 * default to `full`, but any provided cell with a bad value rejects the whole
 * payload instead of silently changing capture behavior.
 */
export function readCaptureDetailLevels(value: unknown): CaptureDetailLevels | null {
  if (!isRecord(value)) return null;
  const result = createDefaultCaptureDetailLevels();
  for (const state of PROTOCOL_STATES) {
    if (!(state in value)) continue;
    const rawState = value[state];
    if (!isRecord(rawState)) return null;
    for (const direction of PACKET_DIRECTIONS) {
      if (!(direction in rawState)) continue;
      const level = rawState[direction];
      if (!isCaptureDetailLevel(level)) return null;
      result[state][direction] = level;
    }
  }
  return result;
}

export function createDefaultCaptureDetailLevels(): CaptureDetailLevels {
  const result = {} as CaptureDetailLevels;
  for (const state of PROTOCOL_STATES) {
    result[state] = {
      incoming: DEFAULT_CAPTURE_DETAIL_LEVEL,
      outgoing: DEFAULT_CAPTURE_DETAIL_LEVEL,
    };
  }
  return result;
}

/**
 * Sanitize persisted or externally edited detail levels. Missing, unknown, or
 * malformed cells fall back to `full` so a corrupt config never drops traffic
 * unexpectedly.
 */
export function sanitizeCaptureDetailLevels(value: unknown): CaptureDetailLevels {
  const result = createDefaultCaptureDetailLevels();
  if (!isRecord(value)) return result;
  for (const state of PROTOCOL_STATES) {
    const rawState = value[state];
    if (!isRecord(rawState)) continue;
    const target = result[state];
    for (const direction of PACKET_DIRECTIONS) {
      const rawLevel = rawState[direction];
      if (isCaptureDetailLevel(rawLevel)) target[direction] = rawLevel;
    }
  }
  return result;
}

export function detailLevelFor(
  levels: CaptureDetailLevels,
  state: ProtocolState,
  direction: PacketDirection,
): CaptureDetailLevel {
  return levels[state]?.[direction] ?? DEFAULT_CAPTURE_DETAIL_LEVEL;
}

/** Return a deep-cloned table with one state/direction cell replaced. */
export function withCaptureDetailLevel(
  levels: CaptureDetailLevels,
  state: ProtocolState,
  direction: PacketDirection,
  level: CaptureDetailLevel,
): CaptureDetailLevels {
  const next = sanitizeCaptureDetailLevels(levels);
  next[state][direction] = level;
  return next;
}

export function countNonDefaultCaptureDetailLevels(levels: CaptureDetailLevels): number {
  let count = 0;
  for (const state of PROTOCOL_STATES) {
    for (const direction of PACKET_DIRECTIONS) {
      if (levels[state]?.[direction] !== DEFAULT_CAPTURE_DETAIL_LEVEL) count += 1;
    }
  }
  return count;
}
