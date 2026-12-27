import type { PacketDirection, ProtocolState } from "@shared/contracts/models";

export const PROTOCOL_STATES: readonly ProtocolState[] = [
  "handshaking",
  "status",
  "login",
  "configuration",
  "play",
];

export interface StateMeta {
  /** Presentable label, e.g. "Handshake". */
  label: string;
  chip: string;
  dot: string;
}

export const STATE_META: Record<ProtocolState, StateMeta> = {
  handshaking: {
    label: "Handshake",
    chip: "border-amber-400/30 bg-amber-400/[0.08] text-amber-300",
    dot: "bg-amber-300",
  },
  status: {
    label: "Status",
    chip: "border-sky-400/30 bg-sky-400/[0.08] text-sky-300",
    dot: "bg-sky-300",
  },
  login: {
    label: "Login",
    chip: "border-orange-400/30 bg-orange-400/[0.08] text-orange-300",
    dot: "bg-orange-300",
  },
  configuration: {
    label: "Configuration",
    chip: "border-lime-400/30 bg-lime-400/[0.08] text-lime-300",
    dot: "bg-lime-300",
  },
  play: {
    label: "Play",
    chip: "border-teal-400/30 bg-teal-400/[0.08] text-teal-300",
    dot: "bg-teal-300",
  },
};

export function stateLabel(state: ProtocolState): string {
  return STATE_META[state].label;
}

export interface DirectionMeta {
  label: string;
  text: string;
  chip: string;
  rail: string;
  tile: string;
}

export const DIRECTION_META: Record<PacketDirection, DirectionMeta> = {
  incoming: {
    label: "Incoming",
    text: "text-mint",
    chip: "border-mint/30 bg-mint/[0.08] text-mint",
    rail: "bg-mint/60",
    tile: "border-mint/20 bg-mint/[0.08] text-mint",
  },
  outgoing: {
    label: "Outgoing",
    text: "text-coral",
    chip: "border-coral/30 bg-coral/[0.08] text-coral",
    rail: "bg-coral/60",
    tile: "border-coral/20 bg-coral/[0.08] text-coral",
  },
};

export function isResendableState(state: ProtocolState): boolean {
  return state === "configuration" || state === "play";
}
