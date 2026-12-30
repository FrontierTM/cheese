import { describe, expect, test } from "bun:test";
import { SessionPacketMonitor } from "@/main/bots/SessionPacketMonitor";

describe("SessionPacketMonitor", () => {
  test("stores copied raw payloads and clears events without cancelling waits", async () => {
    const monitor = new SessionPacketMonitor({ now: () => 1000, maxEvents: 5 });
    const raw = Buffer.from("0a01", "hex");
    monitor.record("bot", {
      direction: "outgoing",
      state: "play",
      name: "client_command",
      data: { actionId: 1n, bytes: Buffer.from("ff", "hex") },
      raw,
      packetId: 10,
    });
    raw[0] = 0;

    const [event] = monitor.snapshot("bot");
    expect(event).toMatchObject({
      sequence: 1,
      timestamp: 1000,
      packetId: 10,
      name: "client_command",
    });
    expect(event?.raw?.toString("hex")).toBe("0a01");
    expect(event?.data).toEqual({ actionId: "1", bytes: "0xff" });
    expect(monitor.latestSequence).toBe(1);

    let settled = false;
    const wait = monitor
      .waitForMatch("bot", (candidate) => candidate.name === "ping", {
        count: 1,
        timeoutMs: 1000,
        lookbackMs: 0,
      })
      .then((result) => {
        settled = true;
        return result;
      });
    await Promise.resolve();
    expect(monitor.clearEvents("bot")).toBe(1);
    expect(monitor.snapshot("bot")).toEqual([]);
    await Promise.resolve();
    expect(settled).toBe(false);

    monitor.record("bot", { direction: "outgoing", state: "play", name: "ping", data: {} });
    const matched = await wait;
    expect(matched).toMatchObject({ timedOut: false, cancelled: false, latestSequence: 2 });
    expect(matched.packets[0]).toMatchObject({ name: "ping", sequence: 2 });

    monitor.record("bot", { direction: "incoming", state: "play", name: "keep_alive", data: {} });
    const pending = monitor.waitForMatch("bot", (candidate) => candidate.name === "never", {
      count: 1,
      timeoutMs: 1000,
      lookbackMs: 0,
    });
    monitor.clearSource("bot");
    const cancelled = await pending;
    expect(cancelled).toMatchObject({ cancelled: true, timedOut: false });
    monitor.dispose();
  });

  test("bounded journal evicts oldest events across sources and isolates snapshots", () => {
    const monitor = new SessionPacketMonitor({ now: () => 5, maxEvents: 3 });
    monitor.record("bot", { direction: "outgoing", state: "play", name: "a", data: {} });
    monitor.record("session", { direction: "incoming", state: "play", name: "b", data: {} });
    monitor.record("bot", { direction: "outgoing", state: "play", name: "c", data: {} });
    monitor.record("bot", { direction: "outgoing", state: "play", name: "d", data: {} });

    expect(monitor.snapshot("bot").map((event) => event.name)).toEqual(["c", "d"]);
    expect(monitor.snapshot("session").map((event) => event.name)).toEqual(["b"]);
    expect(monitor.latestSequence).toBe(4);
    monitor.dispose();
  });
});
