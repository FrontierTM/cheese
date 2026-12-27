import { describe, expect, test } from "bun:test";
import { resolveTargetEndpoint, type SrvRecord } from "@/main/proxy/targetResolver";

describe("target endpoint resolution", () => {
  test("uses an explicit host:port target without DNS", async () => {
    let called = false;
    const result = await resolveTargetEndpoint(
      { targetHost: "play.example.com:25570", targetPort: 25565 },
      async () => {
        called = true;
        return [];
      },
    );
    expect(result).toEqual({
      host: "play.example.com",
      port: 25570,
      source: "explicit_port",
    });
    expect(called).toBe(false);
  });

  test("skips SRV for literal IPv4 targets and uses the fallback port", async () => {
    let called = false;
    const result = await resolveTargetEndpoint(
      { targetHost: "127.0.0.1", targetPort: 25570 },
      async () => {
        called = true;
        return [];
      },
    );
    expect(result).toEqual({ host: "127.0.0.1", port: 25570, source: "fallback" as const });
    expect(called).toBe(false);
  });

  test("queries _minecraft._tcp and selects lowest priority then highest weight", async () => {
    const queries: string[] = [];
    const records: SrvRecord[] = [
      { name: "backup.example.net.", port: 25567, priority: 20, weight: 100 },
      { name: "low-weight.example.net.", port: 25566, priority: 10, weight: 1 },
      { name: "primary.example.net.", port: 25565, priority: 10, weight: 10 },
    ];
    const result = await resolveTargetEndpoint(
      { targetHost: "play.example.com", targetPort: 25565 },
      async (name) => {
        queries.push(name);
        return records;
      },
    );
    expect(queries).toEqual(["_minecraft._tcp.play.example.com"]);
    expect(result).toEqual({
      host: "primary.example.net",
      port: 25565,
      source: "srv",
      srvName: "_minecraft._tcp.play.example.com",
    });
  });

  test("strips a trailing dot from the target host in the SRV query", async () => {
    const queries: string[] = [];
    await resolveTargetEndpoint(
      { targetHost: "play.example.com.", targetPort: 25565 },
      async (name) => {
        queries.push(name);
        throw new Error("ENOTFOUND");
      },
    );
    expect(queries).toEqual(["_minecraft._tcp.play.example.com"]);
  });

  test("falls back to the host and targetPort when SRV is missing, invalid, failed, or slow", async () => {
    const fallback = { host: "play.example.com", port: 25565, source: "fallback" as const };
    expect(
      await resolveTargetEndpoint(
        { targetHost: "play.example.com", targetPort: 25565 },
        async () => {
          throw new Error("ENOTFOUND");
        },
      ),
    ).toEqual(fallback);
    expect(
      await resolveTargetEndpoint(
        { targetHost: "play.example.com", targetPort: 25565 },
        async () => [],
      ),
    ).toEqual(fallback);
    expect(
      await resolveTargetEndpoint(
        { targetHost: "play.example.com", targetPort: 25566 },
        async () => [
          { name: ".", port: 25565, priority: 1, weight: 1 },
          { name: "bad.example.net.", port: 0, priority: 1, weight: 1 },
        ],
      ),
    ).toEqual({ host: "play.example.com", port: 25566, source: "fallback" as const });
    expect(
      await resolveTargetEndpoint(
        { targetHost: "play.example.com", targetPort: 25565 },
        () => new Promise<SrvRecord[]>(() => undefined),
        15,
      ),
    ).toEqual(fallback);
  });

  test("rejects malformed target entries", async () => {
    await expect(
      resolveTargetEndpoint({ targetHost: "bad host", targetPort: 25565 }),
    ).rejects.toThrow();
    await expect(
      resolveTargetEndpoint({ targetHost: "play.example.com:70000", targetPort: 25565 }),
    ).rejects.toThrow();
  });
});
