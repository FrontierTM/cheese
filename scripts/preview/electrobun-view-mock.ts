import type { CodecCatalogEntry, CodecFieldSpec } from "@shared/codecs";
import type { BotServiceSnapshot } from "@shared/contracts/bots";
import type {
  ActionResult,
  AppError,
  AppPreferences,
  Bootstrap,
  CaptureDetailLevels,
  FieldSpan,
  HiddenPacketType,
  PacketDetail,
  PacketDirection,
  PacketProvenance,
  PacketRowPreview,
  PacketSummary,
  PacketTypeInfo,
  ProtocolState,
  VersionCatalog,
} from "@shared/contracts/models";
import {
  createDefaultInterceptConfig,
  formatInterceptJson,
  type InterceptConfig,
  type InterceptPausedPacket,
  type InterceptQueueItem,
  type InterceptRule,
  type InterceptRuleInput,
  type InterceptSnapshot,
  interceptConfigMatchesPacket,
  readInterceptJson,
  readInterceptRuleInput,
} from "@shared/intercept";
import type { McpUsageSnapshot } from "@shared/mcp/usage";
import {
  emptyScriptsSnapshot,
  SCRIPT_EXAMPLE,
  type ScriptDefinition,
  type ScriptRecord,
  type ScriptsSnapshot,
} from "@shared/scripts";
import {
  previewLiveViewState,
  renderPreviewLiveFrame,
  updatePreviewLiveViewSettings,
} from "./live-frame-mock";

/**
 * Browser preview shim for `electrobun/view`. It implements the tiny RPC
 * surface the renderer calls with deterministic sample data so every screen
 * can be inspected in a plain browser without the desktop shell.
 */

type MessageHandler = (payload: unknown) => void;

const messageHandlers = new Map<string, MessageHandler>();
const requestLog: string[] = [];

const CATALOG: VersionCatalog = {
  versions: ["1.21.4", "1.21.3", "1.21.1", "1.20.4", "1.20.1", "1.19.4", "1.8.9"],
  defaultVersion: "1.21.4",
};

const now = Date.now();
const BASE_TIME = now - 48_000;

const ACCOUNTS = [
  {
    id: "acc-offline",
    mode: "offline" as const,
    username: "Alex",
    uuid: "11111111-2222-3333-4444-555555555555",
    createdAt: now - 86_400_000,
  },
  {
    id: "acc-microsoft",
    mode: "microsoft" as const,
    username: "SteveBuilds",
    uuid: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    createdAt: now - 172_800_000,
    authKey: "preview-flow",
  },
];

const RELAYED: PacketProvenance = { kind: "relayed" };
const REWRITTEN: PacketProvenance = { kind: "proxy_rewritten", reason: "chat_signing" };
const GENERATED: PacketProvenance = { kind: "proxy_generated", reason: "login_acknowledged" };

function makeDetailLevels(): CaptureDetailLevels {
  const level = { incoming: "full", outgoing: "full" } as const;
  return {
    handshaking: { ...level },
    status: { ...level },
    login: { ...level },
    configuration: { ...level },
    play: { ...level },
  };
}

/**
 * Hand-built showcase payloads for the packets that appear in README
 * screenshots. The bytes are plausible wire data (varints, UUID, big-endian
 * longs, NBT string) so the Hex, Strings and decoded JSON views line up, and
 * each field carries a real byte span for the linked Hex ↔ JSON hover/pin.
 */
interface ShowcasePayload {
  raw: Uint8Array;
  json: unknown;
  spans: FieldSpan[];
}

function encodeVarInt(value: number): number[] {
  let remaining = value >>> 0;
  const bytes: number[] = [];
  do {
    let byte = remaining & 0x7f;
    remaining >>>= 7;
    if (remaining > 0) byte |= 0x80;
    bytes.push(byte);
  } while (remaining > 0);
  return bytes;
}

function encodeUtf8(text: string): number[] {
  return Array.from(new TextEncoder().encode(text));
}

function encodeMcString(text: string): number[] {
  const bytes = encodeUtf8(text);
  return [...encodeVarInt(bytes.length), ...bytes];
}

function encodeLongBE(value: bigint): number[] {
  const bytes: number[] = [];
  let remaining = value;
  for (let index = 0; index < 8; index += 1) {
    bytes.unshift(Number(remaining & 0xffn));
    remaining >>= 8n;
  }
  return bytes;
}

function encodeNbtString(value: string): number[] {
  const bytes = encodeUtf8(value);
  return [0x08, 0x00, 0x00, (bytes.length >> 8) & 0xff, bytes.length & 0xff, ...bytes];
}

function pseudoRandomBytes(count: number, seed: number): number[] {
  const bytes: number[] = [];
  let state = seed >>> 0;
  for (let index = 0; index < count; index += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    bytes.push((state >>> 24) & 0xff);
  }
  return bytes;
}

const PLAYER_CHAT_MESSAGE = "chunk borders fixed after relog";
const CHAT_MESSAGE_TEXT = "anyone else seeing chunk borders not load?";
const PLAYER_CHAT_SIGNATURE = pseudoRandomBytes(256, 0x51f15e);

function hexPreview(bytes: readonly number[], count: number): string {
  return `0x${bytes
    .slice(0, count)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")}`;
}

function nbtTextComponent(text: string, color: string) {
  return {
    type: "compound",
    value: {
      text: { type: "string", value: text },
      color: { type: "string", value: color },
    },
  };
}

function nbtGradientText(text: string, from: string, to: string) {
  const chars = [...text];
  return chars.map((char, index) => {
    const progress = chars.length <= 1 ? 0 : index / (chars.length - 1);
    const channels = [1, 3, 5]
      .map((offset) => {
        const start = Number.parseInt(from.slice(offset, offset + 2), 16);
        const end = Number.parseInt(to.slice(offset, offset + 2), 16);
        return Math.round(start + (end - start) * progress)
          .toString(16)
          .padStart(2, "0");
      })
      .join("")
      .toUpperCase();
    return nbtTextComponent(char, `#${channels}`);
  });
}

function simpleShowcase(json: unknown): ShowcasePayload {
  const raw = Uint8Array.from(encodeMcString("cheese-preview"));
  return {
    raw,
    json,
    spans: [{ path: [], start: 0, end: raw.length }],
  };
}

function encodeI16BE(value: number): number[] {
  const normalized = value & 0xffff;
  return [(normalized >> 8) & 0xff, normalized & 0xff];
}

function encodeI32BE(value: number): number[] {
  const normalized = value >>> 0;
  return [
    (normalized >>> 24) & 0xff,
    (normalized >>> 16) & 0xff,
    (normalized >>> 8) & 0xff,
    normalized & 0xff,
  ];
}

function encodeF64BE(value: number): number[] {
  const buffer = new ArrayBuffer(8);
  new DataView(buffer).setFloat64(0, value, false);
  return Array.from(new Uint8Array(buffer));
}

function encodePackedLongs(states: readonly number[], bits: number): number[] {
  const valuesPerLong = Math.floor(64 / bits);
  const bytes: number[] = [];
  for (let start = 0; start < states.length; start += valuesPerLong) {
    let word = 0n;
    for (let offset = 0; offset < valuesPerLong; offset += 1) {
      word |= BigInt(states[start + offset] ?? 0) << BigInt(offset * bits);
    }
    bytes.push(...encodeLongBE(word));
  }
  return bytes;
}

function encodeModernSection(states: readonly number[], biomeId: number): number[] {
  let solidCount = 0;
  const palette: number[] = [];
  const paletteIndex = new Map<number, number>();
  for (const state of states) {
    if (state !== 0) solidCount += 1;
    if (!paletteIndex.has(state)) {
      paletteIndex.set(state, palette.length);
      palette.push(state);
    }
  }
  const bytes: number[] = [...encodeI16BE(solidCount)];
  if (palette.length <= 1) {
    bytes.push(0, ...encodeVarInt(palette[0] ?? 0), 0);
  } else {
    const bits = Math.max(4, Math.ceil(Math.log2(palette.length)));
    if (bits > 8 || palette.length > 1 << bits) {
      throw new Error("Preview chunk section palette exceeded 8 bits");
    }
    const indices = states.map((state) => paletteIndex.get(state) ?? 0);
    const longs = encodePackedLongs(indices, bits);
    bytes.push(bits, ...encodeVarInt(palette.length));
    for (const entry of palette) bytes.push(...encodeVarInt(entry));
    bytes.push(...encodeVarInt(longs.length / 8), ...longs);
  }
  // Single-value biome container for one biome entry.
  bytes.push(0, ...encodeVarInt(biomeId), 0);
  return bytes;
}

