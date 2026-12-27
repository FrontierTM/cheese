import { describe, expect, test } from "bun:test";
import {
  DEFAULT_WIKI_DEVELOPMENT_URL,
  DEFAULT_WIKI_URL,
  type PacketDirection,
  type ProtocolState,
} from "@shared/contracts/models";
import {
  compareMinecraftVersionToWiki,
  resolvePacketWikiTarget,
  WIKI_PAGE,
  WIKI_STATE_FALLBACKS,
} from "@shared/wiki";
import { WIKI_ANCHOR_TITLES, WIKI_PACKET_ANCHORS } from "@shared/wiki/wikiPacketMap";
import { getProtocolVersion, loadVersionData, SUPPORTED_VERSIONS } from "@/main/protocol/catalog";

function target(input: {
  version?: string;
  protocol?: number;
  state?: ProtocolState;
  direction?: PacketDirection;
  name: string;
  wikiUrl?: string;
}) {
  return resolvePacketWikiTarget({
    version: input.version ?? "26.3",
    protocol: input.protocol ?? 777,
    state: input.state ?? "play",
    direction: input.direction ?? "incoming",
    name: input.name,
    wikiUrl: input.wikiUrl,
  });
}

function packetNames(version: string, state: ProtocolState, direction: PacketDirection): string[] {
  const protocolData = loadVersionData(version).protocol as Record<string, unknown>;
  const stateData = protocolData?.[state] as Record<string, unknown> | undefined;
  const directionData = stateData?.[direction === "incoming" ? "toClient" : "toServer"] as
    | Record<string, unknown>
    | undefined;
  const packetType = (directionData?.types as Record<string, unknown> | undefined)?.packet;
  const names: string[] = [];
  if (Array.isArray(packetType) && packetType[0] === "container" && Array.isArray(packetType[1])) {
    for (const field of packetType[1] as unknown[]) {
      if (!field || typeof field !== "object") continue;
      const type = (field as { type?: unknown }).type;
      if (!Array.isArray(type) || type[0] !== "mapper") continue;
      const mappings = (type[1] as { mappings?: Record<string, unknown> } | undefined)?.mappings;
      if (!mappings) continue;
      for (const name of Object.values(mappings)) {
        if (typeof name === "string" && !names.includes(name)) names.push(name);
      }
      break;
    }
  }
  return names;
}

