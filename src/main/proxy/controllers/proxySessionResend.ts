import type { ProtocolState } from "@shared/contracts/models";
import { isControlState, UNSAFE_RESEND_PACKETS } from "./proxySessionSupport";

export const RESEND_MISSING_TARGET_REASON = "The target server connection is not available.";

export interface ResendCheck {
  state: ProtocolState;
  name: string;
  sessionActive: boolean;
  targetAvailable: boolean;
  targetEnded: boolean;
  targetState: ProtocolState;
}

/** Return the user-facing refusal reason for a resend attempt, or null when safe. */
export function resendRejection(check: ResendCheck): string | null {
  if (!check.sessionActive) {
    return "The session for this packet is no longer active.";
  }
  if (isControlState(check.state)) {
    return "Handshake, status and login packets cannot be resent safely.";
  }
  if (UNSAFE_RESEND_PACKETS.has(check.name)) {
    return "Session control packets such as configuration or disconnect messages cannot be resent.";
  }
  if (!check.targetAvailable) {
    return RESEND_MISSING_TARGET_REASON;
  }
  if (check.targetEnded) {
    return "The connection for this packet has already closed.";
  }
  if (check.targetState !== check.state) {
    return `This packet belongs to the ${check.state} state, but the session is now in ${check.targetState}.`;
  }
  return null;
}
