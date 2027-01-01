import { describe, expect, test } from "bun:test";
import type { PacketDetail, PacketSummary } from "@shared/contracts/models";
import {
  buildMatchIndexByView,
  clampMatchIndex,
  clipMatchesToPreview,
  getPacketActionState,
  hasPacketRender,
  otherContentViewsWithMatches,
  pickAutoContentTab,
  resolveDetailTabNavigation,
  resolveVisibleDetailTab,
} from "@/renderer/features/monitor/detail/packetDetailModel";

function summary(overrides: Partial<PacketSummary> = {}): PacketSummary {
  return {
    id: 1,
    direction: "incoming",
    state: "play",
    version: "1.20.4",
    packetId: 0x26,
    name: "keep_alive",
    provenance: { kind: "relayed" },
    length: 9,
    timestamp: 1,
    ...overrides,
  };
}

describe("packet detail model", () => {
  test("disables actions without a selection and explains why", () => {
    const state = getPacketActionState(null, true, null);
    expect(state.hasSelection).toBe(false);
    expect(state.actionsDisabled).toBe(true);
    expect(state.hideDisabled).toBe(true);
    expect(state.deleteTitle).toBe("Select a packet first.");
    expect(state.saveTitle).toBe("Select a packet first.");
    expect(state.hintText).toBe("Select a packet to enable actions.");
  });

  test("metadata-only packets explain the missing payload on save and resend", () => {
    const state = getPacketActionState(summary({ metadataOnly: true }), true, null);
    expect(state.metadataOnly).toBe(true);
    expect(state.actionsDisabled).toBe(false);
    expect(state.saveDisabled).toBe(true);
    expect(state.resendDisabled).toBe(true);
    expect(state.saveTitle).toBe(
      "Payload not retained: this packet was captured at the Metadata detail level.",
    );
    expect(state.hintText).toBe("Metadata-only capture · payload was not retained.");
  });

  test("pauses actions while stopped and reports busy state", () => {
    const stopped = getPacketActionState(summary(), false, null);
    expect(stopped.actionsDisabled).toBe(true);
    expect(stopped.deleteTitle).toBe("Actions are disabled while the proxy is stopped.");
    expect(stopped.hintText).toBe("Actions are paused while the proxy is stopped.");

    const busy = getPacketActionState(summary(), true, "delete");
    expect(busy.busy).toBe(true);
    expect(busy.deleteTitle).toBe("Another action is in progress.");
    expect(busy.hideDisabled).toBe(true);
  });

  test("allows save/resend for packet states that can be replayed", () => {
    const play = getPacketActionState(summary(), true, null);
    expect(play.actionsDisabled).toBe(false);
    expect(play.saveDisabled).toBe(false);
    expect(play.resendDisabled).toBe(false);
    expect(play.resendTitle).toBeUndefined();
    expect(play.hintText).toBe("Resend replays this packet on the active session.");

    const login = getPacketActionState(summary({ state: "login" }), true, null);
    expect(login.resendable).toBe(false);
    expect(login.resendDisabled).toBe(true);
    expect(login.resendTitle).toBe(
      "Resend is only available for configuration and play packets (this packet is Login).",
    );
  });

  test("clips byte ranges to the retained preview prefix", () => {
    expect(clipMatchesToPreview([], 64)).toEqual([]);
    expect(
      clipMatchesToPreview(
        [
          { start: 0, end: 4 },
          { start: 60, end: 80 },
          { start: 64, end: 70 },
        ],
        64,
      ),
    ).toEqual([
      { start: 0, end: 4 },
      { start: 60, end: 64 },
    ]);
  });

  test("clamps match cursors and resolves tab keyboard navigation", () => {
    expect(clampMatchIndex(5, 0)).toBeNull();
    expect(clampMatchIndex(-2, 3)).toBe(0);
    expect(clampMatchIndex(9, 3)).toBe(2);

    expect(resolveDetailTabNavigation(0, "ArrowLeft", 4)).toBe(3);
    expect(resolveDetailTabNavigation(3, "ArrowRight", 4)).toBe(0);
    expect(resolveDetailTabNavigation(2, "Home", 4)).toBe(0);
    expect(resolveDetailTabNavigation(0, "End", 4)).toBe(3);
    expect(resolveDetailTabNavigation(1, "Enter", 4)).toBeNull();
  });

  test("picks auto tabs, builds clamped match indices, and lists other matching views", () => {
    const counts = { strings: 0, json: 2, hex: 1 };
    expect(pickAutoContentTab(["strings", "json", "hex"], counts)).toBe("json");
    expect(pickAutoContentTab(["strings"], { strings: 0, json: 0, hex: 0 })).toBeNull();
    expect(pickAutoContentTab(["hex"], counts)).toBe("hex");

    expect(
      buildMatchIndexByView({ strings: 9, json: -3, hex: 1 }, { ...counts, strings: 3 }),
    ).toEqual({
      strings: 2,
      json: 0,
      hex: 0,
    });
    expect(
      buildMatchIndexByView({ strings: 0, json: 0, hex: 0 }, { strings: 0, json: 0, hex: 0 }),
    ).toEqual({ strings: null, json: null, hex: null });
    expect(otherContentViewsWithMatches(counts, "hex")).toEqual(["json"]);
  });

  test("detects render availability and falls back from Render to Json", () => {
    const chatSummary = summary({ id: 7, name: "chat", direction: "incoming" });
    const detailWith = (
      summaryValue: PacketSummary,
      json: string,
      overrides: Partial<PacketDetail> = {},
    ): PacketDetail => ({
      ...summaryValue,
      preview: {
        hexDump: "",
        rawHex: "",
        json,
        strings: "",
        hexTruncated: false,
        jsonTruncated: false,
        stringsTruncated: false,
      },
      ...overrides,
    });

    expect(hasPacketRender(null, null)).toBe(false);
    expect(hasPacketRender(summary({ name: "keep_alive" }), null)).toBe(false);
    expect(hasPacketRender(chatSummary, null)).toBe(true);
    expect(hasPacketRender(chatSummary, detailWith(chatSummary, '{"message":"hi"}'))).toBe(true);
    expect(hasPacketRender(chatSummary, detailWith(chatSummary, '{"message":""}'))).toBe(false);
    expect(
      hasPacketRender(
        summary({ id: 9, name: "chat", metadataOnly: true }),
        detailWith(summary({ id: 9, name: "chat" }), '{"message":"hi"}'),
      ),
    ).toBe(false);
    expect(hasPacketRender(summary({ id: 8, name: "window_items" }), null)).toBe(true);
    expect(hasPacketRender(summary({ id: 10, name: "boss_bar" }), null)).toBe(true);
    expect(hasPacketRender(summary({ id: 11, name: "player_info" }), null)).toBe(true);
    expect(hasPacketRender(summary({ id: 14, name: "map" }), null)).toBe(true);
    expect(hasPacketRender(summary({ id: 15, name: "map_chunk" }), null)).toBe(true);
    expect(hasPacketRender(summary({ id: 16, name: "spawn_entity" }), null)).toBe(true);
    const mapSummary = summary({ id: 17, name: "map" });
    expect(hasPacketRender(mapSummary, detailWith(mapSummary, '{"itemDamage":2}'))).toBe(true);
    const chunkSummary = summary({ id: 18, name: "map_chunk" });
    expect(hasPacketRender(chunkSummary, detailWith(chunkSummary, '{"x":1,"z":2}'))).toBe(true);
    const entitySummary = summary({
      id: 19,
      name: "spawn_entity",
      entities: { spawns: [{ key: "e:5", type: "zombie" }] },
    });
    expect(
      hasPacketRender(entitySummary, detailWith(entitySummary, '{"entityId":5,"type":143}')),
    ).toBe(true);

    const dialogSummary = summary({ id: 12, name: "show_dialog" });
    expect(
      hasPacketRender(dialogSummary, detailWith(dialogSummary, '{"dialog":{"dialog":4}}')),
    ).toBe(false);

    const truncatedSummary = summary({ id: 13, name: "chat" });
    const truncatedDetail = detailWith(truncatedSummary, "{", {
      preview: {
        hexDump: "",
        rawHex: "",
        json: "{",
        strings: "",
        hexTruncated: false,
        jsonTruncated: true,
        stringsTruncated: false,
      },
    });
    expect(hasPacketRender(truncatedSummary, truncatedDetail)).toBe(true);

    expect(resolveVisibleDetailTab("render", true)).toBe("render");
    expect(resolveVisibleDetailTab("render", false)).toBe("json");
    expect(resolveVisibleDetailTab("hex", false)).toBe("hex");
    expect(resolveVisibleDetailTab("render", true)).toBe("render");
  });
});
