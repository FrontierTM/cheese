import { describe, expect, test } from "bun:test";
import type { Account, ConnectionSettings } from "@shared/contracts/models";
import {
  findDuplicateUsername,
  hasErrors,
  isValidHost,
  isValidPort,
  isValidUsername,
  isValidUuid,
  normalizeUuid,
  parseTargetAddress,
  validateOfflineUsername,
  validateSettings,
} from "@shared/validation/validation";

const accounts: Account[] = [
  {
    id: "offline-1",
    mode: "offline",
    username: "Tester",
    uuid: "f3d28cb0-7225-3cb1-baeb-2dadd2be89ae",
    createdAt: 1,
  },
];

function validSettings(overrides: Partial<ConnectionSettings> = {}): ConnectionSettings {
  return {
    targetHost: "play.trexmine.com",
    targetPort: 25565,
    version: "1.20.4",
    listenHost: "127.0.0.1",
    listenPort: 25565,
    spoofHost: "",
    spoofUuid: "",
    forgeFml: "",
    selectedAccountId: "offline-1",
    ...overrides,
  };
}

describe("shared validation", () => {
  test("accepts IPv4 addresses and DNS hostnames but rejects URLs", () => {
    expect(isValidHost("127.0.0.1")).toBe(true);
    expect(isValidHost("255.255.255.255")).toBe(true);
    expect(isValidHost("play.trexmine.com")).toBe(true);
    expect(isValidHost("mc1.eu.example-server.net")).toBe(true);
    expect(isValidHost("256.1.1.1")).toBe(false);
    expect(isValidHost("https://play.trexmine.com")).toBe(false);
    expect(isValidHost("-bad.example.com")).toBe(false);
    expect(isValidHost("host with spaces")).toBe(false);
    expect(isValidHost("")).toBe(false);
  });

  test("validates ports, usernames and UUIDs", () => {
    expect(isValidPort(1)).toBe(true);
    expect(isValidPort(65535)).toBe(true);
    expect(isValidPort(0)).toBe(false);
    expect(isValidPort(65536)).toBe(false);
    expect(isValidPort(25565.5)).toBe(false);

    expect(isValidUsername("Steve_123")).toBe(true);
    expect(isValidUsername("ab")).toBe(false);
    expect(isValidUsername("bad-name")).toBe(false);
    expect(isValidUsername("a".repeat(31))).toBe(false);

    expect(isValidUuid("11111111-2222-4333-8444-555555555555")).toBe(true);
    expect(isValidUuid("11111111-2222-4333-8444-55555555555")).toBe(false);
    expect(isValidUuid("zzzzzzzz-2222-4333-8444-555555555555")).toBe(false);
    expect(normalizeUuid("11111111-2222-4333-8444-555555555555")).toBe(
      "11111111-2222-4333-8444-555555555555",
    );
  });

  test("detects duplicate usernames case-insensitively per mode", () => {
    const microsoftTester: Account = {
      id: "microsoft-1",
      mode: "microsoft",
      username: "Tester",
      uuid: "11111111-2222-4333-8444-555555555555",
      authKey: "flow-1",
      createdAt: 2,
    };
    expect(findDuplicateUsername(accounts, "tester", "offline")?.id).toBe("offline-1");
    expect(findDuplicateUsername(accounts, "Tester", "offline", "offline-1")).toBeUndefined();
    expect(findDuplicateUsername(accounts, "tester", "microsoft")).toBeUndefined();
    expect(findDuplicateUsername([...accounts, microsoftTester], "tester", "microsoft")?.id).toBe(
      "microsoft-1",
    );
    expect(validateOfflineUsername("tester", accounts)).toContain("already exists");
    expect(validateOfflineUsername("tester", [microsoftTester])).toBeUndefined();
    expect(validateOfflineUsername("OtherUser", accounts)).toBeUndefined();
    expect(validateOfflineUsername("x", accounts)).toContain("3–30");
  });

  test("returns field errors for each invalid connection field", () => {
    const versions = ["1.20.4", "26.1"];
    expect(hasErrors(validateSettings(validSettings(), accounts, versions))).toBe(false);

    const errors = validateSettings(
      validSettings({
        targetHost: "bad host",
        targetPort: 70000,
        listenHost: "https://localhost",
        listenPort: 0,
        version: "",
        spoofHost: "not a host!",
        spoofUuid: "1234",
        forgeFml: "bad marker",
        selectedAccountId: "missing",
      }),
      accounts,
      versions,
    );

    expect(errors.targetHost).toBeDefined();
    expect(errors.targetPort).toBeDefined();
    expect(errors.listenHost).toBeDefined();
    expect(errors.listenPort).toBeDefined();
    expect(errors.version).toBeDefined();
    expect(errors.spoofHost).toBeDefined();
    expect(errors.spoofUuid).toBeDefined();
    expect(errors.forgeFml).toBeDefined();
    expect(errors.selectedAccountId).toBeDefined();
  });

  test("rejects unsupported versions and missing accounts", () => {
    const errors = validateSettings(
      validSettings({ version: "1.6.4", selectedAccountId: null }),
      accounts,
      ["1.20.4", "26.1"],
    );
    expect(errors.version).toContain("not supported");
    expect(errors.selectedAccountId).toContain("Select an account");
  });

  test("allows empty optional spoof fields", () => {
    const errors = validateSettings(validSettings({ spoofHost: "", spoofUuid: "" }), accounts, [
      "1.20.4",
    ]);
    expect(errors.spoofHost).toBeUndefined();
    expect(errors.spoofUuid).toBeUndefined();
  });

  test("parses host:port target entries and validates embedded ports", () => {
    expect(parseTargetAddress("play.example.com")).toEqual({
      ok: true,
      host: "play.example.com",
    });
    expect(parseTargetAddress("play.example.com:25570")).toEqual({
      ok: true,
      host: "play.example.com",
      port: 25570,
    });
    expect(parseTargetAddress("  play.example.com :25570  ")).toEqual({
      ok: true,
      host: "play.example.com",
      port: 25570,
    });
    expect(parseTargetAddress("127.0.0.1:25565")).toEqual({
      ok: true,
      host: "127.0.0.1",
      port: 25565,
    });
    expect(parseTargetAddress("")).toEqual({ ok: false, error: "required" });
    expect(parseTargetAddress("https://play.example.com")).toEqual({
      ok: false,
      error: "invalid_host",
    });
    expect(parseTargetAddress(":25565")).toEqual({ ok: false, error: "invalid_host" });
    expect(parseTargetAddress("a:b:25565")).toEqual({ ok: false, error: "invalid_host" });
    expect(parseTargetAddress("play.example.com:")).toEqual({ ok: false, error: "invalid_port" });
    expect(parseTargetAddress("play.example.com:0")).toEqual({ ok: false, error: "invalid_port" });
    expect(parseTargetAddress("play.example.com:70000")).toEqual({
      ok: false,
      error: "invalid_port",
    });
    expect(parseTargetAddress("play.example.com:abc")).toEqual({
      ok: false,
      error: "invalid_port",
    });

    const versions = ["1.20.4"];
    expect(
      validateSettings(
        validSettings({ targetHost: "play.example.com:25570", targetPort: 0 }),
        accounts,
        versions,
      ),
    ).toEqual({});
    const badPort = validateSettings(
      validSettings({ targetHost: "play.example.com:70000", targetPort: 25565 }),
      accounts,
      versions,
    );
    expect(badPort.targetHost).toBeDefined();
    expect(badPort.targetPort).toBeUndefined();
    const badHost = validateSettings(
      validSettings({ targetHost: "bad host:25565", targetPort: 70000 }),
      accounts,
      versions,
    );
    expect(badHost.targetHost).toBeDefined();
    expect(badHost.targetPort).toBeDefined();
  });

  test("validates the optional Forge FML marker and combined handshake host length", () => {
    const versions = ["1.20.4"];
    expect(
      validateSettings(validSettings({ forgeFml: "" }), accounts, versions).forgeFml,
    ).toBeUndefined();
    expect(
      validateSettings(validSettings({ forgeFml: "FML3" }), accounts, versions).forgeFml,
    ).toBeUndefined();
    expect(
      validateSettings(validSettings({ forgeFml: "\\0FORGE2\\0" }), accounts, versions).forgeFml,
    ).toBeUndefined();
    expect(
      validateSettings(validSettings({ forgeFml: "FML 3" }), accounts, versions).forgeFml,
    ).toBeDefined();
    expect(
      validateSettings(validSettings({ forgeFml: "FML\u00003" }), accounts, versions).forgeFml,
    ).toBeDefined();
    expect(
      validateSettings(validSettings({ forgeFml: "A".repeat(65) }), accounts, versions).forgeFml,
    ).toBeDefined();

    const longHost = ["a".repeat(63), "a".repeat(63), "a".repeat(63), "a".repeat(61)].join(".");
    expect(longHost.length).toBe(253);
    expect(
      validateSettings(
        validSettings({ targetHost: longHost, forgeFml: "FML3" }),
        accounts,
        versions,
      ).forgeFml,
    ).toBeDefined();
    expect(
      validateSettings(
        validSettings({ version: "26.4", targetHost: longHost, forgeFml: "FML3" }),
        accounts,
        [...versions, "26.4"],
      ).forgeFml,
    ).toBeUndefined();
  });
});
