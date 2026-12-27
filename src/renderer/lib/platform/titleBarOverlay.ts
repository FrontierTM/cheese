import type { BunMessages } from "@shared/contracts/rpc";

export type TitleBarOverlayState = BunMessages["titleBarOverlay"];

let state: TitleBarOverlayState = { hovered: false, pressed: false };
const listeners = new Set<() => void>();

export function setTitleBarOverlayState(next: TitleBarOverlayState): void {
  if (state.hovered === next.hovered && state.pressed === next.pressed) return;
  state = { hovered: next.hovered, pressed: next.pressed };
  for (const listener of listeners) listener();
}

export function subscribeTitleBarOverlay(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getTitleBarOverlayState(): TitleBarOverlayState {
  return state;
}
