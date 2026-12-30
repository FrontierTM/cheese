// WebStorm's ES6UnusedImports false-positives on `test` when a literal contains the word "test".
//noinspection ES6UnusedImports
import { describe, expect, test } from "bun:test";
import { createRequire } from "node:module";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { generateMcpAuthToken } from "@shared/settings/mcp";
import { AppService } from "@/main/app/AppService";
import {
  chatComponent,
  createFakeMineflayerBot,
  type FakeBotFixture,
  makeItem,
} from "../support/botFixtures";
import { delay, getFreePort, makeTempDir, waitUntil } from "../support/helpers";
import { callTool } from "../support/mcpClient";
import {
  registerTestResources,
  startMockBackend,
  startProxyAndJoin,
} from "../support/testResources";

const { cleanups, openBackends } = registerTestResources();
const require = createRequire(import.meta.url);
const mineflayerRequire = createRequire(require.resolve("mineflayer"));

function setupApp(options: { version?: string } = {}) {
  const root = makeTempDir("gui-debug");
  cleanups.push(root);
  const fixtures: FakeBotFixture[] = [];
  const service = new AppService({
    dataDir: join(root, "data"),
    downloadsDir: join(root, "downloads"),
    emit: () => undefined,
    configWatchIntervalMs: 0,
    botFactory: () => {
      const fixture = createFakeMineflayerBot({ version: options.version ?? "1.21.4" });
      fixtures.push(fixture);
      setTimeout(() => {
        fixture.bot.emit("login");
        fixture.bot.emit("spawn");
      }, 10);
      return fixture.bot;
    },
  });
  return { root, service, fixtures };
}

async function enableMcp(service: AppService) {
  const port = await getFreePort();
  const token = generateMcpAuthToken();
  const result = await service.updatePreferences({
    ...service.getPreferences(),
    mcp: { enabled: true, port, authToken: token },
  });
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.message);
  const client = new Client({ name: "cheese-gui-debug-test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(result.data.mcpStatus.url!), {
    authProvider: { token: async () => token },
  });
  await client.connect(transport);
  return { client, url: result.data.mcpStatus.url! };
}

function emitPacket(
  fixture: FakeBotFixture,
  name: string,
  data: Record<string, unknown>,
  direction: "incoming" | "outgoing" = "incoming",
) {
  if (direction === "incoming") {
    fixture.bot._client.emit("packet", data, { name, state: "play" });
  } else {
    fixture.bot._client.write(name, data);
  }
}

function windowItems(stateId: number, items: Record<number, unknown>, cursor: unknown = null) {
  const slots: unknown[] = Array.from({ length: 63 }, () => null);
  for (const [slot, item] of Object.entries(items)) slots[Number(slot)] = item;
  return { windowId: 1, stateId, items: slots, carriedItem: cursor };
}

