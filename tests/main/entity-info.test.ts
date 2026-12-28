import { describe, expect, test } from "bun:test";
import { extractPacketEntityInfo } from "@/main/capture/entityInfo";
import { PacketStore } from "@/main/capture/PacketStore";
import { loadVersionData, protocol } from "@/main/protocol/catalog";
import type { CaptureRecordInput } from "@/main/proxy/ProxySession";

//noinspection HttpUrlsUsage
const INSECURE_TEXTURE_BASE = "http://textures.minecraft.net/texture";

function textureProperty(url: string, model?: string): { name: string; value: string } {
  return {
    name: "textures",
    value: Buffer.from(
      JSON.stringify({
        textures: {
          SKIN: {
            url,
            ...(model ? { metadata: { model } } : {}),
          },
        },
      }),
    ).toString("base64"),
  };
}

function encodePlayerInfo(version: string, params: unknown): unknown {
  const codecVersion = loadVersionData(version).version.minecraftVersion ?? version;
  const serializer = protocol.createSerializer({
    isServer: true,
    version: codecVersion,
    state: protocol.states.PLAY,
    customPackets: undefined,
  });
  const raw = Buffer.from(serializer.createPacketBuffer({ name: "player_info", params }));
  const deserializer = protocol.createDeserializer({
    isServer: false,
    version: codecVersion,
    state: protocol.states.PLAY,
    customPackets: undefined,
  });
  const parsed = deserializer.parsePacketBuffer(raw) as {
    data?: { params?: unknown };
  };
  return parsed.data?.params;
}

function packet(
  name: string,
  data: unknown,
  overrides: Partial<CaptureRecordInput> = {},
): CaptureRecordInput {
  return {
    direction: "incoming",
    state: "play",
    version: "1.20.4",
    packetId: 1,
    name,
    data,
    raw: Buffer.from([1]),
    timestamp: 1000,
    ...overrides,
  };
}

function extract(name: string, data: unknown, overrides: Partial<CaptureRecordInput> = {}) {
  const input = packet(name, data, overrides);
  return extractPacketEntityInfo({
    version: input.version,
    state: input.state,
    direction: input.direction,
    name: input.name,
    data: input.data,
  });
}