function buildShowcaseChunkData(): number[] {
  const heights = new Array<number>(256).fill(70);
  for (let z = 0; z < 16; z += 1) {
    for (let x = 0; x < 16; x += 1) {
      const hills =
        Math.sin(x / 2.7) * 1.7 + Math.cos(z / 3.1) * 1.6 + Math.sin((x + z) / 4.5) * 1.4;
      let height = 71 + Math.round(hills);
      if (Math.hypot(x - 11, z - 10) < 2.6) height = 66;
      heights[z * 16 + x] = height;
    }
  }
  const waterLevel = 68;
  const trees = [
    { x: 4, z: 5 },
    { x: 10, z: 3 },
    { x: 6, z: 12 },
  ];
  const columnBlock = (x: number, worldY: number, z: number): number => {
    const height = heights[z * 16 + x] ?? 70;
    if (height < waterLevel) {
      if (worldY <= height) return worldY >= height - 1 ? 118 : 1;
      if (worldY <= waterLevel) return 86;
      return 0;
    }
    if (worldY > height) {
      for (const tree of trees) {
        const treeHeight = heights[tree.z * 16 + tree.x] ?? 70;
        if (tree.x === x && tree.z === z && worldY <= treeHeight + 4) return 137;
        const dx = x - tree.x;
        const dz = z - tree.z;
        const dy = worldY - (treeHeight + 3);
        if (
          Math.abs(dx) <= 2 &&
          Math.abs(dz) <= 2 &&
          dy >= 0 &&
          dy <= 2 &&
          (Math.abs(dx) + Math.abs(dz) <= 3 || dy === 0)
        ) {
          return 279;
        }
      }
      return 0;
    }
    if (worldY === height) {
      if (height <= waterLevel + 1) return 118;
      if (x > 12 && z < 3) return 118;
      return 9;
    }
    if (worldY >= height - 2) return height <= waterLevel + 1 ? 118 : 10;
    return worldY % 7 === 0 ? 14 : 1;
  };
  const chunkData: number[] = [];
  for (let section = 0; section < 24; section += 1) {
    const states = new Array<number>(4096).fill(0);
    for (let y = 0; y < 16; y += 1) {
      const worldY = section * 16 - 64 + y;
      for (let z = 0; z < 16; z += 1) {
        for (let x = 0; x < 16; x += 1) {
          states[(y << 8) | (z << 4) | x] = columnBlock(x, worldY, z);
        }
      }
    }
    chunkData.push(...encodeModernSection(states, 1));
  }
  return chunkData;
}

function buildShowcaseMapPixels(): Uint8Array {
  const pixels = new Uint8Array(128 * 128);
  for (let y = 0; y < 128; y += 1) {
    for (let x = 0; x < 128; x += 1) {
      const nx = (x - 63.5) / 64;
      const ny = (y - 63.5) / 64;
      const distance = Math.hypot(nx, ny);
      const wobble =
        Math.sin(x / 9) * 0.07 + Math.cos(y / 8) * 0.06 + Math.sin((x + y) / 17) * 0.05;
      const elevation = 0.86 - distance * 0.85 + wobble;
      let color: number;
      if (elevation < 0.02) {
        const depth = 0.02 - elevation;
        color = depth > 0.22 ? 48 : depth > 0.1 ? 49 : 50;
      } else if (elevation < 0.1) {
        color = 10;
      } else if (elevation > 0.62) {
        color = 34;
      } else if (elevation > 0.5) {
        color = 46;
      } else {
        const forest = Math.sin(x / 6) * Math.cos(y / 7);
        color = elevation > 0.42 ? 7 : forest > 0.18 ? 5 : forest < -0.25 ? 4 : 6;
      }
      if (elevation > 0.1 && Math.abs(x - (64 + Math.sin(y / 9) * 24)) < 1.4) {
        color = 42;
      }
      pixels[y * 128 + x] = color;
    }
  }
  return pixels;
}

const EMPTY_PREVIEW_SLOT = { itemCount: 0, components: [], removeComponents: [] };

function previewSlot(itemId: number, itemCount: number, customName?: string) {
  return {
    present: true,
    itemId,
    itemCount,
    components: customName
      ? [{ type: "custom_name", data: { text: customName, color: "gold" } }]
      : [],
    removeComponents: [],
  };
}

const SHOWCASE_PAYLOADS: Record<
  | "map_chunk"
  | "map"
  | "spawn_entity"
  | "player_chat"
  | "chat_message"
  | "window_items"
  | "player_info"
  | "boss_bar"
  | "playerlist_header",
  ShowcasePayload