describe("packet-aware wiki resolver", () => {
  test("maps state, direction, and duplicate packet names to the exact section", () => {
    expect(
      target({ state: "handshaking", direction: "outgoing", name: "set_protocol" }),
    ).toMatchObject({
      anchor: "Handshake",
      heading: "Handshake",
      match: "exact",
      bound: "serverbound",
      pageMatchesVersion: true,
      note: "",
      url: `${DEFAULT_WIKI_URL}#Handshake`,
    });

    expect(target({ state: "status", direction: "incoming", name: "ping" })).toMatchObject({
      anchor: "Pong_Response_(status)",
      heading: "Pong Response (status)",
      bound: "clientbound",
    });
    expect(target({ state: "status", direction: "outgoing", name: "ping" })).toMatchObject({
      anchor: "Ping_Request_(status)",
      heading: "Ping Request (status)",
      bound: "serverbound",
    });

    expect(
      target({
        state: "login",
        direction: "incoming",
        name: "login_plugin_request|velocity:player_info",
      }),
    ).toMatchObject({
      anchor: "Login_Plugin_Request",
      packetName: "login_plugin_request",
      match: "exact",
    });
    expect(target({ state: "login", direction: "outgoing", name: "login_start" })).toMatchObject({
      anchor: "Login_Start",
      heading: "Login Start",
    });

    expect(
      target({ state: "configuration", direction: "incoming", name: "finish_configuration" }),
    ).toMatchObject({ anchor: "Finish_Configuration" });
    expect(
      target({ state: "configuration", direction: "outgoing", name: "finish_configuration" }),
    ).toMatchObject({ anchor: "Acknowledge_Finish_Configuration" });
    expect(
      target({ state: "configuration", direction: "incoming", name: "custom_payload" }),
    ).toMatchObject({ anchor: "Plugin_Message_(clientbound)" });
    expect(
      target({ state: "configuration", direction: "outgoing", name: "custom_payload" }),
    ).toMatchObject({ anchor: "Plugin_Message_(serverbound)" });

    expect(target({ name: "keep_alive", direction: "incoming" })).toMatchObject({
      anchor: "Keep_Alive_(clientbound)",
      heading: "Keep Alive (clientbound)",
    });
    expect(target({ name: "keep_alive", direction: "outgoing" })).toMatchObject({
      anchor: "Keep_Alive_(serverbound)",
      heading: "Keep Alive (serverbound)",
    });
    expect(target({ name: "close_window", direction: "incoming" })).toMatchObject({
      anchor: "Close_Container",
    });
    expect(target({ name: "close_window", direction: "outgoing" })).toMatchObject({
      anchor: "Close_Container_2",
    });
    expect(target({ name: "difficulty", direction: "incoming" })).toMatchObject({
      anchor: "Change_Difficulty",
    });
    expect(target({ name: "set_difficulty", direction: "outgoing" })).toMatchObject({
      anchor: "Change_Difficulty_2",
    });
    expect(target({ name: "player_chat", direction: "incoming" })).toMatchObject({
      anchor: "Player_Chat_Message",
    });
    expect(target({ name: "chat_message", direction: "outgoing" })).toMatchObject({
      anchor: "Chat_Message",
      heading: "Chat Message",
    });
    expect(target({ name: "map_chunk", direction: "incoming" })).toMatchObject({
      anchor: "Chunk_Data_and_Update_Light",
      heading: "Chunk Data and Update Light",
    });
    expect(target({ name: "spectate_entity", direction: "outgoing" })).toMatchObject({
      anchor: "Spectator_Action",
      match: "approximate",
    });
    expect(target({ name: "update_sign", direction: "outgoing" })).toMatchObject({
      anchor: "Update_Sign",
      heading: "Update Sign",
    });
  });

  test("keeps older protocol versions version-aware and marks renamed or removed packets", () => {
    const oldMapChunk = target({
      version: "1.20.4",
      protocol: 765,
      state: "play",
      direction: "incoming",
      name: "map_chunk",
    });
    expect(oldMapChunk).toMatchObject({
      anchor: "Chunk_Data_and_Update_Light",
      match: "exact",
      pageMatchesVersion: false,
      newerThanWiki: false,
    });
    expect(oldMapChunk.note).toContain("Java 26.3 (protocol 777)");
    expect(oldMapChunk.note).toContain("Java 1.20.4 (protocol 765)");
    expect(oldMapChunk.note).toContain("older versions");
    expect(oldMapChunk.developmentUrl).toBeUndefined();

    const oldChat = target({
      version: "1.8.8",
      protocol: 47,
      state: "play",
      direction: "incoming",
      name: "chat",
    });
    expect(oldChat).toMatchObject({
      anchor: "System_Chat_Message",
      heading: "System Chat Message",
      match: "approximate",
      pageMatchesVersion: false,
    });
    expect(oldChat.note).toContain("renamed or merged");

    const oldSpawn = target({
      version: "1.16.5",
      protocol: 754,
      state: "play",
      direction: "incoming",
      name: "named_entity_spawn",
    });
    expect(oldSpawn).toMatchObject({
      anchor: "Spawn_Entity",
      heading: "Spawn Entity",
      match: "approximate",
    });

    const removed = target({
      version: "1.12.2",
      protocol: 340,
      state: "play",
      direction: "incoming",
      name: "bed",
    });
    expect(removed).toMatchObject({
      anchor: WIKI_STATE_FALLBACKS.play.anchor,
      heading: "Play",
      match: "state",
    });
    expect(removed.note).toContain('No wiki section is mapped to "bed"');

    const snapshot = target({
      version: "21w07a",
      protocol: 1_073_741_839,
      state: "play",
      direction: "incoming",
      name: "keep_alive",
    });
    expect(snapshot).toMatchObject({
      anchor: "Keep_Alive_(clientbound)",
      pageMatchesVersion: false,
      newerThanWiki: false,
    });
    expect(snapshot.note).toContain("Java 21w07a");
    expect(snapshot.developmentUrl).toBeUndefined();
  });

  test("points newer protocol versions at the development page and falls back for new packets", () => {
    const newer = target({
      version: "26.4.1",
      protocol: 779,
      state: "play",
      direction: "incoming",
      name: "keep_alive",
    });
    expect(newer).toMatchObject({
      anchor: "Keep_Alive_(clientbound)",
      match: "exact",
      pageMatchesVersion: false,
      newerThanWiki: true,
      developmentUrl: DEFAULT_WIKI_DEVELOPMENT_URL,
    });
    expect(newer.note).toContain("newer than the wiki page");
    expect(newer.note).toContain("Java 26.4.1 (protocol 779)");

    const newPacket = target({
      version: "26.4",
      protocol: 778,
      state: "login",
      direction: "incoming",
      name: "apply_options",
    });
    expect(newPacket).toMatchObject({
      anchor: WIKI_STATE_FALLBACKS.login.anchor,
      heading: "Login",
      match: "state",
      newerThanWiki: true,
      developmentUrl: DEFAULT_WIKI_DEVELOPMENT_URL,
    });

    const unknown = target({ name: "unknown_packet_0xfe", direction: "incoming" });
    expect(unknown).toMatchObject({
      anchor: WIKI_STATE_FALLBACKS.play.anchor,
      heading: "Play",
      match: "state",
    });
    expect(unknown.note).toContain("unknown packet");
  });

  test("accepts a custom wiki URL override and strips fragments", () => {
    const custom = target({
      name: "keep_alive",
      wikiUrl: "https://example.test/protocol#stale",
    });
    expect(custom.pageUrl).toBe("https://example.test/protocol");
    expect(custom.url).toBe("https://example.test/protocol#Keep_Alive_(clientbound)");
    expect(custom.pageTitle).toBe(WIKI_PAGE.title);
  });

  test("requires both the wiki version and protocol to match, and ignores stale fragments", () => {
    const mismatched = target({
      version: WIKI_PAGE.version,
      protocol: WIKI_PAGE.protocol + 1,
      name: "keep_alive",
    });
    expect(mismatched.pageMatchesVersion).toBe(false);
    expect(mismatched.note).toContain("reports protocol");
    const fragmentOnly = target({ name: "keep_alive", wikiUrl: "#stale" });
    expect(fragmentOnly.pageUrl).toBe(DEFAULT_WIKI_URL);
    expect(fragmentOnly.url).toBe(`${DEFAULT_WIKI_URL}#Keep_Alive_(clientbound)`);
  });

  test("compares releases, pre-releases, and snapshots against the wiki version", () => {
    expect(compareMinecraftVersionToWiki("1.20.4")).toBe(-1);
    expect(compareMinecraftVersionToWiki("1.19-pre1")).toBe(-1);
    expect(compareMinecraftVersionToWiki("1.9.1-pre2")).toBe(-1);
    expect(compareMinecraftVersionToWiki("15w40b")).toBe(-1);
    expect(compareMinecraftVersionToWiki("21w07a")).toBe(-1);
    expect(compareMinecraftVersionToWiki("26.3")).toBe(0);
    expect(compareMinecraftVersionToWiki("26.4")).toBe(1);
    expect(compareMinecraftVersionToWiki("26.4.1")).toBe(1);
  });

  test("covers every supported version packet with a mapped or fallback section", () => {
    const states: ProtocolState[] = ["handshaking", "status", "login", "configuration", "play"];
    const directions: PacketDirection[] = ["incoming", "outgoing"];
    const fallbackKeys = new Set<string>();
    let checked = 0;

    for (const version of SUPPORTED_VERSIONS) {
      const protocol = getProtocolVersion(version);
      for (const state of states) {
        for (const direction of directions) {
          for (const name of packetNames(version, state, direction)) {
            const resolved = target({ version, protocol, state, direction, name });
            checked += 1;
            expect(resolved.anchor, `${version} ${state}/${direction}/${name}`).toBeTruthy();
            expect(resolved.heading).toBeTruthy();
            expect(resolved.url).toBe(`${DEFAULT_WIKI_URL}#${resolved.anchor}`);
            expect(["exact", "approximate", "state"]).toContain(resolved.match);
            if (resolved.match === "state") {
              fallbackKeys.add(`${state}/${direction}/${name}`);
              expect(resolved.anchor).toBe(WIKI_STATE_FALLBACKS[state].anchor);
            }
          }
        }
      }
    }

    expect(checked).toBeGreaterThan(1000);
    expect(fallbackKeys.size).toBe(15);
    for (const key of fallbackKeys) {
      expect(WIKI_PACKET_ANCHORS[key]).toBeUndefined();
    }
  });

  test("every curated anchor has a title and every heading title resolves", () => {
    for (const [key, value] of Object.entries(WIKI_PACKET_ANCHORS)) {
      const anchor = value.replace(/^~/, "");
      expect(anchor, key).toBeTruthy();
      expect(WIKI_ANCHOR_TITLES[anchor], key).toBeTruthy();
    }
    for (const fallback of Object.values(WIKI_STATE_FALLBACKS)) {
      expect(fallback.anchor).toBeTruthy();
      expect(fallback.heading).toBeTruthy();
    }
  });
});