describe("entity packet extraction", () => {
  test("resolves 1.7 living and object spawn ids separately", () => {
    expect(extract("spawn_entity_living", { entityId: 11, type: 50 }, { version: "1.7" })).toEqual({
      spawns: [{ key: "e:11", type: "creeper" }],
    });
    // 1.7 object id 50 is primed TNT while living id 50 is creeper.
    expect(extract("spawn_entity", { entityId: 12, type: 50 }, { version: "1.7" })).toEqual({
      spawns: [{ key: "e:12", type: "tnt" }],
    });
    expect(extract("spawn_entity", { entityId: 13, type: 60 }, { version: "1.7" })).toEqual({
      spawns: [{ key: "e:13", type: "arrow" }],
    });
  });

  test("resolves version aliases such as 1.8.8", () => {
    expect(extract("spawn_entity_living", { entityId: 1, type: 54 }, { version: "1.8.8" })).toEqual(
      { spawns: [{ key: "e:1", type: "zombie" }] },
    );
  });

  test("resolves 1.12.2 living and legacy object ids and canonicalizes aliases", () => {
    expect(
      extract("spawn_entity_living", { entityId: 1, type: 50 }, { version: "1.12.2" }),
    ).toEqual({ spawns: [{ key: "e:1", type: "creeper" }] });
    expect(
      extract("spawn_entity_living", { entityId: 2, type: 57 }, { version: "1.12.2" }),
    ).toEqual({ spawns: [{ key: "e:2", type: "zombified_piglin" }] });
    expect(extract("spawn_entity", { entityId: 3, type: 60 }, { version: "1.12.2" })).toEqual({
      spawns: [{ key: "e:3", type: "arrow" }],
    });
    expect(extract("spawn_entity", { entityId: 4, type: 50 }, { version: "1.12.2" })).toEqual({
      spawns: [{ key: "e:4", type: "tnt" }],
    });
  });

  test("resolves 1.13.2 legacy object ids and unified living ids", () => {
    expect(extract("spawn_entity", { entityId: 1, type: 50 }, { version: "1.13.2" })).toEqual({
      spawns: [{ key: "e:1", type: "tnt" }],
    });
    expect(extract("spawn_entity", { entityId: 2, type: 1 }, { version: "1.13.2" })).toEqual({
      spawns: [{ key: "e:2", type: "boat" }],
    });
    expect(
      extract("spawn_entity_living", { entityId: 3, type: 87 }, { version: "1.13.2" }),
    ).toEqual({ spawns: [{ key: "e:3", type: "zombie" }] });
  });

  test("resolves modern unified spawn ids across versions", () => {
    expect(extract("spawn_entity", { entityId: 1, type: 120 }, { version: "1.20.4" })).toEqual({
      spawns: [{ key: "e:1", type: "zombie" }],
    });
    expect(extract("spawn_entity", { entityId: 2, type: 143 }, { version: "1.21.4" })).toEqual({
      spawns: [{ key: "e:2", type: "zombie" }],
    });
    expect(extract("spawn_entity", { entityId: 3, type: 147 }, { version: "1.21.10" })).toEqual({
      spawns: [{ key: "e:3", type: "zombie" }],
    });
    expect(extract("spawn_entity", { entityId: 4, type: 150 }, { version: "26.4.1" })).toEqual({
      spawns: [{ key: "e:4", type: "zombie" }],
    });
  });

  test("tracks player spawns with UUID aliases across old and modern versions", () => {
    expect(
      extract(
        "named_entity_spawn",
        { entityId: 9, playerUUID: "AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE" },
        { version: "1.12.2" },
      ),
    ).toEqual({
      spawns: [{ key: "e:9", type: "player", uuid: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" }],
    });
    expect(
      extract(
        "spawn_entity",
        { entityId: 10, type: 124, objectUUID: "11111111-2222-3333-4444-555555555555" },
        { version: "1.20.4" },
      ),
    ).toEqual({
      spawns: [{ key: "e:10", type: "player", uuid: "11111111-2222-3333-4444-555555555555" }],
    });
    expect(
      extract(
        "player_remove",
        { players: ["11111111-2222-3333-4444-555555555555"] },
        { version: "1.20.4" },
      ),
    ).toEqual({ removals: ["p:11111111-2222-3333-4444-555555555555"] });
    expect(
      extract(
        "player_info",
        {
          action: "remove_player",
          data: [{ uuid: "11111111-2222-3333-4444-555555555555" }],
        },
        { version: "1.12.2" },
      ),
    ).toEqual({ removals: ["p:11111111-2222-3333-4444-555555555555"] });
    // Modern player_info bitflag actions never emit removal events.
    const modernAdd = extract(
      "player_info",
      {
        action: { _value: 1, add_player: true },
        data: [{ uuid: "11111111-2222-3333-4444-555555555555" }],
      },
      { version: "1.20.4" },
    );
    expect(modernAdd?.removals).toBeUndefined();
    expect(modernAdd?.playerSkins).toEqual([{ uuid: "11111111-2222-3333-4444-555555555555" }]);
  });

  test("extracts 1.7 player skins from named_entity_spawn profile data", () => {
    const uuid = "AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE";
    const info = extract(
      "named_entity_spawn",
      {
        entityId: 9,
        playerUUID: uuid,
        playerName: "Alex",
        data: [textureProperty(`${INSECURE_TEXTURE_BASE}/abc123`, "slim")],
      },
      { version: "1.7" },
    );
    expect(info).toEqual({
      spawns: [{ key: "e:9", type: "player", uuid: uuid.toLowerCase() }],
      playerSkins: [
        {
          uuid: uuid.toLowerCase(),
          name: "Alex",
          skinUrl: "https://textures.minecraft.net/texture/abc123",
          slim: true,
        },
      ],
    });
  });

  test("extracts skins from real player_info packets across protocol versions", () => {
    const uuid = "11111111-2222-3333-4444-555555555555";
    const url = `${INSECURE_TEXTURE_BASE}/oldschool`;
    const property = textureProperty(url, "slim");

    for (const version of ["1.8.8", "1.12.2", "1.19.2"]) {
      const data = encodePlayerInfo(version, {
        action: "add_player",
        data: [{ uuid, name: "Alex", properties: [property], gamemode: 1, ping: 42 }],
      });
      expect(extract("player_info", data, { version })).toEqual({
        playerSkins: [
          {
            uuid,
            name: "Alex",
            skinUrl: "https://textures.minecraft.net/texture/oldschool",
            slim: true,
            gamemode: "Creative",
            ping: 42,
          },
        ],
      });
    }

    for (const version of ["1.19.3", "1.20.4", "1.21.4", "1.21.10", "26.1"]) {
      const data = encodePlayerInfo(version, {
        action: { _value: 1, add_player: true },
        data: [{ uuid, player: { name: "Alex", properties: [property] } }],
      });
      expect(extract("player_info", data, { version })).toEqual({
        playerSkins: [
          {
            uuid,
            name: "Alex",
            skinUrl: "https://textures.minecraft.net/texture/oldschool",
            slim: true,
          },
        ],
      });
    }
  });

  test("captures latency updates from old and modern player_info packets", () => {
    const uuid = "11111111-2222-3333-4444-555555555555";
    const legacy = encodePlayerInfo("1.12.2", {
      action: "update_latency",
      data: [{ uuid, ping: 87 }],
    });
    expect(extract("player_info", legacy, { version: "1.12.2" })).toEqual({
      playerSkins: [{ uuid, ping: 87 }],
    });
    const modern = encodePlayerInfo("1.20.4", {
      action: { _value: 16, update_latency: true },
      data: [{ uuid, latency: 123 }],
    });
    expect(extract("player_info", modern, { version: "1.20.4" })).toEqual({
      playerSkins: [{ uuid, ping: 123 }],
    });
  });

  test("captures cape textures alongside the skin texture", () => {
    const uuid = "11111111-2222-3333-4444-555555555555";
    const value = Buffer.from(
      JSON.stringify({
        textures: {
          SKIN: { url: `${INSECURE_TEXTURE_BASE}/skinhash` },
          CAPE: { url: `${INSECURE_TEXTURE_BASE}/capehash` },
        },
      }),
    ).toString("base64");
    expect(
      extract("player_info", {
        action: "add_player",
        data: [{ uuid, name: "Alex", properties: [{ name: "textures", value }] }],
      }),
    ).toEqual({
      playerSkins: [
        {
          uuid,
          name: "Alex",
          skinUrl: "https://textures.minecraft.net/texture/skinhash",
          capeUrl: "https://textures.minecraft.net/texture/capehash",
        },
      ],
    });
  });

  test("rejects non-Mojang or malformed skin textures and keeps profile names", () => {
    const uuid = "11111111-2222-3333-4444-555555555555";
    expect(
      extract("player_info", {
        action: "add_player",
        data: [
          {
            uuid,
            name: "Alex",
            properties: [textureProperty("https://evil.example/texture.png")],
          },
        ],
      }),
    ).toEqual({ playerSkins: [{ uuid, name: "Alex" }] });
    expect(
      extract("player_info", {
        action: "add_player",
        data: [
          {
            uuid,
            name: "Alex",
            properties: [{ name: "textures", value: "not-base64-json" }],
          },
        ],
      }),
    ).toEqual({ playerSkins: [{ uuid, name: "Alex" }] });
    // 1.7 player_info has no profile UUID/properties and yields no skin facts.
    expect(
      extract("player_info", { playerName: "Alex", online: true, ping: 10 }, { version: "1.7" }),
    ).toBeUndefined();
  });

  test("resolves synthetic spawn packets for non-mob entity types", () => {
    expect(extract("spawn_entity_experience_orb", { entityId: 1 })).toEqual({
      spawns: [{ key: "e:1", type: "experience_orb" }],
    });
    expect(extract("spawn_entity_painting", { entityId: 2 })).toEqual({
      spawns: [{ key: "e:2", type: "painting" }],
    });
    expect(extract("spawn_entity_weather", { entityId: 3 }, { version: "1.7" })).toEqual({
      spawns: [{ key: "e:3", type: "lightning_bolt" }],
    });
  });

  test("extracts entity removals and world resets", () => {
    expect(extract("entity_destroy", { entityIds: [1, 2] })).toEqual({
      removals: ["e:1", "e:2"],
    });
    expect(extract("destroy_entity", { entityId: 7 }, { version: "1.17" })).toEqual({
      removals: ["e:7"],
    });
    expect(extract("respawn", { dimension: "overworld" })).toEqual({ reset: true });
  });

  test("ignores other states, directions, and unrecognized packets", () => {
    expect(extract("spawn_entity", { entityId: 1, type: 120 }, { state: "login" })).toBeUndefined();
    expect(
      extract("spawn_entity", { entityId: 1, type: 120 }, { direction: "outgoing" }),
    ).toBeUndefined();
    expect(extract("keep_alive", { keepAliveId: 1 })).toBeUndefined();
    expect(extract("spawn_entity", { entityId: 1, type: 99999 })).toBeUndefined();
  });
});

describe("PacketStore entity extraction", () => {
  test("stores entity facts on captured packets and skips metadata-only rows", () => {
    const store = new PacketStore({ batchDelayMs: 1000 });
    const spawned = store.add(packet("spawn_entity", { entityId: 4, type: 120 }));
    expect(spawned.entities).toEqual({ spawns: [{ key: "e:4", type: "zombie" }] });

    const metadata = store.add(packet("spawn_entity", { entityId: 5, type: 120 }), {
      metadataOnly: true,
    });
    expect(metadata.metadataOnly).toBe(true);
    expect(metadata.entities).toBeUndefined();

    const destroyed = store.add(packet("entity_destroy", { entityIds: [4] }));
    expect(destroyed.entities).toEqual({ removals: ["e:4"] });
    store.dispose();
  });
});
