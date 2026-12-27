import { describe, expect, test } from "bun:test";
import type { PacketEntityInfo, PacketSummary } from "@shared/contracts/models";
import { buildStatsReport, computeCaptureStats, computeEntityStats } from "@/renderer/lib/stats";

let nextId = 1;

function entityPacket(
  timestamp: number,
  entities: PacketEntityInfo,
  overrides: Partial<PacketSummary> = {},
): PacketSummary {
  return {
    id: nextId++,
    sessionId: 1,
    direction: "incoming",
    state: "play",
    version: "1.20.4",
    packetId: 0x01,
    name: "spawn_entity",
    provenance: { kind: "relayed" },
    entities,
    length: 10,
    timestamp,
    ...overrides,
  };
}

describe("entity statistics", () => {
  test("returns empty entity stats when no spawn/removal facts exist", () => {
    const stats = computeCaptureStats([
      {
        id: 1,
        sessionId: 1,
        direction: "incoming",
        state: "play",
        version: "1.20.4",
        packetId: 0x21,
        name: "keep_alive",
        provenance: { kind: "relayed" },
        length: 10,
        timestamp: 1,
      },
    ]);
    expect(stats.entities).toEqual({
      types: [],
      totalSpawns: 0,
      alive: 0,
      peakAlive: 0,
      destroyed: 0,
      unknownRemovals: 0,
      metadataOnlySkipped: 0,
      trackedSessions: 0,
      playerSkins: [],
    });
  });

  test("tracks spawns, alive counts, peaks, removals, replacements, and resets", () => {
    const stats = computeEntityStats([
      entityPacket(1000, { spawns: [{ key: "e:1", type: "zombie" }] }, { sessionId: 1 }),
      entityPacket(1100, { spawns: [{ key: "e:2", type: "zombie" }] }, { sessionId: 1 }),
      entityPacket(1200, { spawns: [{ key: "e:3", type: "creeper" }] }, { sessionId: 1 }),
      // Reusing an entity id removes the old entity and spawns the new one.
      entityPacket(1250, { spawns: [{ key: "e:1", type: "skeleton" }] }, { sessionId: 1 }),
      entityPacket(1300, { removals: ["e:2"] }, { sessionId: 1, name: "entity_destroy" }),
      // Unmatched removal counts separately.
      entityPacket(1350, { removals: ["e:999"] }, { sessionId: 1, name: "entity_destroy" }),
      // A second session starts while session 1 still has 3 live entities.
      entityPacket(1400, { spawns: [{ key: "e:1", type: "creeper" }] }, { sessionId: 2 }),
      entityPacket(1500, { reset: true }, { sessionId: 1, name: "respawn" }),
    ]);

    expect(stats.totalSpawns).toBe(5);
    expect(stats.alive).toBe(1);
    expect(stats.peakAlive).toBe(3);
    expect(stats.destroyed).toBe(1);
    expect(stats.unknownRemovals).toBe(1);
    expect(stats.trackedSessions).toBe(2);
    expect(stats.metadataOnlySkipped).toBe(0);

    const byType = new Map(stats.types.map((entity) => [entity.type, entity]));
    expect(byType.get("zombie")).toMatchObject({
      label: "Zombie",
      category: "Mob",
      spawned: 2,
      alive: 0,
      peakAlive: 2,
      destroyed: 1,
      sessions: 1,
    });
    expect(byType.get("creeper")).toMatchObject({
      spawned: 2,
      alive: 1,
      peakAlive: 2,
      destroyed: 0,
      sessions: 2,
    });
    expect(byType.get("skeleton")).toMatchObject({
      spawned: 1,
      alive: 0,
      peakAlive: 1,
      destroyed: 0,
    });
    // Ties on spawn count break by live entities, then peak.
    expect(stats.types[0]?.type).toBe("creeper");
    expect(stats.types[1]?.type).toBe("zombie");
    expect(byType.get("zombie")?.spawnShare).toBeCloseTo(2 / 5);
  });

  test("matches player removals by UUID alias and counts metadata-only skips", () => {
    const uuid = "11111111-2222-3333-4444-555555555555";
    const stats = computeEntityStats([
      entityPacket(
        1000,
        { spawns: [{ key: "e:10", type: "player", uuid }] },
        { sessionId: 1, name: "named_entity_spawn" },
      ),
      entityPacket(1100, { removals: [`p:${uuid}`] }, { sessionId: 1, name: "player_remove" }),
      entityPacket(
        1200,
        {},
        {
          sessionId: 1,
          name: "spawn_entity",
          metadataOnly: true,
          entities: undefined,
        },
      ),
      // Metadata-only unrelated packets are not counted as skipped entity events.
      entityPacket(
        1300,
        {},
        {
          sessionId: 1,
          name: "keep_alive",
          metadataOnly: true,
          entities: undefined,
        },
      ),
    ]);

    expect(stats.types).toHaveLength(1);
    expect(stats.types[0]).toMatchObject({
      type: "player",
      category: "Player",
      spawned: 1,
      alive: 0,
      destroyed: 1,
    });
    expect(stats.metadataOnlySkipped).toBe(1);
  });

  test("canonicalizes legacy entity type spellings across versions", () => {
    const stats = computeEntityStats([
      entityPacket(
        1000,
        { spawns: [{ key: "e:1", type: "Zombie" }] },
        { sessionId: 1, version: "1.7" },
      ),
      entityPacket(
        1100,
        { spawns: [{ key: "e:1", type: "zombie" }] },
        { sessionId: 2, version: "1.20.4" },
      ),
    ]);
    expect(stats.types).toHaveLength(1);
    expect(stats.types[0]).toMatchObject({
      type: "zombie",
      spawned: 2,
      alive: 2,
      sessions: 2,
    });
  });

  test("aggregates player skins from captured packets and scopes them", () => {
    const alex = "11111111-2222-3333-4444-555555555555";
    const steve = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    const packets = [
      entityPacket(
        1000,
        { playerSkins: [{ uuid: alex, name: "Alex" }] },
        { sessionId: 1, name: "player_info" },
      ),
      entityPacket(
        1100,
        {
          playerSkins: [
            {
              uuid: alex,
              name: "Alex",
              skinUrl: "https://textures.minecraft.net/texture/alex",
              slim: true,
            },
          ],
        },
        { sessionId: 1, name: "player_info" },
      ),
      entityPacket(
        1200,
        {
          playerSkins: [
            {
              uuid: steve,
              name: "Steve",
              skinUrl: "https://textures.minecraft.net/texture/steve",
            },
          ],
        },
        { sessionId: 2, name: "player_info" },
      ),
    ];

    const all = computeEntityStats(packets);
    expect(all.playerSkins).toEqual([
      {
        uuid: alex,
        name: "Alex",
        skinUrl: "https://textures.minecraft.net/texture/alex",
        slim: true,
        sessions: [1],
        versions: ["1.20.4"],
        updates: 2,
        firstSeenTimestamp: 1000,
        lastSeenTimestamp: 1100,
      },
      {
        uuid: steve,
        name: "Steve",
        skinUrl: "https://textures.minecraft.net/texture/steve",
        sessions: [2],
        versions: ["1.20.4"],
        updates: 1,
        firstSeenTimestamp: 1200,
        lastSeenTimestamp: 1200,
      },
    ]);

    const sessionTwo = computeEntityStats(packets.filter((packet) => packet.sessionId === 2));
    expect(sessionTwo.playerSkins).toEqual([
      {
        uuid: steve,
        name: "Steve",
        skinUrl: "https://textures.minecraft.net/texture/steve",
        sessions: [2],
        versions: ["1.20.4"],
        updates: 1,
        firstSeenTimestamp: 1200,
        lastSeenTimestamp: 1200,
      },
    ]);
  });

  test("scopes entity stats while preserving the report section", () => {
    const packets = [
      entityPacket(1000, { spawns: [{ key: "e:1", type: "zombie" }] }, { sessionId: 1 }),
      entityPacket(1100, { spawns: [{ key: "e:1", type: "creeper" }] }, { sessionId: 2 }),
    ];
    const scoped = computeCaptureStats(packets.filter((packet) => packet.sessionId === 2));
    expect(scoped.entities.types.map((entity) => entity.type)).toEqual(["creeper"]);
    expect(scoped.entities.totalSpawns).toBe(1);

    const all = computeCaptureStats(packets);
    const report = buildStatsReport(all, { generatedAt: 0 });
    expect(report).toContain("## Entities");
    expect(report).toContain(
      "- Spawns: 2 across 2 entity types · alive at end 2 · peak alive 2 · destroyed 0",
    );
    expect(report).toContain(
      "| Entity | Category | Spawned | Alive | Peak | Destroyed | Share | Survival |",
    );
    expect(report).toContain("| Zombie | Mob | 1 | 1 | 1 | 0 | 50.00% | 100% |");
  });
});