> = {
  map_chunk: (() => {
    const bytes: number[] = [];
    const spans: FieldSpan[] = [];
    const push = (...values: number[]) => {
      bytes.push(...values);
    };
    const span = (path: FieldSpan["path"], start = bytes.length) => {
      spans.push({ path, start, end: bytes.length });
    };

    push(0x27); // packet id
    const headerStart = 1;
    push(...encodeI32BE(12)); // x = 12
    span(["x"], headerStart);
    push(...encodeI32BE(-4)); // z = -4
    span(["z"]);

    const heightmapsStart = bytes.length;
    push(0x0a, 0x00); // empty anonymousNbt compound (root tag + end)
    span(["heightmaps"], heightmapsStart);

    const chunkData = buildShowcaseChunkData();
    push(...encodeVarInt(chunkData.length));
    const chunkStart = bytes.length;
    push(...chunkData);
    span(["chunkData"], chunkStart);

    push(0x00); // block entities
    span(["blockEntities"]);
    push(0x01, ...encodeLongBE(0n)); // sky light mask
    push(0x01, ...encodeLongBE(0n)); // block light mask
    push(0x00, 0x00); // empty masks
    push(0x00, 0x00); // light array counts

    return {
      raw: Uint8Array.from(bytes),
      spans: [
        { path: [], start: 0, end: bytes.length },
        ...spans.sort((a, b) => a.start - b.start),
      ],
      json: {
        x: 12,
        z: -4,
        heightmaps: { type: "compound", value: {} },
        chunkData: `0x${toHex(chunkData.slice(0, 256))}\u2026 (${chunkData.length} bytes)`,
        blockEntities: [],
      },
    };
  })(),
  map: (() => {
    const bytes: number[] = [];
    const spans: FieldSpan[] = [];
    const push = (...values: number[]) => {
      bytes.push(...values);
    };
    const span = (path: FieldSpan["path"], start = bytes.length) => {
      spans.push({ path, start, end: bytes.length });
    };
    const icons = [
      { type: 0, x: 52, z: 46, direction: 4 },
      { type: 2, x: 84, z: 76, direction: 0 },
    ];
    const pixels = buildShowcaseMapPixels();

    push(0x2d); // packet id
    push(...encodeVarInt(12)); // itemDamage / map id
    span(["itemDamage"]);
    push(1); // scale
    span(["scale"]);
    push(0); // locked
    span(["locked"]);
    push(1); // icons present
    push(...encodeVarInt(icons.length));
    for (const icon of icons) {
      push(...encodeVarInt(icon.type));
      push(icon.x & 0xff, icon.z & 0xff, icon.direction);
      push(0); // no display name
    }
    span(["icons"]);
    push(128); // columns
    span(["columns"]);
    push(128); // rows
    span(["rows"]);
    push(0, 0); // x, y offset
    span(["x"]);
    span(["y"]);
    push(...encodeVarInt(pixels.length));
    const dataStart = bytes.length;
    push(...pixels);
    span(["data"], dataStart);

    return {
      raw: Uint8Array.from(bytes),
      spans: [
        { path: [], start: 0, end: bytes.length },
        ...spans.sort((a, b) => a.start - b.start),
      ],
      json: {
        itemDamage: 12,
        scale: 1,
        locked: false,
        icons: icons.map((icon) => ({ ...icon, displayName: null })),
        columns: 128,
        rows: 128,
        x: 0,
        y: 0,
        data: `0x${toHex(Array.from(pixels.slice(0, 256)))}\u2026 (${pixels.length} bytes)`,
      },
    };
  })(),
  spawn_entity: (() => {
    const bytes: number[] = [];
    const spans: FieldSpan[] = [];
    const push = (...values: number[]) => {
      bytes.push(...values);
    };
    const span = (path: FieldSpan["path"], start = bytes.length) => {
      spans.push({ path, start, end: bytes.length });
    };
    const uuid = [
      0xaa, 0xaa, 0xaa, 0xaa, 0xbb, 0xbb, 0xcc, 0xcc, 0xdd, 0xdd, 0xee, 0xee, 0xee, 0xee, 0xee,
      0xee,
    ];

    push(0x01); // packet id
    push(...encodeVarInt(142));
    span(["entityId"]);
    push(...uuid);
    span(["objectUUID"]);
    push(...encodeVarInt(143)); // zombie
    span(["type"]);
    push(...encodeF64BE(128.5));
    span(["x"]);
    push(...encodeF64BE(72));
    span(["y"]);
    push(...encodeF64BE(-64.5));
    span(["z"]);
    push(0, 64, 64); // pitch, yaw, headPitch
    span(["yaw"]);
    push(...encodeVarInt(0)); // objectData
    push(0, 0, 0, 0, 0, 0); // velocity
    span(["velocity"]);

    return {
      raw: Uint8Array.from(bytes),
      spans: [
        { path: [], start: 0, end: bytes.length },
        ...spans.sort((a, b) => a.start - b.start),
      ],
      json: {
        entityId: 142,
        objectUUID: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
        type: 143,
        x: 128.5,
        y: 72,
        z: -64.5,
        pitch: 0,
        yaw: 64,
        headPitch: 64,
        objectData: 0,
        velocity: { x: 0, y: 0, z: 0 },
      },
    };
  })(),
  player_chat: (() => {
    const bytes: number[] = [];
    const spans: FieldSpan[] = [];
    const push = (...values: number[]) => {
      bytes.push(...values);
    };
    const span = (path: FieldSpan["path"], start = bytes.length) => {
      spans.push({ path, start, end: bytes.length });
    };

    const senderUuid = [
      0x06, 0x9a, 0x79, 0xf4, 0x44, 0xe9, 0x47, 0x26, 0xa5, 0xbe, 0xfc, 0xa9, 0x0e, 0x38, 0xaa,
      0xf5,
    ];

    push(0x3c); // packet id
    push(0x04); // global message index
    push(...senderUuid);
    span(["senderUuid"]);
    push(0x00); // message index
    push(0x01, ...PLAYER_CHAT_SIGNATURE); // 256-byte signature present
    span(["signature"]);
    push(...encodeMcString(PLAYER_CHAT_MESSAGE));
    span(["plainMessage"]);
    push(...encodeLongBE(1870834528891n));
    span(["timestamp"]);
    push(...encodeLongBE(3918800291144n));
    span(["salt"]);
    push(0x00); // previous messages
    push(0x00); // unsigned content absent
    push(0x00); // filter type: pass through
    push(0x00); // chat type: chat
    push(...encodeNbtString('{"text":"Alex","color":"aqua"}'));
    span(["networkName"]);
    push(0x00); // network target name absent

    return {
      raw: Uint8Array.from(bytes),
      spans: [
        { path: [], start: 0, end: bytes.length },
        ...spans.sort((a, b) => a.start - b.start),
      ],
      json: {
        senderUuid: "069a79f4-44e9-4726-a5be-fca90e38aaf5",
        index: 0,
        signature: hexPreview(PLAYER_CHAT_SIGNATURE, 32),
        plainMessage: PLAYER_CHAT_MESSAGE,
        timestamp: "1870834528891",
        salt: "3918800291144",
        previousMessages: [],
        unsignedChatContent: {
          type: "compound",
          value: {
            text: { type: "string", value: "chunk borders " },
            color: { type: "string", value: "#55FFFF" },
            // Per-character hex components, matching how modern servers resolve gradients.
            extra: {
              type: "list",
              value: {
                type: "compound",
                value: nbtGradientText("fixed after relog", "FFAA00", "55FF55"),
              },
            },
          },
        },
        filterType: 0,
        type: 0,
        networkName: {
          type: "compound",
          value: {
            text: { type: "string", value: "Alex" },
            color: { type: "string", value: "aqua" },
          },
        },
        networkTargetName: null,
      },
    };
  })(),
  chat_message: (() => {
    const bytes: number[] = [];
    const spans: FieldSpan[] = [];
    const push = (...values: number[]) => {
      bytes.push(...values);
    };
    const span = (path: FieldSpan["path"], start = bytes.length) => {
      spans.push({ path, start, end: bytes.length });
    };

    push(0x07); // packet id
    push(...encodeMcString(CHAT_MESSAGE_TEXT));
    span(["message"]);
    push(...encodeLongBE(1870834528891n));
    span(["timestamp"]);
    push(...encodeLongBE(3918800291144n));
    span(["salt"]);
    push(0x00); // no signature (chat signing happens in the proxy)
    push(0x00); // acknowledged messages

    return {
      raw: Uint8Array.from(bytes),
      spans: [
        { path: [], start: 0, end: bytes.length },
        ...spans.sort((a, b) => a.start - b.start),
      ],
      json: {
        message: CHAT_MESSAGE_TEXT,
        timestamp: "1870834528891",
        salt: "3918800291144",
        signature: null,
        messageCount: 0,
      },
    };
  })(),
  window_items: simpleShowcase({
    windowId: 4,
    stateId: 12,
    items: Array.from({ length: 63 }, (_, index) => {
      if (index === 0) return previewSlot(836, 5, "Diamonds");
      if (index === 10) return previewSlot(444, 1, "Lucky Pick");
      if (index === 19) return previewSlot(264, 12, "Golden Apples");
      if (index === 27) return previewSlot(15, 64, "Iron Ore");
      if (index === 54) return previewSlot(368, 16, "Ender Pearls");
      return EMPTY_PREVIEW_SLOT;
    }),
    carriedItem: previewSlot(3, 32, "Dirt"),
  }),
  player_info: simpleShowcase({
    action: { _value: 13, add_player: true, update_game_mode: true, update_listed: true },
    data: [
      {
        uuid: "11111111-1111-1111-1111-111111111111",
        player: { name: "SteveBuilds", properties: [] },
        gamemode: 1,
        listed: 1,
        latency: 24,
        displayName: { text: "SteveBuilds", color: "aqua" },
      },
      {
        uuid: "22222222-2222-2222-2222-222222222222",
        player: { name: "Alex", properties: [] },
        gamemode: 0,
        listed: 1,
        latency: 31,
        displayName: { text: "Alex", color: "gold" },
      },
      {
        uuid: "33333333-3333-3333-3333-333333333333",
        player: { name: "CheeseMcpBot", properties: [] },
        gamemode: 0,
        listed: 1,
        latency: 38,
        displayName: {
          text: "",
          extra: [
            { text: "Cheese", color: "#FFAA00", bold: true },
            { text: "McpBot", color: "#55FFFF" },
          ],
        },
      },
    ],
  }),
  boss_bar: simpleShowcase({
    entityUUID: "11111111-2222-4333-8444-555555555555",
    action: 0,
    title: { text: "Ender Dragon", color: "light_purple", bold: true },
    health: 0.75,
    color: 0,
    dividers: 2,
    flags: 0,
  }),
  playerlist_header: simpleShowcase({
    header: {
      text: "",
      extra: [
        { text: "CHEESE ", color: "#FFAA00", bold: true },
        { text: "SMP", color: "#55FFFF", bold: true },
      ],
    },
    footer: { text: "play.cheese.gg", color: "gray" },
  }),
};

function showcasePayloadFor(packet: PacketSummary): ShowcasePayload | null {
  if (packet.name === "map_chunk") return SHOWCASE_PAYLOADS.map_chunk;
  if (packet.name === "map") return SHOWCASE_PAYLOADS.map;
  if (packet.name === "spawn_entity") return SHOWCASE_PAYLOADS.spawn_entity;
  if (packet.name === "player_chat") return SHOWCASE_PAYLOADS.player_chat;
  if (packet.name === "chat_message") return SHOWCASE_PAYLOADS.chat_message;
  if (packet.name === "window_items") return SHOWCASE_PAYLOADS.window_items;
  if (packet.name === "player_info") return SHOWCASE_PAYLOADS.player_info;
  if (packet.name === "boss_bar") return SHOWCASE_PAYLOADS.boss_bar;
  if (packet.name === "playerlist_header") return SHOWCASE_PAYLOADS.playerlist_header;
  return null;
}

const PACKET_SEEDS: Array<{
  name: string;
  packetId: number;
  direction: PacketDirection;
  state?: ProtocolState;
  length: number;
  version?: string;
  provenance?: PacketProvenance;
  codec?: PacketSummary["codec"];
  metadataOnly?: boolean;
  validity?: PacketSummary["validity"];
  diagnostic?: string;
}> = [
  {
    name: "map_chunk",
    packetId: 0x27,
    direction: "incoming",
    length: SHOWCASE_PAYLOADS.map_chunk.raw.length,
  },
  { name: "map", packetId: 0x2d, direction: "incoming", length: SHOWCASE_PAYLOADS.map.raw.length },
  { name: "position_look", packetId: 0x18, direction: "outgoing", length: 34 },
  { name: "update_light", packetId: 0x2a, direction: "incoming", length: 68 },
  {
    name: "custom_payload|minecraft:brand",
    packetId: 0x0c,
    direction: "outgoing",
    length: 20,
    codec: { id: "builtin:brand", label: "minecraft:brand", source: "builtin", status: "ok" },
  },
  {
    name: "chat_message",
    packetId: 0x07,
    direction: "outgoing",
    length: SHOWCASE_PAYLOADS.chat_message.raw.length,
    provenance: REWRITTEN,
  },
  {
    name: "player_chat",
    packetId: 0x3c,
    direction: "incoming",
    length: SHOWCASE_PAYLOADS.player_chat.raw.length,
  },
  { name: "set_entity_metadata", packetId: 0x5c, direction: "incoming", length: 64 },
  { name: "entity_velocity", packetId: 0x5b, direction: "incoming", length: 27 },
  { name: "rel_entity_move", packetId: 0x2f, direction: "incoming", length: 22 },
  { name: "bundle_delimiter", packetId: 0x00, direction: "incoming", length: 6 },
  { name: "sound_effect", packetId: 0x6f, direction: "incoming", length: 31 },
  { name: "keep_alive", packetId: 0x26, direction: "incoming", length: 17 },
  { name: "update_time", packetId: 0x69, direction: "incoming", length: 20 },
  {
    name: "spawn_entity",
    packetId: 0x01,
    direction: "incoming",
    length: SHOWCASE_PAYLOADS.spawn_entity.raw.length,
  },
  { name: "named_entity_spawn", packetId: 0x0c, direction: "incoming", length: 62 },
  { name: "teleport_entity", packetId: 0x70, direction: "incoming", length: 44 },
  {
    name: "custom_payload|minecraft:brand",
    packetId: 0x0c,
    direction: "incoming",
    length: 24,
    codec: { id: "builtin:brand", label: "minecraft:brand", source: "builtin", status: "ok" },
  },
  { name: "keep_alive", packetId: 0x0f, direction: "outgoing", length: 17 },
  {
    name: "player_chat",
    packetId: 0x3c,
    direction: "incoming",
    length: SHOWCASE_PAYLOADS.player_chat.raw.length,
  },
  {
    name: "custom_payload|mymod:status",
    packetId: 0x0c,
    direction: "incoming",
    length: 39,
    codec: {
      id: "example:player_status",
      label: "Example player status",
      source: "custom",
      status: "ok",
    },
  },
  {
    name: "login_acknowledged",
    packetId: 0x03,
    direction: "outgoing",
    state: "login",
    length: 5,
    provenance: GENERATED,
  },
  { name: "game_profile", packetId: 0x02, direction: "incoming", state: "login", length: 128 },
  { name: "boss_bar", packetId: 0x0a, direction: "incoming", length: 128 },
  { name: "playerlist_header", packetId: 0x53, direction: "incoming", length: 92 },
  { name: "player_info", packetId: 0x3e, direction: "incoming", length: 240 },
  { name: "window_items", packetId: 0x13, direction: "incoming", length: 420 },
];