describe("MCP session debugging tools", () => {
  test("exposes window history, authoritative views, semantic search, inventory merge, captures, and waits", async () => {
    const { service, fixtures } = setupApp();
    const { client } = await enableMcp(service);
    try {
      await callTool(client, "launch_bot", {
        host: "127.0.0.1",
        port: 25565,
        username: "ProbeBot",
        version: "1.21.4",
      });
      const fixture = fixtures[0]!;

      const tools = await client.listTools();
      const names = tools.tools.map((tool) => tool.name);
      for (const expected of [
        "click_slot_and_wait",
        "wait_for_window_settle",
        "get_window_history",
        "diff_window",
        "get_player_inventory",
        "snapshot_window",
        "diff_snapshot",
        "start_capture",
        "stop_capture",
        "get_capture",
        "get_window_events",
        "get_action_timeline",
        "send_packet_and_wait",
        "preview_packet",
        "describe_window",
        "find_in_window",
        "get_dialog",
        "submit_dialog",
        "wait_for_slot",
        "wait_for_chat_regex",
        "collect_chat_until",
      ]) {
        expect(names).toContain(expected);
      }
      expect(names).not.toContain("dry_run_packet");
      expect(names).not.toContain("wait_for_menu_predicate");

      emitPacket(fixture, "open_window", {
        windowId: 1,
        inventoryType: 0,
        windowTitle: chatComponent("Example Menu"),
      });
      const playerWindowItems: Record<number, unknown> = {};
      for (let inventorySlot = 9; inventorySlot <= 44; inventorySlot += 1) {
        const item = fixture.bot.inventory.slots[inventorySlot];
        if (item) {
          const windowSlot = 27 + (inventorySlot - 9);
          playerWindowItems[windowSlot] = { ...item, slot: windowSlot };
        }
      }
      emitPacket(
        fixture,
        "window_items",
        windowItems(5, {
          ...playerWindowItems,
          0: makeItem(0, "diamond", 3, {
            customName: "Diamond Lot",
            lore: ["Example lore line"],
            customData: { PublicBukkitValues: { "example:key": "value" }, extra: true },
          }),
          4: makeItem(4, "emerald", 64, { lore: ["Another item"] }),
        }),
      );
      await waitUntil(() => service.getGuiDebugService().tracker.hasSource("bot"), 1000);

      const authoritative = await callTool<{
        open: boolean;
        authoritativeAvailable: boolean;
        stateId: number;
        window: { title: string; slots: Array<{ name: string } | null> };
        pendingOptimistic: boolean;
      }>(client, "get_window", { authoritative: true });
      expect(authoritative.open).toBe(true);
      expect(authoritative.authoritativeAvailable).toBe(true);
      expect(authoritative.stateId).toBe(5);
      expect(authoritative.window.title).toContain("Example Menu");
      expect(authoritative.window.slots[0]?.name).toBe("diamond");

      const described = await callTool<{
        open: boolean;
        title: string;
        ranges: { container: { count: number }; player: { count: number } };
        containerItems: Array<{ slot: number; item: { loreText: string; pdcKeys: string[] } }>;
        clickableSlots: number[];
        cursorItem: unknown;
      }>(client, "describe_window");
      expect(described.open).toBe(true);
      expect(described.title).toContain("Example Menu");
      expect(described.ranges.container.count).toBe(27);
      expect(described.ranges.player.count).toBe(36);
      expect(described.containerItems[0]).toMatchObject({
        slot: 0,
        item: { loreText: expect.stringContaining("Example lore line") },
      });
      expect(described.containerItems[0]?.item.pdcKeys).toContain("example:key");

      const foundLore = await callTool<{
        count: number;
        matches: Array<{ slot: number; item: { name: string } }>;
      }>(client, "find_in_window", { lore: "Example lore" });
      expect(foundLore.count).toBe(1);
      expect(foundLore.matches[0]).toMatchObject({ slot: 0, item: { name: "diamond" } });
      const foundQuery = await callTool<{ matches: Array<{ slot: number }> }>(
        client,
        "find_in_window",
        { query: "emerald" },
      );
      expect(foundQuery.matches.map((match) => match.slot)).toEqual([4]);
      const foundPdc = await callTool<{ matches: Array<{ slot: number }> }>(
        client,
        "find_in_window",
        { pdc_key: "example:key" },
      );
      expect(foundPdc.matches.map((match) => match.slot)).toEqual([0]);

      // Authoritative inventory merge: the open window's player slot 59 maps to inventory slot 41.
      emitPacket(fixture, "set_slot", {
        windowId: 1,
        stateId: 6,
        slot: 59,
        item: makeItem(59, "ender_eye", 2),
      });
      const inventory = await callTool<{
        slots: Array<{ name: string; inventorySlot: number; windowSlot: number } | null>;
        playerSlots: Array<{ inventorySlot: number; windowSlot: number | null }>;
        windowPlayerSlots: Array<{ windowSlot: number; inventorySlot: number }>;
        mergedFromWindow: boolean;
      }>(client, "get_inventory", { item: "ender_eye" });
      expect(inventory.mergedFromWindow).toBe(true);
      expect(inventory.slots[41]).toMatchObject({
        name: "ender_eye",
        inventorySlot: 41,
        windowSlot: 59,
      });
      expect(inventory.playerSlots[41]).toMatchObject({ inventorySlot: 41, windowSlot: 59 });
      expect(inventory.windowPlayerSlots).toContainEqual(
        expect.objectContaining({ windowSlot: 59, inventorySlot: 41 }),
      );
      expect(inventory.slots[43]?.name).toBe("bow");

      // Packet-derived history and same-window diffs.
      emitPacket(fixture, "set_slot", {
        windowId: 1,
        stateId: 6,
        slot: 4,
        item: makeItem(4, "emerald", 32),
      });
      emitPacket(fixture, "window_items", windowItems(7, { 0: makeItem(0, "diamond", 5) }));
      const history = await callTool<{
        snapshots: Array<{
          snapshotId: number;
          stateId: number;
          reason: string;
          containerItems: unknown[];
        }>;
      }>(client, "get_window_history", { window_id: 1 });
      expect(history.snapshots.length).toBeGreaterThanOrEqual(3);
      expect(history.snapshots.at(-1)?.stateId).toBe(7);
      const first = history.snapshots.find((snapshot) => snapshot.stateId === 5)!;
      const last = history.snapshots.at(-1)!;
      const diff = await callTool<{
        changed: boolean;
        stateId: { before: number; after: number; advanced: boolean };
        slots: Array<{ slot: number; region: string; kind: string }>;
      }>(client, "diff_window", {
        from_snapshot_id: first.snapshotId,
        to_snapshot_id: last.snapshotId,
      });
      expect(diff.changed).toBe(true);
      expect(diff.stateId).toMatchObject({ before: 5, after: 7, advanced: true });
      expect(diff.slots.some((change) => change.slot === 0 && change.kind === "changed")).toBe(
        true,
      );

      // click_slot_and_wait captures the outgoing click and authoritative update.
      fixture.bot.clickWindow = async (slot: number, mouseButton: number, mode: number) => {
        fixture.clickedSlots.push({ slot, mouseButton, mode });
        fixture.bot._client.write("window_click", {
          windowId: 1,
          stateId: 7,
          slot,
          mouseButton,
          mode,
          changedSlots: [],
          cursorItem: null,
        });
        setTimeout(() => {
          emitPacket(fixture, "window_items", windowItems(8, { 0: makeItem(0, "diamond", 6) }));
        }, 25);
      };
      const clickWait = await callTool<{
        outcome: string;
        accepted: boolean;
        rejected: boolean;
        sameWindowUpdate: boolean;
        click: { windowId: number; stateId: number; slot: number; mode: number };
        stateIdBefore: number;
        stateIdAfter: number;
        stateIdAdvanced: boolean;
        before: { stateId: number };
        after: { stateId: number };
        changes: { slots: Array<{ slot: number }> };
      }>(client, "click_slot_and_wait", { slot: 0, timeout_ms: 2000, settle_ms: 40 });
      expect(clickWait).toMatchObject({
        outcome: "same_window_update",
        accepted: true,
        rejected: false,
        sameWindowUpdate: true,
        stateIdBefore: 7,
        stateIdAfter: 8,
        stateIdAdvanced: true,
        click: { windowId: 1, stateId: 7, slot: 0, mode: 0 },
      });
      expect(clickWait.before.stateId).toBe(7);
      expect(clickWait.after.stateId).toBe(8);
      expect(clickWait.changes.slots.some((change) => change.slot === 0)).toBe(true);

      // Rejected/resynced click classification (same stateId, no slot change).
      fixture.bot.clickWindow = async (slot: number, mouseButton: number, mode: number) => {
        fixture.clickedSlots.push({ slot, mouseButton, mode });
        fixture.bot._client.write("window_click", {
          windowId: 1,
          stateId: 8,
          slot,
          mouseButton,
          mode,
          changedSlots: [],
          cursorItem: null,
        });
        setTimeout(() => {
          emitPacket(fixture, "window_items", windowItems(8, { 0: makeItem(0, "diamond", 6) }));
        }, 25);
      };
      const rejected = await callTool<{
        outcome: string;
        accepted: boolean;
        rejected: boolean;
        resynced: boolean;
      }>(client, "click_slot_and_wait", { slot: 0, timeout_ms: 2000, settle_ms: 40 });
      expect(rejected).toMatchObject({
        outcome: "rejected_resynced",
        accepted: false,
        rejected: true,
        resynced: true,
      });

      // wait_for_window_settle waits through intermediate window_items states.
      let stateId = 8;
      const settlePromise = callTool<{
        settled: boolean;
        timedOut: boolean;
        stateId: number;
        window: { slots: Array<{ name: string } | null> };
        authoritativeWindow: { stateId: number };
      }>(client, "wait_for_window_settle", { quiet_ms: 150, timeout_ms: 3000 });
      for (const next of [9, 10, 11]) {
        await delay(50);
        stateId = next;
        emitPacket(
          fixture,
          "window_items",
          windowItems(stateId, { 0: makeItem(0, "diamond", stateId) }),
        );
      }
      const settled = await settlePromise;
      expect(settled).toMatchObject({ settled: true, timedOut: false, stateId: 11 });
      expect(settled.window.slots[0]?.name).toBe("diamond");
      expect(settled.authoritativeWindow.stateId).toBe(11);

      // wait_for_slot / menu predicate.
      const slotWait = await callTool<{ found: boolean; timedOut: boolean; matchedSlot: number }>(
        client,
        "wait_for_slot",
        { slot: 0, name: "diamond", count: 11, timeout_ms: 1000 },
      );
      expect(slotWait).toMatchObject({ found: true, timedOut: false, matchedSlot: 0 });

      // Scoped capture + GUI timeline.
      const capture = await callTool<{ captureId: string; active: boolean }>(
        client,
        "start_capture",
        {
          names: ["window_*", "set_slot", "system_chat"],
          label: "click check",
        },
      );
      expect(capture.active).toBe(true);
      emitPacket(fixture, "set_slot", {
        windowId: 1,
        stateId: 12,
        slot: 1,
        item: makeItem(1, "gold_ingot", 4),
      });
      emitPacket(fixture, "system_chat", {
        content: chatComponent("Plugin cancelled"),
        isActionBar: false,
      });
      await waitUntil(() => {
        const current = service.getGuiDebugService().getCapture(capture.captureId) as {
          count?: number;
        };
        return (current.count ?? 0) >= 2;
      }, 1000);
      const stopped = await callTool<{
        stopped: boolean;
        count: number;
        events: Array<{ name: string; summary: string; windowId: number | null }>;
      }>(client, "stop_capture", { capture_id: capture.captureId });
      expect(stopped.stopped).toBe(true);
      expect(stopped.events.map((event) => event.name)).toEqual(["set_slot", "system_chat"]);
      expect(stopped.events[0]?.summary).toContain("set_slot");
      expect(stopped.events[0]?.summary).toContain("Gold Ingot");
      const fetched = await callTool<{ found: boolean; count: number; events: unknown[] }>(
        client,
        "get_capture",
        { capture_id: capture.captureId, include_data: false },
      );
      expect(fetched).toMatchObject({ found: true, count: 2 });
      const timeline = await callTool<{
        events: Array<{ name: string; summary: string }>;
        actions: Array<{ name: string; responses: Array<{ name: string }> }>;
      }>(client, "get_action_timeline", { limit: 50 });
      expect(timeline.events.map((event) => event.name)).toContain("window_click");
      expect(timeline.events.some((event) => event.summary.includes("window_items"))).toBe(true);
      expect(timeline.actions.length).toBeGreaterThanOrEqual(1);
      expect(timeline.actions[0]?.responses.length).toBeGreaterThanOrEqual(1);
      const windowEvents = await callTool<{ events: Array<{ name: string }> }>(
        client,
        "get_window_events",
        { window_id: 1, limit: 100 },
      );
      expect(windowEvents.events.some((event) => event.name === "window_items")).toBe(true);

      // snapshot_window / diff_snapshot captures inventory, window, cursor, and scoreboard state.
      service.getGuiDebugService().tracker.resetSource("bot");
      const before = await callTool<{ snapshotId: number }>(client, "snapshot_window", {
        label: "before",
      });
      fixture.bot.scoreboard.sidebar.items[2].value = 2400;
      fixture.bot.inventory.slots[9] = makeItem(9, "cobblestone", 32);
      fixture.bot.currentWindow.slots[27] = makeItem(27, "cobblestone", 32);
      const after = await callTool<{ snapshotId: number }>(client, "snapshot_window", {
        label: "after",
      });
      const snapshotDiff = await callTool<{
        changed: boolean;
        scoreboard: { changed: boolean };
        inventory: { slots: Array<{ inventorySlot: number; kind: string }> };
        summary: string[];
      }>(client, "diff_snapshot", { from_id: before.snapshotId, to_id: after.snapshotId });
      expect(snapshotDiff.changed).toBe(true);
      expect(snapshotDiff.scoreboard.changed).toBe(true);
      expect(snapshotDiff.inventory.slots).toContainEqual(
        expect.objectContaining({ inventorySlot: 9, kind: "changed" }),
      );
      expect(snapshotDiff.summary.join(" ")).toContain("scoreboard");

      // wait_for_chat_regex and collect_chat_until.
      const positive = callTool<{ found: boolean; messages: Array<{ text: string }> }>(
        client,
        "wait_for_chat_regex",
        { pattern: "Operation\\s+failed", timeout_ms: 2000 },
      );
      await delay(60);
      fixture.bot.emit("message", chatComponent("Operation failed"), "system", null, false);
      expect((await positive).found).toBe(true);
      const negative = await callTool<{ found: boolean; quiet: boolean; negative: boolean }>(
        client,
        "wait_for_chat_regex",
        { pattern: "Never appears", negative: true, timeout_ms: 120 },
      );
      expect(negative).toMatchObject({ found: true, quiet: true, negative: true });
      const negativeHitPromise = callTool<{
        found: boolean;
        quiet: boolean;
        messages: Array<{ text: string }>;
      }>(client, "wait_for_chat_regex", {
        pattern: "Bad thing",
        negative: true,
        timeout_ms: 600,
      });
      await delay(60);
      fixture.bot.emit("message", chatComponent("Bad thing happened"), "system", null, false);
      const negativeHit = await negativeHitPromise;
      expect(negativeHit).toMatchObject({ found: false, quiet: false });
      expect(negativeHit.messages[0]?.text).toBe("Bad thing happened");

      const collectPromise = callTool<{
        count: number;
        messages: Array<{ text: string }>;
        stopped: boolean;
        stoppedBy: string;
      }>(client, "collect_chat_until", {
        regex: "Status|Complete",
        timeout_ms: 1500,
        until_contains: "Complete",
      });
      await delay(50);
      fixture.bot.emit("message", chatComponent("Status pending"), "system", null, false);
      fixture.bot.emit("message", chatComponent("Status done"), "system", null, false);
      fixture.bot.emit("message", chatComponent("Transaction complete"), "system", null, false);
      const collected = await collectPromise;
      expect(collected.stopped).toBe(true);
      expect(collected.stoppedBy).toBe("until");
      expect(collected.messages.map((message) => message.text)).toEqual([
        "Status pending",
        "Status done",
        "Transaction complete",
      ]);

      // send_packet_and_wait arms the waiter before sending.
      setTimeout(() => {
        emitPacket(fixture, "system_chat", {
          content: chatComponent("stats response"),
          isActionBar: false,
        });
      }, 50);
      const sentWait = await callTool<{
        sent: boolean;
        found: boolean;
        timedOut: boolean;
        matched: string[];
        packets: Array<{ name: string; summary: string }>;
      }>(client, "send_packet_and_wait", {
        name: "client_command",
        data: { actionId: "request_stats" },
        expect: ["chat"],
        timeout_ms: 2000,
      });
      expect(sentWait).toMatchObject({ sent: true, found: true, timedOut: false });
      expect(sentWait.packets[0]?.name).toBe("system_chat");
      expect(sentWait.matched).toContain("chat");
      expect(fixture.outgoingPackets.some((packet) => packet.name === "client_command")).toBe(true);
    } finally {
      await client.close();
      await service.dispose();
    }
  }, 30_000);

  test("preview_packet round-trips wire fields and dialogs expose/submit actions", async () => {
    const { service, fixtures } = setupApp({ version: "1.21.8" });
    const { client } = await enableMcp(service);
    try {
      const preview = await callTool<{
        valid: boolean;
        name: string;
        normalizedData: Record<string, unknown>;
        rawBytes: number;
        rawHex: string;
        decoded: { name: string; data: Record<string, unknown> } | null;
        fieldMap: { spans: unknown[] } | null;
        fields: Array<{ name: string }>;
        schema: { referencedTypes: Record<string, unknown> } | null;
      }>(client, "preview_packet", {
        version: "1.21.11",
        name: "window_click",
        data: {
          windowId: 2,
          stateId: 7,
          slot: 0,
          mouseButton: 0,
          mode: 0,
          changedSlots: [],
          cursorItem: null,
        },
      });
      expect(preview.valid).toBe(true);
      expect(preview.name).toBe("window_click");
      expect(preview.rawHex).toMatch(/^[0-9a-f]+$/);
      expect(preview.rawHex.length).toBe(preview.rawBytes * 2);
      expect(preview.decoded?.name).toBe("window_click");
      expect(preview.decoded?.data).toMatchObject({ windowId: 2, stateId: 7, slot: 0 });
      expect(preview.fieldMap?.spans.length).toBeGreaterThan(0);
      expect(preview.fields.map((field) => field.name)).toContain("changedSlots");
      expect(preview.schema?.referencedTypes).toBeDefined();

      await callTool(client, "launch_bot", {
        host: "127.0.0.1",
        port: 25565,
        username: "ProbeBot",
        version: "1.21.8",
      });
      const fixture = fixtures[0]!;
      const str = (value: string) => ({ type: "string", value });
      const compound = (value: Record<string, unknown>) => ({ type: "compound", value });
      const list = (entries: unknown[]) => ({
        type: "list",
        value: { type: "compound", value: entries },
      });
      const dialogNbt = compound({
        type: str("minecraft:multi_action"),
        title: compound({ text: str("Example Dialog") }),
        body: list([
          {
            type: str("minecraft:plain_message"),
            contents: compound({ text: str("Enter value") }),
          },
        ]),
        inputs: list([
          {
            type: str("minecraft:text"),
            key: str("value"),
            label: compound({ text: str("Value") }),
            initial: str("100"),
          },
        ]),
        actions: list([
          {
            label: compound({ text: str("Confirm") }),
            action: compound({
              type: str("custom"),
              id: str("example:confirm"),
              payload: compound({ source: str("dialog") }),
            }),
          },
          {
            label: compound({ text: str("Cancel") }),
            action: compound({ id: str("example:cancel") }),
          },
        ]),
      });
      emitPacket(fixture, "show_dialog", { dialog: dialogNbt });
      const dialog = await callTool<{
        open: boolean;
        title: string;
        inputKeys: string[];
        actionIds: string[];
        labels: string[];
        actions: Array<{ label: string; actionId: string | null; payload: unknown }>;
        inputs: Array<{ key: string; type: string }>;
      }>(client, "get_dialog");
      expect(dialog.open).toBe(true);
      expect(dialog.title).toBe("Example Dialog");
      expect(dialog.inputKeys).toEqual(["value"]);
      expect(dialog.actionIds).toEqual(["example:confirm", "example:cancel"]);
      expect(dialog.labels).toEqual(["Confirm", "Cancel"]);
      expect(dialog.actions[0]).toMatchObject({
        label: "Confirm",
        actionId: "example:confirm",
      });
      expect(dialog.inputs[0]).toMatchObject({ key: "value", type: "text" });

      setTimeout(() => emitPacket(fixture, "clear_dialog", {}), 40);
      const submitted = await callTool<{
        sent: boolean;
        outcome: string;
        closed: boolean;
        found: boolean;
        packet: { name: string; data: { id: string; nbt: unknown } };
        packets: Array<{ name: string }>;
      }>(client, "submit_dialog", {
        button_index: 0,
        inputs: { value: "250" },
        timeout_ms: 2000,
      });
      expect(submitted.sent).toBe(true);
      expect(submitted.packet.name).toBe("custom_click_action");
      expect(submitted.packet.data.id).toBe("example:confirm");
      expect(submitted).toMatchObject({ outcome: "dialog_closed", closed: true, found: true });
      expect(submitted.packets[0]?.name).toBe("clear_dialog");
      const outgoingCustom = fixture.outgoingPackets.find(
        (packet) => packet.name === "custom_click_action",
      );
      expect(outgoingCustom?.params).toMatchObject({ id: "example:confirm" });
    } finally {
      await client.close();
      await service.dispose();
    }
  }, 30_000);

  test("tracks authoritative windows and click outcomes on a proxied session", async () => {
    const { service } = setupApp();
    const { client } = await enableMcp(service);
    try {
      expect(service.addOfflineAccount("SessionUser").ok).toBe(true);
      const account = service.getAccounts().find((entry) => entry.username === "SessionUser");
      if (!account) throw new Error("Missing offline account");
      const { backend, port: backendPort } = await startMockBackend("1.20.4", openBackends);
      service.updateSettings({
        ...service.getSettings(),
        selectedAccountId: account.id,
        targetHost: "127.0.0.1",
        targetPort: backendPort,
        version: "1.20.4",
      });
      service.updateSettings({ ...service.getSettings(), listenPort: await getFreePort() });
      const joined = await startProxyAndJoin({
        service,
        version: "1.20.4",
        backendPort,
        backend,
        listenPort: service.getSettings().listenPort,
        username: "LocalName",
      });
      const server = joined.serverClient as {
        write: (name: string, data: unknown) => void;
        on: (event: string, listener: (packet: Record<string, unknown>) => void) => void;
      };
      server.write("login", {
        entityId: 1,
        isHardcore: false,
        worldNames: ["minecraft:overworld"],
        maxPlayers: 20,
        viewDistance: 8,
        simulationDistance: 8,
        reducedDebugInfo: false,
        enableRespawnScreen: true,
        doLimitedCrafting: false,
        worldType: "minecraft:overworld",
        worldName: "minecraft:overworld",
        hashedSeed: 0n,
        gameMode: 0,
        previousGameMode: -1,
        isDebug: false,
        isFlat: true,
        death: undefined,
        portalCooldown: 0,
      });
      server.write("position", {
        x: 8.5,
        y: 65,
        z: 8.5,
        yaw: 0,
        pitch: 0,
        flags: 0,
        teleportId: 1,
      });
      await waitUntil(
        () => service.getSessionRenderService().getSnapshot().ready,
        6000,
        "proxied session ready",
      );

      const registry = mineflayerRequire("prismarine-registry")("1.20.4");
      const Item = mineflayerRequire("prismarine-item")(registry);
      const nbt = mineflayerRequire("prismarine-nbt");
      const makeNotch = (name: string, count: number, extra?: (item: any) => void) => {
        const item = new Item(registry.itemsByName[name].id, count, null, null);
        extra?.(item);
        return Item.toNotch(item);
      };
      const diamond = makeNotch("diamond", 3) as Record<string, unknown>;
      diamond.nbtData = nbt.comp({
        display: nbt.comp({
          Name: nbt.string('{"text":"Example Diamond"}'),
          Lore: nbt.list({
            type: "string",
            value: ['{"text":"Example lore"}'],
          }),
        }),
      });
      const playerItems = Array.from({ length: 36 }, () => Item.toNotch(null));
      playerItems[32] = makeNotch("ender_eye", 2); // window slot 63? 27+32=59 => inventory slot 41
      const chestItems = Array.from({ length: 63 }, () => Item.toNotch(null));
      chestItems[0] = diamond;
      chestItems[27 + 27] = makeNotch("emerald", 12);
      for (let index = 0; index < 36; index += 1) chestItems[27 + index] = playerItems[index];

      server.write("open_window", {
        windowId: 2,
        inventoryType: "minecraft:generic_9x3",
        windowTitle: nbt.comp({ text: nbt.string("Example") }),
      });
      server.write("window_items", {
        windowId: 2,
        stateId: 7,
        items: chestItems,
        carriedItem: Item.toNotch(null),
      });
      await waitUntil(
        () =>
          service.getGuiDebugService().tracker.authoritativeWindow("session")?.windowId === 2 &&
          service.getGuiDebugService().tracker.authoritativeWindow("session")?.window.stateId === 7,
        3000,
        "session authoritative window",
      );

      const window = await callTool<{
        source: string;
        authoritativeAvailable: boolean;
        stateId: number;
        window: {
          title: string;
          slots: Array<{ displayName: string; customName: string; lore: string[] } | null>;
        };
      }>(client, "get_window", { authoritative: true });
      expect(window).toMatchObject({
        source: "session",
        authoritativeAvailable: true,
        stateId: 7,
        window: { title: "Example" },
      });
      expect(window.window.slots[0]).toMatchObject({
        customName: "Example Diamond",
        lore: ["Example lore"],
      });
      const described = await callTool<{
        title: string;
        containerItems: Array<{
          slot: number;
          item: { displayName: string };
        }>;
      }>(client, "describe_window");
      expect(described.title).toBe("Example");
      expect(described.containerItems[0]?.item).toMatchObject({
        displayName: "Example Diamond",
      });
      const found = await callTool<{ matches: Array<{ slot: number; item: { name: string } }> }>(
        client,
        "find_in_window",
        { lore: "Example lore" },
      );
      expect(found.matches[0]).toMatchObject({ slot: 0, item: { name: "diamond" } });
      const inventory = await callTool<{
        slots: Array<{ name: string; inventorySlot: number; windowSlot: number } | null>;
      }>(client, "get_inventory", { item: "ender_eye" });
      expect(inventory.slots[41]).toMatchObject({
        name: "ender_eye",
        inventorySlot: 41,
        windowSlot: 59,
      });

      const clickedPackets: Array<Record<string, unknown>> = [];
      server.on("window_click", (packet) => {
        clickedPackets.push(packet);
        server.write("window_items", {
          windowId: 2,
          stateId: 8,
          items: chestItems.map((item, index) => (index === 0 ? Item.toNotch(null) : item)),
          carriedItem: diamond,
        });
      });
      const clickWait = await callTool<{
        outcome: string;
        accepted: boolean;
        click: { windowId: number; stateId: number; slot: number; cursorItem: unknown };
        after: {
          stateId: number;
          cursorItem: { name: string } | null;
          slots: Array<{ name: string } | null>;
        };
        stateIdAdvanced: boolean;
      }>(client, "click_slot_and_wait", { slot: 0, timeout_ms: 2000, settle_ms: 40 });
      expect(clickedPackets[0]).toMatchObject({ windowId: 2, stateId: 7, slot: 0 });
      expect(clickWait).toMatchObject({
        outcome: "same_window_update",
        accepted: true,
        click: { windowId: 2, stateId: 7, slot: 0 },
        stateIdAdvanced: true,
      });
      expect(clickWait.after.stateId).toBe(8);
      expect(clickWait.after.slots[0]).toBeNull();
      expect(clickWait.after.cursorItem?.name).toBe("diamond");

      // Override stateId/changedSlots/cursor for protocol-vs-plugin isolation.
      const override = await callTool<{
        click: { stateId: number; changedSlots: unknown[]; cursorItem: unknown };
        outcome: string;
      }>(client, "click_slot", {
        slot: 0,
        state_id: 99,
        changed_slots: [{ location: 0, item: Item.toNotch(null) }],
        cursor_item: null,
      });
      expect(override.click).toMatchObject({
        stateId: 99,
        changedSlots: [{ location: 0, item: { present: false } }],
        cursorItem: { present: false },
      });
      await waitUntil(() => clickedPackets.length >= 2, 2000, "override click packet");
      expect(clickedPackets[1]).toMatchObject({
        windowId: 2,
        stateId: 99,
        slot: 0,
        changedSlots: [{ location: 0 }],
        cursorItem: { present: false },
      });
    } finally {
      await client.close();
      await service.dispose();
    }
  }, 40_000);
});
