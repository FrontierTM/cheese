import { describe, expect, test } from "bun:test";
import {
  RESEND_MISSING_TARGET_REASON,
  resendRejection,
} from "@/main/proxy/controllers/proxySessionResend";

const SAFE = {
  state: "play" as const,
  name: "keep_alive",
  sessionActive: true,
  targetAvailable: true,
  targetEnded: false,
  targetState: "play" as const,
};

describe("resend rejection checks", () => {
  test("accepts resendable play packets with a matching open target", () => {
    expect(resendRejection(SAFE)).toBeNull();
    expect(resendRejection({ ...SAFE, name: "plugin_message" })).toBeNull();
  });

  test("rejects inactive sessions, control states, and unsafe packets first", () => {
    expect(resendRejection({ ...SAFE, sessionActive: false })).toBe(
      "The session for this packet is no longer active.",
    );
    expect(resendRejection({ ...SAFE, state: "login", targetState: "login" })).toBe(
      "Handshake, status and login packets cannot be resent safely.",
    );
    expect(
      resendRejection({
        ...SAFE,
        state: "configuration",
        targetState: "configuration",
        name: "configuration_acknowledged",
      }),
    ).toBe(
      "Session control packets such as configuration or disconnect messages cannot be resent.",
    );
  });

  test("rejects missing, closed, or state-mismatched targets", () => {
    expect(resendRejection({ ...SAFE, targetAvailable: false })).toBe(RESEND_MISSING_TARGET_REASON);
    expect(resendRejection({ ...SAFE, targetEnded: true })).toBe(
      "The connection for this packet has already closed.",
    );
    expect(resendRejection({ ...SAFE, targetState: "configuration" })).toBe(
      "This packet belongs to the play state, but the session is now in configuration.",
    );
  });
});
