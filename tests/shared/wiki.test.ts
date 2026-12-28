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
import {
  WIKI_HISTORICAL_ANCHOR_TITLES,
  WIKI_REVISION_DATA,
  WIKI_VERSION_PAGES,
} from "@shared/wiki/wikiVersionData";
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

  test("targets each Minecraft version's own archived wiki revision", () => {
    const v12111 = target({
      version: "1.21.11",
      protocol: 774,
      state: "play",
      direction: "incoming",
      name: "keep_alive",
    });
    expect(v12111).toMatchObject({
      anchor: "Clientbound_Keep_Alive_(play)",
      heading: "Clientbound Keep Alive (play)",
      match: "exact",
      pageVersion: "1.21.11",
      pageProtocol: 774,
      pageRevision: 3501809,
      archived: true,
      pageMatchesVersion: true,
      newerThanWiki: false,
      note: "",
    });
    expect(v12111.pageUrl).toBe(`${DEFAULT_WIKI_URL}?oldid=3501809`);
    expect(v12111.url).toBe(`${DEFAULT_WIKI_URL}?oldid=3501809#Clientbound_Keep_Alive_(play)`);
    expect(v12111.note).not.toContain("26.3");
    expect(v12111.developmentUrl).toBeUndefined();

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
      pageVersion: "1.20.4",
      pageProtocol: 765,
      pageRevision: 2773269,
      archived: true,
      pageMatchesVersion: true,
      note: "",
    });
    expect(oldMapChunk.pageUrl).toBe(`${DEFAULT_WIKI_URL}?oldid=2773269`);
    expect(oldMapChunk.developmentUrl).toBeUndefined();

    const oldChat = target({
      version: "1.8.8",
      protocol: 47,
      state: "play",
      direction: "incoming",
      name: "chat",
    });
    expect(oldChat).toMatchObject({
      anchor: "Chat_Message",
      heading: "Chat Message",
      match: "exact",
      pageVersion: "1.8.8",
      pageProtocol: 47,
      pageRevision: 2772040,
      archived: true,
      pageMatchesVersion: true,
      note: "",
    });

    const oldSpawn = target({
      version: "1.16.5",
      protocol: 754,
      state: "play",
      direction: "incoming",
      name: "named_entity_spawn",
    });
    expect(oldSpawn).toMatchObject({
      anchor: "Spawn_Player",
      heading: "Spawn Player",
      match: "exact",
      pageVersion: "1.16.5",
      pageProtocol: 754,
      archived: true,
      pageMatchesVersion: true,
    });

    const oldBed = target({
      version: "1.12.2",
      protocol: 340,
      state: "play",
      direction: "incoming",
      name: "bed",
    });
    expect(oldBed).toMatchObject({
      anchor: "Use_Bed",
      heading: "Use Bed",
      match: "exact",
      pageVersion: "1.12.2",
      pageProtocol: 340,
      pageRevision: 2772359,
      archived: true,
      pageMatchesVersion: true,
      note: "",
    });

    const missing = target({
      version: "1.12.2",
      protocol: 340,
      state: "play",
      direction: "incoming",
      name: "not_a_packet",
    });
    expect(missing).toMatchObject({
      anchor: WIKI_REVISION_DATA["2772359"]!.stateAnchors.play,
      heading: "Play",
      match: "state",
      archived: true,
    });
    expect(missing.note).toContain('No wiki section is mapped to "not_a_packet"');

    const snapshot = target({
      version: "21w07a",
      protocol: 1_073_741_839,
      state: "play",
      direction: "incoming",
      name: "keep_alive",
    });
    expect(snapshot).toMatchObject({
      anchor: "Keep_Alive_(clientbound)",
      pageVersion: "1.16.5",
      pageProtocol: 754,
      pageRevision: 2772610,
      archived: true,
      pageMatchesVersion: false,
      newerThanWiki: false,
    });
    expect(snapshot.note).toContain("Java 21w07a");
    expect(snapshot.note).toContain("Java 1.16.5");
    expect(snapshot.developmentUrl).toBeUndefined();

    // 1.21.10 and 1.21.9 share protocol 773 but the 1.21.10 page had a stale
    // debug packet layout; matching by packet name keeps debug_sample correct.
    const debugSample = target({
      version: "1.21.10",
      protocol: 773,
      state: "play",
      direction: "incoming",
      name: "debug_sample",
    });
    expect(debugSample).toMatchObject({
      anchor: "Debug_Sample",
      heading: "Debug Sample",
      match: "exact",
      pageVersion: "1.21.10",
      pageProtocol: 773,
      pageMatchesVersion: true,
    });
  });

  test("uses each version's own historical packet names and sections", () => {
    const renamed = (version: string, protocol: number, direction: PacketDirection, name: string) =>
      target({ version, protocol, direction, name }).anchor;

    expect(renamed("1.8.8", 47, "incoming", "chat")).toBe("Chat_Message");
    expect(renamed("1.12.2", 340, "incoming", "map_chunk")).toBe("Chunk_Data");
    expect(renamed("1.16.3", 753, "outgoing", "enchant_item")).toBe("Click_Window_Button");
    expect(renamed("1.16.3", 753, "outgoing", "set_creative_slot")).toBe(
      "Creative_Inventory_Action",
    );
    expect(renamed("1.16.3", 753, "outgoing", "name_item")).toBe("Name_Item");
    expect(renamed("1.16.5", 754, "incoming", "named_entity_spawn")).toBe("Spawn_Player");
    expect(renamed("1.21.11", 774, "outgoing", "enchant_item")).toBe("Click_Container_Button");
    expect(renamed("1.21.11", 774, "outgoing", "recipe_book")).toBe("Change_Recipe_Book_Settings");
    expect(renamed("1.21.11", 774, "outgoing", "displayed_recipe")).toBe("Set_Seen_Recipe");
    expect(renamed("1.21.11", 774, "incoming", "entity_teleport")).toBe(
      "Synchronize_Vehicle_Position",
    );
    expect(renamed("1.21.11", 774, "incoming", "sync_entity_position")).toBe("Teleport_Entity");
    expect(renamed("26.3", 777, "outgoing", "enchant_item")).toBe("Click_Container_Button");
    expect(renamed("26.3", 777, "outgoing", "recipe_book")).toBe("Change_Recipe_Book_Settings");
    expect(renamed("26.3", 777, "outgoing", "displayed_recipe")).toBe("Set_Seen_Recipe");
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
      const page = WIKI_VERSION_PAGES[version];
      const expectedPageVersion = page?.version ?? WIKI_PAGE.version;
      const expectedPageProtocol = page?.protocol ?? WIKI_PAGE.protocol;
      for (const state of states) {
        for (const direction of directions) {
          for (const name of packetNames(version, state, direction)) {
            const resolved = target({ version, protocol, state, direction, name });
            checked += 1;
            expect(resolved.anchor, `${version} ${state}/${direction}/${name}`).toBeTruthy();
            expect(resolved.heading).toBeTruthy();
            expect(resolved.pageVersion, `${version} pageVersion`).toBe(expectedPageVersion);
            expect(resolved.pageProtocol, `${version} pageProtocol`).toBe(expectedPageProtocol);
            if (page && !page.current) {
              expect(resolved.archived).toBe(true);
              expect(resolved.pageRevision).toBe(page.revision);
              expect(resolved.pageUrl).toBe(`${DEFAULT_WIKI_URL}?oldid=${page.revision}`);
            } else {
              expect(resolved.archived).toBeUndefined();
              expect(resolved.pageUrl).toBe(DEFAULT_WIKI_URL);
            }
            expect(resolved.url).toBe(`${resolved.pageUrl}#${resolved.anchor}`);
            expect(["exact", "approximate", "state"]).toContain(resolved.match);
            if (resolved.match === "state") {
              fallbackKeys.add(`${state}/${direction}/${name}`);
              const fallbackAnchor =
                page && !page.current
                  ? WIKI_REVISION_DATA[String(page.revision)]!.stateAnchors[state]
                  : WIKI_STATE_FALLBACKS[state].anchor;
              expect(resolved.anchor).toBe(fallbackAnchor);
            }
          }
        }
      }
    }

    expect(checked).toBeGreaterThan(1000);
    expect(fallbackKeys.size).toBeGreaterThan(0);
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
    for (const [version, page] of Object.entries(WIKI_VERSION_PAGES)) {
      if (page.current) continue;
      const revision = WIKI_REVISION_DATA[String(page.revision)];
      expect(revision, `${version} revision ${page.revision}`).toBeTruthy();
      if (!revision) continue;
      expect(revision.revision).toBe(page.revision);
      expect(revision.version).toBe(page.version);
      expect(revision.protocol).toBe(page.protocol);
      for (const state of ["handshaking", "status", "login", "configuration", "play"] as const) {
        if (state === "configuration" && revision.protocol < 764) continue;
        expect(revision.stateAnchors[state], `${version} ${state}`).toBeTruthy();
      }
      for (const [key, value] of Object.entries(revision.anchors)) {
        const anchor = value.replace(/^~/, "");
        expect(anchor, `${version} ${key}`).toBeTruthy();
        expect(
          WIKI_ANCHOR_TITLES[anchor] ?? WIKI_HISTORICAL_ANCHOR_TITLES[anchor],
          `${version} ${key} -> ${anchor}`,
        ).toBeTruthy();
      }
    }
  });
});
