import { describe, expect, test } from "bun:test";
import type { ConnectionSettings } from "@shared/contracts/models";
import {
  forgeFmlSummary,
  listenSummary,
  spoofSummary,
} from "@/renderer/features/home/connection/connectionFormModel";

const SETTINGS: ConnectionSettings = {
  targetHost: "play.example",
  targetPort: 25565,
  version: "1.20.4",
  listenHost: "127.0.0.1",
  listenPort: 25565,
  spoofHost: "",
  spoofUuid: "",
  forgeFml: "",
  selectedAccountId: null,
};

describe("connection form model", () => {
  test("formats listen endpoint summaries", () => {
    expect(listenSummary(SETTINGS)).toBe("127.0.0.1:25565");
    expect(listenSummary({ ...SETTINGS, listenHost: "0.0.0.0", listenPort: 25566 })).toBe(
      "0.0.0.0:25566",
    );
  });

  test("formats spoof host/UUID summaries", () => {
    expect(spoofSummary(SETTINGS)).toBe("Not spoofing");
    expect(
      spoofSummary({
        ...SETTINGS,
        spoofHost: " 203.0.113.4 ",
        spoofUuid: "00000000-0000-0000-0000-000000000000",
      }),
    ).toBe("IP 203.0.113.4 · UUID 00000000…");
  });

  test("formats Forge FML summaries", () => {
    expect(forgeFmlSummary(SETTINGS)).toBe("Not set");
    expect(forgeFmlSummary({ ...SETTINGS, forgeFml: "FML3" })).not.toBe("Not set");
  });
});