function seedPackets(variant: string): PacketSummary[] {
  if (variant === "home") return [];
  const count = variant === "empty" ? 0 : 44;
  const packets: PacketSummary[] = [];
  for (let index = 0; index < count; index += 1) {
    const seed = PACKET_SEEDS[index % PACKET_SEEDS.length]!;
    const id = count - index;
    const packet: PacketSummary = {
      id,
      direction: seed.direction,
      state: seed.state ?? "play",
      version: seed.version ?? "1.21.4",
      packetId: seed.packetId,
      name: seed.name,
      provenance: seed.provenance ?? RELAYED,
      length: seed.length,
      timestamp: BASE_TIME + index * 1000,
    };
    if (seed.name.includes("|")) packet.channel = seed.name.split("|")[1];
    if (seed.codec) packet.codec = seed.codec;
    if (seed.metadataOnly) packet.metadataOnly = true;
    if (seed.validity) {
      packet.validity = seed.validity;
      packet.diagnostic = seed.diagnostic;
    }
    if (seed.name === "player_chat" || seed.name === "chat_message")
      packet.provenance = seed.provenance ?? RELAYED;
    if (seed.name === "spawn_entity") {
      packet.entities = {
        spawns: [{ key: "e:142", type: "zombie" }],
      };
    }
    if (seed.name === "named_entity_spawn") {
      packet.entities = {
        spawns: [
          { key: `e:${200 + index}`, type: "player", uuid: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" },
        ],
        playerSkins: [
          {
            uuid: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
            name: "SteveBuilds",
            skinUrl: "https://textures.minecraft.net/texture/preview",
            capeUrl: "https://textures.minecraft.net/texture/cape",
            slim: false,
            gamemode: "survival",
            ping: 42,
          },
          {
            uuid: "bbbbbbbb-cccc-dddd-eeee-ffffffffffff",
            name: "Alex",
            skinUrl: "https://textures.minecraft.net/texture/preview-2",
            slim: true,
            ping: 180,
          },
        ],
      };
    }
    packets.push(packet);
  }
  if (count > 0) {
    const oldest = packets[Math.floor(count / 2)]!;
    oldest.validity = "invalid";
    oldest.diagnostic = "Trailing 2 bytes after the decoded packet body";
    const metadataPacket = packets[Math.floor(count / 3)]!;
    metadataPacket.metadataOnly = true;
  }
  // Keep showcase packets valid so selecting map_chunk / player_chat in the
  // preview shows decoded data instead of the invalid-packet banner.
  const timer = packets.find((packet, index) => index > count / 2 && packet.name === "update_time");
  const showcaseInvalid = packets.find((packet) => packet.validity === "invalid");
  if (timer && showcaseInvalid) {
    showcaseInvalid.validity = undefined;
    showcaseInvalid.diagnostic = undefined;
    timer.validity = "invalid";
    timer.diagnostic = "Trailing 2 bytes after the decoded packet body";
  }
  return packets.reverse();
}

const FILTERS: Bootstrap["filters"] = [
  {
    id: "f-chat",
    name: "Chat and commands",
    description: "Highlight chat traffic while testing plugins.",
    query: "packet:*chat* OR packet:chat_command*",
    color: "cheese",
    enabled: true,
    actions: { highlight: true, alert: "off", capture: "keep" },
    createdAt: now - 4000,
    updatedAt: now - 4000,
  },
  {
    id: "f-big",
    name: "Large packets",
    description: "Watch chunk and registry payloads over 1 KB.",
    query: "size:>1kb",
    color: "amber",
    enabled: true,
    actions: { highlight: true, alert: "toast", capture: "keep" },
    createdAt: now - 3000,
    updatedAt: now - 3000,
  },
  {
    id: "f-ping",
    name: "Keep-alive noise",
    description: "Drop keep-alives before they reach the capture.",
    query: "packet:keep_alive",
    color: "sky",
    enabled: true,
    actions: { highlight: false, alert: "off", capture: "ignore" },
    createdAt: now - 2000,
    updatedAt: now - 2000,
  },
  {
    id: "f-debug",
    name: "Debug payloads",
    description: "",
    query: 'channel:"mymod:*"',
    color: "coral",
    enabled: false,
    actions: { highlight: false, alert: "desktop", capture: "keep" },
    createdAt: now - 1000,
    updatedAt: now - 1000,
  },
];

const HIDDEN: Record<string, HiddenPacketType[]> = {
  "1.21.4": [
    { name: "update_light", state: "play", direction: "incoming", packetId: 0x2a },
    { name: "keep_alive", state: "play", direction: "incoming", packetId: 0x26 },
  ],
};

const CODECS: CodecCatalogEntry[] = [
  {
    id: "builtin:brand",
    name: "Server brand",
    description: "The server or client brand string sent on minecraft:brand.",
    channels: ["minecraft:brand", "MC|Brand"],
    states: ["configuration", "play"],
    directions: ["incoming", "outgoing"],
    versions: [],
    fields: [{ name: "brand", type: "string" }],
    source: "builtin",
    builtin: true,
    enabled: true,
  },
  {
    id: "builtin:register",
    name: "Register channels",
    description: "Channel list advertised by minecraft:register.",
    channels: ["minecraft:register", "REGISTER"],
    states: ["configuration", "play"],
    directions: ["incoming", "outgoing"],
    versions: [],
    fields: [{ name: "channels", type: "nulList" }],
    source: "builtin",
    builtin: true,
    enabled: true,
  },
  {
    id: "builtin:unregister",
    name: "Unregister channels",
    description: "Channel list removed by minecraft:unregister.",
    channels: ["minecraft:unregister", "UNREGISTER"],
    states: ["configuration", "play"],
    directions: ["incoming", "outgoing"],
    versions: [],
    fields: [{ name: "channels", type: "nulList" }],
    source: "builtin",
    builtin: true,
    enabled: true,
  },
  {
    id: "builtin:velocity",
    name: "Velocity player info",
    description: "Velocity modern forwarding version and address data.",
    channels: ["velocity:player_info"],
    states: ["login"],
    directions: ["incoming"],
    versions: ["1.13.*", "1.20.*", "1.21.*"],
    fields: [
      { name: "version", type: "u8" },
      { name: "address", type: "string" },
      { name: "uuid", type: "uuid" },
    ],
    source: "builtin",
    builtin: true,
    enabled: true,
  },
  {
    id: "example:player_status",
    name: "Example player status",
    description: "Decode a modded player status payload.",
    channels: ["mymod:status", "mymod:events"],
    states: ["play"],
    directions: ["incoming", "outgoing"],
    versions: ["1.21.*"],
    fields: [
      { name: "version", type: "u8" },
      { name: "name", type: "string" },
      { name: "health", type: "f32" },
      {
        name: "position",
        type: "struct",
        fields: [
          { name: "x", type: "i32" },
          { name: "y", type: "i32" },
          { name: "z", type: "i32" },
        ],
      },
      { name: "tags", type: "array", count: "varint", of: { type: "string" } },
      { name: "flags", type: "switch", on: "version", cases: { "1": { type: "u8" } } },
    ] as CodecFieldSpec[],
    source: "custom",
    builtin: false,
    enabled: true,
    createdAt: now - 10_000,
    updatedAt: now - 10_000,
  },
];

const PREVIEW_PREFERENCES: AppPreferences = {
  transferRedirects: "ask",
  chatSigning: "auto",
  logging: {
    fileEnabled: true,
    directory: "",
    format: "text",
    includeDecoded: false,
    maxFileSizeMb: 16,
  },
  ui: { scale: 1, monitorListWidth: null },
  mcp: {
    enabled: true,
    port: 3847,
    authToken: "preview_bearer_token_0123456789abcdefghijklmnopqrstuvwxyz",
  },
};

const LOG_STATUS = {
  resolvedDirectory: "C:\\Users\\Alex\\AppData\\Roaming\\Cheese\\logs",
  filePath: "C:\\Users\\Alex\\AppData\\Roaming\\Cheese\\logs\\packets-2026-12-27.log",
  lastError: null,
};

const MCP_STATUS = {
  status: "listening" as const,
  host: "127.0.0.1",
  port: 3847,
  url: "http://127.0.0.1:3847/mcp",
  lastError: null,
  startedAt: now - 30_000,
};

const EMPTY_MCP_USAGE: McpUsageSnapshot = {
  requests: 0,
  activeRequests: 0,
  failedRequests: 0,
  rejectedRequests: 0,
  lastRequestAt: null,
  calls: 0,
  activeCalls: 0,
  failedCalls: 0,
  lastCallAt: null,
  byName: {},
  recent: [],
};

const MCP_USAGE: McpUsageSnapshot = {
  requests: 64,
  activeRequests: 1,
  failedRequests: 1,
  rejectedRequests: 2,
  lastRequestAt: now - 400,
  calls: 39,
  activeCalls: 1,
  failedCalls: 1,
  lastCallAt: now - 400,
  byName: {
    "tool:get_overview": { calls: 8, errors: 0, lastCalledAt: now - 6000, lastDurationMs: 4 },
    "tool:get_state": { calls: 7, errors: 0, lastCalledAt: now - 400, lastDurationMs: null },
    "tool:search_packets": { calls: 6, errors: 0, lastCalledAt: now - 9000, lastDurationMs: 12 },
    "tool:screenshot": { calls: 4, errors: 0, lastCalledAt: now - 2300, lastDurationMs: 700 },
    "tool:launch_bot": { calls: 2, errors: 0, lastCalledAt: now - 42_000, lastDurationMs: 820 },
    "resource:overview": { calls: 3, errors: 1, lastCalledAt: now - 11_000, lastDurationMs: 35 },
  },
  recent: [
    {
      id: 39,
      kind: "tool",
      name: "get_state",
      status: "running",
      startedAt: now - 400,
      completedAt: null,
      durationMs: null,
      error: null,
    },
    {
      id: 38,
      kind: "tool",
      name: "screenshot",
      status: "ok",
      startedAt: now - 3000,
      completedAt: now - 2300,
      durationMs: 700,
      error: null,
    },
    {
      id: 37,
      kind: "tool",
      name: "bot_chat",
      status: "ok",
      startedAt: now - 5200,
      completedAt: now - 5200,
      durationMs: 3,
      error: null,
    },
    {
      id: 36,
      kind: "tool",
      name: "search_packets",
      status: "error",
      startedAt: now - 9000,
      completedAt: now - 8980,
      durationMs: 20,
      error: "Enter a valid search query before running it.",
    },
    {
      id: 35,
      kind: "resource",
      name: "overview",
      status: "ok",
      startedAt: now - 11_000,
      completedAt: now - 10_965,
      durationMs: 35,
      error: null,
    },
  ],
};

const EMPTY_BOTS_SNAPSHOT: BotServiceSnapshot = {
  total: 0,
  active: 0,
  ready: 0,
  bots: [],
  recentActivity: [],
};

const BOTS_SNAPSHOT: BotServiceSnapshot = {
  total: 1,
  active: 1,
  ready: 1,
  bots: [
    {
      label: "Probe",
      username: "CheeseMcpBot",
      host: "play.example.com",
      port: 25565,
      requestedVersion: "1.21.4",
      version: "1.21.4",
      auth: "offline",
      state: "ready",
      connected: true,
      spawned: true,
      kicked: false,
      error: null,
      authPrompt: null,
      createdAt: now - 42_000,
      connectedAt: now - 41_000,
      spawnedAt: now - 39_500,
      endedAt: null,
      lastActivityAt: now - 2300,
      position: { x: 128.4, y: 72, z: -64.2 },
      dimension: "overworld",
      health: 17,
      food: 14,
      ping: 42,
      warnings: [],
    },
  ],
  recentActivity: [
    {
      id: 5,
      username: "CheeseMcpBot",
      kind: "render",
      message: "Rendered screenshot 640×360 PNG",
      timestamp: now - 2300,
      status: "ok",
    },
    {
      id: 4,
      username: "CheeseMcpBot",
      kind: "action",
      message: "Aimed camera to yaw 135°, pitch 12.5°",
      timestamp: now - 4200,
      status: "ok",
    },
    {
      id: 3,
      username: "CheeseMcpBot",
      kind: "action",
      message: "Chat: chunk borders fixed",
      timestamp: now - 5200,
      status: "ok",
    },
    {
      id: 2,
      username: "CheeseMcpBot",
      kind: "state",
      message: "Spawned on play.example.com:25565 (Java 1.21.4)",
      timestamp: now - 39_500,
      status: "ok",
    },
    {
      id: 1,
      username: "CheeseMcpBot",
      kind: "launch",
      message: "Launched on play.example.com:25565 as CheeseMcpBot (Java 1.21.4)",
      timestamp: now - 42_000,
      status: "ok",
    },
  ],
};

let scriptSequence = 1;

function createPreviewScripts(): ScriptsSnapshot {
  const chatLogger: ScriptRecord = {
    id: "script-chat-logger",
    name: "Chat logger",
    description: "Logs chat and session lifecycle lines to the console.",
    source: SCRIPT_EXAMPLE,
    enabled: true,
    createdAt: now - 120_000,
    updatedAt: now - 60_000,
  };
  const keepAliveGuard: ScriptRecord = {
    id: "script-keepalive-guard",
    name: "Keep-alive guard",
    description: "Drops empty keep-alive noise during packet capture tests.",
    source: `cheese.on("packet.incoming", (event) => {\n  if (event.name !== "keep_alive") return;\n  console.log("keep alive", event.data.keepAliveId);\n});\n`,
    enabled: false,
    createdAt: now - 90_000,
    updatedAt: now - 45_000,
  };
  return {
    scripts: [chatLogger, keepAliveGuard],
    statuses: {
      [chatLogger.id]: {
        state: "ready",
        lastError: null,
        loadedAt: now - 60_000,
        eventsHandled: 148,
        actionsTaken: 0,
      },
      [keepAliveGuard.id]: {
        state: "disabled",
        lastError: null,
        loadedAt: null,
        eventsHandled: 0,
        actionsTaken: 0,
      },
    },
    logs: [
      {
        id: 1,
        scriptId: chatLogger.id,
        scriptName: chatLogger.name,
        level: "log",
        message: "Session 1 connected (1.21.4)",
        timestamp: now - 54_000,
      },
      {
        id: 2,
        scriptId: chatLogger.id,
        scriptName: chatLogger.name,
        level: "log",
        message: 'Outgoing command: "msg Alex chunk borders fixed"',
        timestamp: now - 42_000,
      },
      {
        id: 3,
        scriptId: chatLogger.id,
        scriptName: chatLogger.name,
        level: "info",
        message: '{"senderName":"Alex","message":"chunk borders fixed after relog"}',
        timestamp: now - 30_000,
      },
      {
        id: 4,
        scriptId: chatLogger.id,
        scriptName: chatLogger.name,
        level: "warn",
        message: "update_light handler took 42 ms; close to the 50 ms budget",
        timestamp: now - 18_000,
      },
    ],
  };
}

const previewScripts: ScriptsSnapshot = createPreviewScripts();

function cloneScriptsSnapshot(): ScriptsSnapshot {
  return structuredClone(previewScripts);
}

interface PreviewHeldPacket {
  item: InterceptQueueItem;
  json: string;
  rawHex: string;
}

let previewInterceptState: { config: InterceptConfig; held: PreviewHeldPacket[] } | null = null;
let previewRuleSequence = 1;

function previewInterceptSnapshot(): InterceptSnapshot {
  const state = ensurePreviewInterceptState();
  const queue = structuredClone(state.held.map((entry) => entry.item));
  return {
    config: structuredClone(state.config),
    queue,
    pausedId: queue[0]?.status === "paused" ? queue[0].id : null,
  };
}

function ensurePreviewInterceptState(): {
  config: InterceptConfig;
  held: PreviewHeldPacket[];
} {
  if (previewInterceptState) return previewInterceptState;
  const base = createDefaultInterceptConfig();
  if (variant() !== "intercept") {
    previewInterceptState = { config: base, held: [] };
    return previewInterceptState;
  }

  const config: InterceptConfig = {
    enabled: true,
    rules: [
      {
        id: "rule-chat",
        name: "Chat and commands",
        description: "Pause chat and command packets for editing.",
        enabled: true,
        direction: "both",
        state: "play",
        patterns: ["*chat*", "chat_command"],
        createdAt: now - 120_000,
        updatedAt: now - 60_000,
      },
      {
        id: "rule-keepalive",
        name: "Keep-alives",
        description: "Example of a narrower disabled rule.",
        enabled: false,
        direction: "incoming",
        state: "play",
        patterns: ["keep_alive"],
        createdAt: now - 90_000,
        updatedAt: now - 90_000,
      },
    ],
  };

  const held: PreviewHeldPacket[] = [
    {
      item: {
        id: "preview-held-1",
        status: "paused",
        version: "1.21.4",
        state: "play",
        direction: "outgoing",
        packetId: 0x07,
        name: "chat_command",
        length: 46,
        timestamp: now - 1500,
      },
      json: formatInterceptJson({
        command: "msg Alex chunk borders fixed",
        timestamp: 1870834528891n,
        salt: 3918800291144n,
      }),
      rawHex: `07${"00".repeat(45)}`,
    },
    {
      item: {
        id: "preview-held-2",
        status: "queued",
        version: "1.21.4",
        state: "play",
        direction: "incoming",
        packetId: 0x3c,
        name: "player_chat",
        length: 358,
        timestamp: now - 1400,
      },
      json: formatInterceptJson({
        senderName: "Alex",
        message: "chunk borders fixed after relog",
        timestamp: 1870834528891n,
      }),
      rawHex: `3c${"01".repeat(357)}`,
    },
    {
      item: {
        id: "preview-held-3",
        status: "queued",
        version: "1.21.4",
        state: "play",
        direction: "incoming",
        packetId: 0x26,
        name: "keep_alive",
        length: 17,
        timestamp: now - 1300,
      },
      json: formatInterceptJson({ keepAliveId: 1870834521044n }),
      rawHex: `26${"00".repeat(16)}`,
    },
  ];

  previewInterceptState = { config, held };
  return previewInterceptState;
}

function previewAdvanceInterceptQueue(): void {
  const state = ensurePreviewInterceptState();
  for (let index = 0; index < state.held.length; index += 1) {
    const entry = state.held[index]!;
    entry.item.status = "queued";
  }
  while (state.held.length > 0) {
    const head = state.held[0]!;
    if (interceptConfigMatchesPacket(state.config, head.item)) {
      head.item.status = "paused";
      break;
    }
    state.held.shift();
  }
}

function previewPausedPacket(id: string): InterceptPausedPacket | null {
  const state = ensurePreviewInterceptState();
  const head = state.held[0];
  if (head?.item.status !== "paused" || head.item.id !== id) return null;
  return { ...head.item, json: head.json, rawHex: head.rawHex };
}

function previewResolvePaused(id: string): boolean {
  if (!previewPausedPacket(id)) return false;
  const state = ensurePreviewInterceptState();
  state.held.shift();
  previewAdvanceInterceptQueue();
  return true;
}

function previewSaveRule(
  input: InterceptRuleInput,
  originalId: string | null,
): ActionResult<{ rule: InterceptRule; snapshot: InterceptSnapshot }> {
  const state = ensurePreviewInterceptState();
  const read = readInterceptRuleInput(input);
  if (!read.ok) return previewFail("invalid_intercept_rule", "Invalid pause rule", read.error);
  const timestamp = Date.now();
  const existing = originalId
    ? state.config.rules.find((rule) => rule.id === originalId)
    : undefined;
  if (originalId && !existing) {
    return previewFail(
      "intercept_rule_not_found",
      "Pause rule not found",
      "That pause rule no longer exists.",
    );
  }
  const rule: InterceptRule = {
    ...read.value,
    id: existing?.id ?? `rule-preview-${previewRuleSequence++}`,
    createdAt: existing?.createdAt ?? timestamp,
    updatedAt: timestamp,
  };
  state.config.rules = existing
    ? state.config.rules.map((entry) => (entry.id === rule.id ? rule : entry))
    : [...state.config.rules, rule];
  return ok({ rule: structuredClone(rule), snapshot: previewInterceptSnapshot() });
}

function variant(): string {
  return new URLSearchParams(window.location.search).get("state") ?? "live";
}

function buildBootstrap(): Bootstrap {
  const state = variant();
  const listening = state !== "home";
  return {
    catalog: CATALOG,
    accounts: ACCOUNTS,
    settings: {
      targetHost: "play.example.com",
      targetPort: 25565,
      version: "1.21.4",
      listenHost: "127.0.0.1",
      listenPort: 25565,
      spoofHost: "",
      spoofUuid: "",
      forgeFml: "",
      selectedAccountId: "acc-microsoft",
    },
    preferences: PREVIEW_PREFERENCES,
    logStatus: LOG_STATUS,
    mcpStatus: MCP_STATUS,
    mcpUsage: state === "empty" ? EMPTY_MCP_USAGE : MCP_USAGE,
    bots: state === "empty" ? EMPTY_BOTS_SNAPSHOT : BOTS_SNAPSHOT,
    proxy: listening
      ? {
          status: "listening",
          listen: { host: "127.0.0.1", port: 25565 },
          target: { host: "play.example.com", port: 25565 },
          version: "1.21.4",
          account: { id: "acc-microsoft", username: "SteveBuilds", mode: "microsoft" },
          sessionActive: state !== "empty",
          startedAt: now - 60_000,
        }
      : { status: "stopped", sessionActive: false },
    packets: seedPackets(state),
    captureGeneration: 1,
    wikiUrl: "https://minecraft.wiki/w/Java_Edition_protocol/Packets",
    filters: state === "empty" ? [] : FILTERS,
    recentSearches:
      state === "empty" ? [] : ["packet:map_chunk", "dir:in state:play", 'json:"health"'],
    hiddenPacketTypes: state === "empty" ? {} : HIDDEN,
    detailLevels: makeDetailLevels(),
    profiles:
      state === "empty"
        ? []
        : [
            {
              id: "profile-pvp",
              name: "PvP triage",
              description: "Chat, knockback, and entity tracking filters.",
              filters: FILTERS.slice(0, 2),
              hiddenPacketTypes: HIDDEN,
              detailLevels: makeDetailLevels(),
              createdAt: now - 20_000,
              updatedAt: now - 5_000,
            },
          ],
    activeProfileId: state === "empty" ? null : "profile-pvp",
    codecs: state === "empty" ? CODECS.filter((codec) => codec.builtin) : CODECS,
    scripts:
      state === "empty" || state === "home" ? emptyScriptsSnapshot() : cloneScriptsSnapshot(),
    intercept: previewInterceptSnapshot(),
  };
}

function findPacket(id: number): PacketSummary | undefined {
  return buildBootstrap().packets.find((packet) => packet.id === id);
}

function dataPreviewFor(packet: PacketSummary): string {
  if (packet.name === "chat_message") {
    return '{"message":"anyone else seeing chunk borders not load?","timestamp":1870834528891}';
  }
  if (packet.name.includes("chat")) {
    return '{"message":"chunk borders fixed after relog","timestamp":1870834528891}';
  }
  if (packet.name.includes("map_chunk")) {
    return '{"x":12,"z":-4,"heightmaps":{"type":"compound","value":{}}}';
  }
  if (packet.name === "map") {
    return '{"itemDamage":12,"scale":1,"columns":128,"rows":128,"data":"0x..."}';
  }
  if (packet.name.includes("custom_payload")) {
    return `{"channel":"${packet.channel ?? "minecraft:brand"}","data":"0x0a4d4f4453"}`;
  }
  if (packet.name.includes("keep_alive")) return '{"keepAliveId":1870834521044}';
  if (packet.name === "window_items")
    return '{"windowId":4,"stateId":12,"items":[{"itemId":836,"itemCount":5}]}';
  if (packet.name === "player_info")
    return '{"action":{"_value":13,"add_player":true},"data":[{"uuid":"1111..."}]}';
  if (packet.name === "boss_bar")
    return '{"action":0,"title":{"text":"Ender Dragon"},"health":0.75}';
  if (packet.name === "playerlist_header")
    return '{"header":{"text":"CHEESE SMP"},"footer":{"text":"play.cheese.gg"}}';
  if (packet.name.includes("position")) {
    return '{"x":128.42,"y":72.0,"z":-64.18,"yaw":-135.0,"pitch":12.5}';
  }
  if (packet.name.includes("spawn_entity"))
    return '{"type":143,"entityId":142,"x":128.5,"y":72.0,"z":-64.5}';
  return `{"sample":true,"packetId":${packet.packetId},"length":${packet.length}}`;
}

function toHex(bytes: number[]): string {
  return bytes.map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function buildHexDump(raw: Uint8Array): string {
  const lines: string[] = [];
  for (let offset = 0; offset < raw.length; offset += 16) {
    const row = raw.subarray(offset, offset + 16);
    const hex = Array.from(row, (byte) => byte.toString(16).padStart(2, "0"));
    const groups = [0, 4, 8, 12]
      .map((start) => hex.slice(start, start + 4).join(" "))
      .join("  ")
      .padEnd(48, " ");
    const ascii = Array.from(row, (byte) =>
      byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : ".",
    ).join("");
    lines.push(`${offset.toString(16).padStart(8, "0")}  ${groups}  |${ascii}|`);
  }
  return lines.join("\n");
}

function formatStringsPreview(raw: Uint8Array): string {
  const characters = Array.from(raw, (byte) =>
    byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : ".",
  );
  const wrapped: string[] = [];
  for (let index = 0; index < characters.length; index += 100) {
    wrapped.push(characters.slice(index, index + 100).join(""));
  }
  return wrapped.join("\n");
}

function detailFor(packet: PacketSummary): PacketDetail {
  const showcase = showcasePayloadFor(packet);
  const jsonValue = showcase
    ? showcase.json
    : { sample: true, packetId: packet.packetId, payload: "0x0a4d4f4453" };
  const json = JSON.stringify(jsonValue, null, 2);
  const raw = showcase
    ? showcase.raw
    : new TextEncoder().encode(`\u0001${packet.name} sample payload for ${packet.version}`);
  const rawHex = toHex(Array.from(raw));
  const strings = formatStringsPreview(raw);
  return {
    ...packet,
    preview: {
      hexDump: buildHexDump(raw),
      rawHex,
      json,
      strings,
      hexTruncated: false,
      jsonTruncated: false,
      stringsTruncated: false,
    },
    validation:
      packet.validity === "invalid"
        ? {
            validity: "invalid",
            reason: "trailing_bytes",
            diagnostic: packet.diagnostic ?? "Trailing bytes after packet body",
            rawBytes: raw.length,
            encodedBytes: raw.length - 2,
            firstDifference: raw.length - 2,
          }
        : {
            validity: "valid",
            reason: "valid",
            rawBytes: raw.length,
            encodedBytes: raw.length,
          },
  };
}

const PACKET_TYPES: PacketTypeInfo[] = [
  { name: "keep_alive", packetId: 0x26, state: "play", direction: "incoming" },
  { name: "keep_alive", packetId: 0x0f, state: "play", direction: "outgoing" },
  { name: "update_light", packetId: 0x2a, state: "play", direction: "incoming" },
  { name: "map_chunk", packetId: 0x27, state: "play", direction: "incoming" },
  { name: "player_chat", packetId: 0x3c, state: "play", direction: "incoming" },
  { name: "chat_message", packetId: 0x07, state: "play", direction: "outgoing" },
  { name: "position_look", packetId: 0x18, state: "play", direction: "outgoing" },
  { name: "spawn_entity", packetId: 0x01, state: "play", direction: "incoming" },
  { name: "login_start", packetId: 0x00, state: "login", direction: "outgoing" },
  { name: "login_acknowledged", packetId: 0x03, state: "login", direction: "outgoing" },
];

function ok<T>(data: T): ActionResult<T> {
  return { ok: true, data };
}

function previewError(method: string): ActionResult<never> {
  const error: AppError = {
    code: "preview_unavailable",
    title: "Not available in preview",
    message: `The preview shim has no response for ${method}.`,
  };
  return { ok: false, error };
}

function previewFail(code: string, title: string, message: string): ActionResult<never> {
  return { ok: false, error: { code, title, message } };
}

function savePreviewScript(input: {
  script: ScriptDefinition;
  originalId: string | null;
}): ActionResult<{ script: ScriptRecord; snapshot: ScriptsSnapshot }> {
  const source = input.script?.source;
  const name = (input.script?.name ?? "").trim();
  if (!name) return previewFail("invalid_script", "Invalid script", "Script name is required.");
  if (typeof source !== "string" || !source.trim()) {
    return previewFail("invalid_script", "Invalid script", "Script source cannot be empty.");
  }
  try {
    new Function(source);
  } catch (error) {
    return previewFail(
      "script_syntax_error",
      "Script has a syntax error",
      error instanceof Error ? error.message : String(error),
    );
  }
  if (
    previewScripts.scripts.some(
      (script) =>
        script.id !== input.originalId && script.name.toLowerCase() === name.toLowerCase(),
    )
  ) {
    return previewFail(
      "script_exists",
      "Script name already exists",
      `A script named “${name}” already exists. Choose another name.`,
    );
  }
  const timestamp = Date.now();
  const existing = previewScripts.scripts.find((script) => script.id === input.originalId);
  const record: ScriptRecord = {
    id: existing?.id ?? `script-preview-${scriptSequence++}`,
    name,
    description: (input.script.description ?? "").trim(),
    source,
    enabled: Boolean(input.script.enabled),
    createdAt: existing?.createdAt ?? timestamp,
    updatedAt: timestamp,
  };
  previewScripts.scripts = existing
    ? previewScripts.scripts.map((script) => (script.id === record.id ? record : script))
    : [...previewScripts.scripts, record];
  previewScripts.statuses[record.id] = {
    state: record.enabled ? "ready" : "disabled",
    lastError: null,
    loadedAt: record.enabled ? timestamp : null,
    eventsHandled: existing?.enabled ? (previewScripts.statuses[record.id]?.eventsHandled ?? 0) : 0,
    actionsTaken: 0,
  };
  return ok({ script: record, snapshot: cloneScriptsSnapshot() });
}

function handleRequest(method: string, params: unknown): unknown {
  const input = (params ?? {}) as Record<string, unknown>;
  requestLog.push(method);

  if (method === "getBootstrap" && variant() === "booterror") {
    throw new Error("The preview shim was asked to fail during bootstrap.");
  }

  switch (method) {
    case "getBootstrap":
      if (variant() === "loading") {
        return new Promise((resolve) => window.setTimeout(() => resolve(buildBootstrap()), 5000));
      }
      return buildBootstrap();
    case "openLiveView":
      return ok({ opened: true });
    case "getLiveViewState":
      return previewLiveViewState();
    case "updateLiveViewSettings":
      return updatePreviewLiveViewSettings(input.settings);
    case "renderLiveFrame":
      return renderPreviewLiveFrame();
    case "windowControl":
      return { maximized: false };
    case "setTitleBarMaxOverlay":
      return {};
    case "getPacketPreviews": {
      const ids = Array.isArray(input.ids) ? (input.ids as number[]) : [];
      const previews: PacketRowPreview[] = ids.map((id) => {
        const packet = findPacket(id);
        return { id, dataPreview: packet ? dataPreviewFor(packet) : "" };
      });
      return ok({ previews });
    }
    case "getPacketDetail": {
      const packet = findPacket(Number(input.id));
      return ok({ detail: packet ? detailFor(packet) : null });
    }
    case "getPacketFullJson": {
      const packet = findPacket(Number(input.id));
      const json = packet ? JSON.stringify(detailFor(packet), null, 2) : "{}";
      return ok({ json, length: json.length });
    }
    case "getPacketFullHex": {
      const packet = findPacket(Number(input.id));
      const detail = packet ? detailFor(packet) : null;
      const rawHex = detail?.preview.rawHex ?? "";
      return ok({ hexDump: detail?.preview.hexDump ?? "", rawHex, byteLength: rawHex.length / 2 });
    }
    case "getPacketFieldMap": {
      const packet = findPacket(Number(input.id));
      if (!packet) return ok({ fieldMap: null });
      const showcase = showcasePayloadFor(packet);
      const size = detailFor(packet).preview.rawHex.length / 2;
      return ok({
        fieldMap: {
          header: { start: 0, end: 1 },
          spans: showcase ? structuredClone(showcase.spans) : [{ path: [], start: 0, end: size }],
          truncated: false,
        },
      });
    }
    case "getPacketWikiTarget": {
      const packet = findPacket(Number(input.id));
      if (!packet) return previewError(method);
      return ok({
        target: {
          version: packet.version,
          protocol: 769,
          state: packet.state,
          direction: packet.direction,
          bound: packet.direction === "incoming" ? "clientbound" : "serverbound",
          packetName: packet.name.split("|")[0],
          anchor: "Packet_format",
          heading: "Packet format",
          url: "https://minecraft.wiki/w/Java_Edition_protocol/Packets#Packet_format",
          pageUrl: "https://minecraft.wiki/w/Java_Edition_protocol/Packets",
          pageTitle: "Java Edition protocol/Packets",
          pageVersion: "26.3",
          pageProtocol: 777,
          pageMatchesVersion: false,
          newerThanWiki: false,
          match: "approximate",
          note: "Wiki page documents Java 26.3 (protocol 777); this packet is from Java 1.21.4. Field layouts can differ for older versions.",
        },
      });
    }
    case "deletePacket":
      return ok({ deleted: true });
    case "clearPackets":
      return ok({ cleared: 44 });
    case "savePacket":
      return ok({
        path: "C:\\Users\\Alex\\Downloads\\Cheese\\packet-00001-map_chunk.json",
        filename: "packet-00001-map_chunk.json",
        directory: "C:\\Users\\Alex\\Downloads\\Cheese",
      });
    case "resendPacket":
      return ok({ resent: true });
    case "pickCaptureFile":
      return ok({ path: null, filename: null });
    case "pickExportDirectory":
      return ok({ path: "C:\\Users\\Alex\\Downloads\\Cheese" });
    case "exportCapture":
      return ok({
        format: "cheese",
        path: "C:\\Users\\Alex\\Downloads\\Cheese\\capture.cheese",
        filename: "capture.cheese",
        directory: "C:\\Users\\Alex\\Downloads\\Cheese",
        packetCount: 44,
        metadataOnlyCount: 0,
        sizeBytes: 4096,
      });
    case "writeExportFile":
      return ok({
        path: "C:\\Users\\Alex\\Downloads\\Cheese\\stats.md",
        filename: "stats.md",
        directory: "C:\\Users\\Alex\\Downloads\\Cheese",
        bytes: 2048,
      });
    case "searchPackets": {
      const query = String(input.query ?? "").trim();
      const packets = buildBootstrap().packets;
      const needle = query
        .replace(/^strings:|^json:/, "")
        .replace(/"/g, "")
        .toLowerCase();
      const matches = packets
        .filter((packet) => dataPreviewFor(packet).toLowerCase().includes(needle))
        .slice(0, 8)
        .map((packet) => ({
          id: packet.id,
          views: ["strings", "json"] as Array<"strings" | "json" | "hex">,
          counts: { hex: 0, strings: 2, json: 1 },
        }));
      return ok({ query, matches });
    }
    case "getPacketMatches":
      return ok({
        id: Number(input.id),
        query: String(input.query ?? ""),
        hex: [{ start: 4, end: 9 }],
        strings: [{ start: 4, end: 9 }],
        json: [{ path: ["sample"], part: "key", start: 0, end: 6 }],
        counts: { hex: 1, strings: 1, json: 1 },
        truncated: false,
      });
    case "evaluateFilters": {
      const packets = buildBootstrap().packets;
      const byId = packets
        .filter((packet) => packet.name.includes("chat"))
        .map((packet) => packet.id);
      const bigIds = packets.filter((packet) => packet.length > 300).map((packet) => packet.id);
      return ok({
        results: [
          { id: "f-chat", packetIds: byId, contentMatches: 4 },
          { id: "f-big", packetIds: bigIds, contentMatches: 0 },
          { id: "f-ping", packetIds: [], contentMatches: 0 },
          { id: "f-debug", packetIds: [], contentMatches: 0 },
        ],
        ignoredPackets: 6,
        ignoredBytes: 102,
        skippedPackets: 0,
        skippedBytes: 0,
      });
    }
    case "getPacketTypes":
      return ok({ types: PACKET_TYPES });
    case "getScripts":
      return cloneScriptsSnapshot();
    case "saveScript":
      return savePreviewScript(input as { script: ScriptDefinition; originalId: string | null });
    case "deleteScript": {
      const id = String(input.id ?? "");
      previewScripts.scripts = previewScripts.scripts.filter((script) => script.id !== id);
      delete previewScripts.statuses[id];
      previewScripts.logs = previewScripts.logs.filter((entry) => entry.scriptId !== id);
      return ok({ snapshot: cloneScriptsSnapshot() });
    }
    case "setScriptEnabled": {
      const id = String(input.id ?? "");
      const enabled = input.enabled === true;
      const timestamp = Date.now();
      const previous = previewScripts.scripts.find((script) => script.id === id);
      previewScripts.scripts = previewScripts.scripts.map((script) =>
        script.id === id ? { ...script, enabled, updatedAt: timestamp } : script,
      );
      const current = previewScripts.statuses[id];
      previewScripts.statuses[id] = enabled
        ? {
            state: "ready",
            lastError: null,
            loadedAt: timestamp,
            eventsHandled: previous?.enabled ? (current?.eventsHandled ?? 0) : 0,
            actionsTaken: 0,
          }
        : {
            state: "disabled",
            lastError: null,
            loadedAt: null,
            eventsHandled: 0,
            actionsTaken: 0,
          };
      return ok({ snapshot: cloneScriptsSnapshot() });
    }
    case "clearScriptLogs": {
      const scriptId = typeof input.scriptId === "string" ? input.scriptId : null;
      previewScripts.logs =
        scriptId === null ? [] : previewScripts.logs.filter((entry) => entry.scriptId !== scriptId);
      return ok({ snapshot: cloneScriptsSnapshot() });
    }
    case "setInterceptEnabled": {
      if (typeof input.enabled !== "boolean") {
        return previewFail(
          "invalid_intercept",
          "Invalid intercept setting",
          "Intercept enabled state must be true or false.",
        );
      }
      const state = ensurePreviewInterceptState();
      state.config.enabled = input.enabled;
      if (!input.enabled) state.held = [];
      return ok({ snapshot: previewInterceptSnapshot() });
    }
    case "saveInterceptRule": {
      const originalId = typeof input.originalId === "string" ? input.originalId : null;
      return previewSaveRule(input.rule as InterceptRuleInput, originalId);
    }
    case "deleteInterceptRule": {
      const state = ensurePreviewInterceptState();
      const id = String(input.id ?? "");
      if (!state.config.rules.some((rule) => rule.id === id)) {
        return previewFail(
          "intercept_rule_not_found",
          "Pause rule not found",
          "That pause rule no longer exists.",
        );
      }
      state.config.rules = state.config.rules.filter((rule) => rule.id !== id);
      return ok({ snapshot: previewInterceptSnapshot() });
    }
    case "setInterceptRuleEnabled": {
      const state = ensurePreviewInterceptState();
      const id = String(input.id ?? "");
      const enabled = input.enabled === true;
      const existing = state.config.rules.find((rule) => rule.id === id);
      if (!existing) {
        return previewFail(
          "intercept_rule_not_found",
          "Pause rule not found",
          "That pause rule no longer exists.",
        );
      }
      state.config.rules = state.config.rules.map((rule) =>
        rule.id === id ? { ...rule, enabled, updatedAt: Date.now() } : rule,
      );
      return ok({ snapshot: previewInterceptSnapshot() });
    }
    case "getInterceptPacket": {
      const packet = previewPausedPacket(String(input.id ?? ""));
      if (!packet) {
        return previewFail(
          "intercept_packet_not_found",
          "Packet is not paused",
          "That packet is no longer waiting for review.",
        );
      }
      return ok({ packet });
    }
    case "forwardInterceptPacket": {
      const id = String(input.id ?? "");
      if (!previewPausedPacket(id)) {
        return previewFail(
          "intercept_forward_failed",
          "Could not forward packet",
          "That packet is no longer paused.",
        );
      }
      if (typeof input.dataJson === "string") {
        const parsed = readInterceptJson(input.dataJson);
        if (!parsed.ok) {
          return previewFail("intercept_forward_failed", "Could not forward packet", parsed.error);
        }
        if (
          typeof parsed.value !== "object" ||
          parsed.value === null ||
          Array.isArray(parsed.value)
        ) {
          return previewFail(
            "intercept_forward_failed",
            "Could not forward packet",
            "Packet data must be a JSON object.",
          );
        }
      }
      previewResolvePaused(id);
      return ok({ snapshot: previewInterceptSnapshot() });
    }
    case "dropInterceptPacket": {
      const id = String(input.id ?? "");
      if (!previewResolvePaused(id)) {
        return previewFail(
          "intercept_drop_failed",
          "Could not drop packet",
          "That packet is no longer paused.",
        );
      }
      return ok({ snapshot: previewInterceptSnapshot() });
    }
    case "updatePreferences": {
      const preferences = input.preferences as AppPreferences;
      return ok({ preferences, logStatus: LOG_STATUS, mcpStatus: MCP_STATUS });
    }
    case "updateSettings":
      return ok({ settings: input.settings });
    case "saveRecentSearches":
      return ok({ recentSearches: input.recents });
    case "addOfflineAccount":
      return ok({ account: ACCOUNTS[0], settings: buildBootstrap().settings });
    case "deleteAccount":
      return ok({ settings: buildBootstrap().settings });
    case "startListening":
      return ok({ proxy: buildBootstrap().proxy });
    case "stopListening":
      return ok({ proxy: { status: "stopped", sessionActive: false } });
    case "respondTransfer":
      return ok({ decision: input.decision, preferences: PREVIEW_PREFERENCES });
    case "microsoftAuthStart":
      return ok({
        flowId: "preview-flow",
        userCode: "K7QP-2XMN",
        verificationUri: "https://www.microsoft.com/link",
        expiresInSeconds: 900,
      });
    case "microsoftAuthCancel":
      return ok({ cancelled: true });
    case "openExternal":
    case "copyText":
      return ok({});
    case "createFilter":
    case "updateFilter":
    case "deleteFilter":
    case "setFilterEnabled":
    case "duplicateFilter":
    case "importFilters":
    case "saveFilterProfile":
    case "updateFilterProfile":
    case "deleteFilterProfile":
    case "activateFilterProfile":
    case "overwriteFilterProfile":
    case "duplicateFilterProfile":
    case "setHiddenPacketTypes":
    case "applyHiddenPreset":
    case "clearHiddenPacketTypes":
    case "setCaptureDetailLevels":
    case "saveCodec":
    case "deleteCodec":
    case "setCodecEnabled":
    case "importCodecs":
      return ok({});
    default:
      return previewError(method);
  }
}

// biome-ignore lint/complexity/noStaticOnlyClass: mirrors the Electrobun Electroview static API
export class Electroview {
  static defineRPC(config: { handlers?: { messages?: Record<string, MessageHandler> } }): {
    request: (method: string, params: unknown) => unknown;
  } {
    for (const [name, handler] of Object.entries(config.handlers?.messages ?? {})) {
      messageHandlers.set(name, handler);
    }
    return { request: handleRequest };
  }
}

declare global {
  interface Window {
    __previewEmit?: (name: string, payload: unknown) => void;
    __previewRequests?: () => string[];
  }
}

if (typeof window !== "undefined") {
  (window as unknown as { __electrobun?: unknown }).__electrobun = { preview: true };
  window.__previewEmit = (name, payload) => {
    messageHandlers.get(name)?.(payload);
  };
  window.__previewRequests = () => [...requestLog];
}
