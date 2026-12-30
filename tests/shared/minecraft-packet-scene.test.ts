import { describe, expect, test } from "bun:test";
import {
  buildPacketRenderScene,
  hasDedicatedPacketRenderer,
  type PacketRenderInput,
  runsToPlainText,
} from "@shared/minecraft";

function nbtString(value: string) {
  return { type: "string", value };
}

function nbtCompound(value: Record<string, unknown>) {
  return { type: "compound", value };
}

function textNbt(text: string, color = "white") {
  return nbtCompound({
    text: nbtString(text),
    color: nbtString(color),
  });
}

function scene(input: Partial<PacketRenderInput> & Pick<PacketRenderInput, "name" | "data">) {
  return buildPacketRenderScene({
    version: "1.21.4",
    state: "play",
    direction: "incoming",
    ...input,
  });
}

describe("packet render scene builder", () => {
  test("renders legacy 1.8 chat, action bar, titles, and teams", () => {
    const chat = scene({
      version: "1.8.9",
      name: "chat",
      data: {
        message: '{"text":"Hello ","color":"green","extra":[{"text":"world","bold":true}]}',
        position: 0,
      },
    });
    expect(chat.kind).toBe("chat");
    if (chat.kind === "chat") {
      expect(runsToPlainText(chat.lines)).toBe("Hello world");
      expect(chat.lines[0]?.style.color).toBe("#55FF55");
    }

    const system = scene({
      version: "1.8.9",
      name: "chat",
      data: { message: '{"text":"Server restart"}', position: 1 },
    });
    expect(system).toMatchObject({ kind: "chat", channel: "system" });

    const actionBar = scene({
      version: "1.8.9",
      name: "chat",
      data: { message: '{"text":"Mana 80/100","color":"aqua"}', position: 2 },
    });
    expect(actionBar.kind).toBe("action_bar");
    if (actionBar.kind === "action_bar") {
      expect(runsToPlainText(actionBar.text)).toBe("Mana 80/100");
      expect(actionBar.text[0]?.style.color).toBe("#55FFFF");
    }

    const title = scene({
      version: "1.8.9",
      name: "title",
      data: { action: 0, text: '{"text":"Welcome","color":"gold"}' },
    });
    expect(title).toMatchObject({ kind: "title", cleared: false });
    if (title.kind === "title") expect(runsToPlainText(title.title)).toBe("Welcome");

    const legacyActionBar = scene({
      version: "1.11.2",
      name: "title",
      data: { action: 2, text: '{"text":"Action text"}' },
    });
    expect(legacyActionBar.kind).toBe("action_bar");

    const times = scene({
      version: "1.8.9",
      name: "title",
      data: { action: 2, fadeIn: 5, stay: 40, fadeOut: 10 },
    });
    expect(times).toMatchObject({
      kind: "title",
      times: { fadeIn: 5, stay: 40, fadeOut: 10 },
    });

    const cleared = scene({
      version: "1.8.9",
      name: "title",
      data: { action: 4 },
    });
    expect(cleared).toMatchObject({ kind: "title", cleared: true });

    const team = scene({
      version: "1.8.9",
      name: "teams",
      data: {
        team: "red",
        mode: 0,
        name: '{"text":"Red Team"}',
        prefix: '{"text":"[R] ","color":"red"}',
        suffix: '{"text":" [R]","color":"red"}',
        formatting: 12,
        players: ["Alice", "Bob"],
      },
    });
    expect(team).toMatchObject({
      kind: "team",
      teamName: "red",
      teamColor: "#FF5555",
      mode: "add",
      players: ["Alice", "Bob"],
    });
    if (team.kind === "team") {
      expect(runsToPlainText(team.sample)).toBe("[R] Alice [R]");
    }
  });

  test("renders 1.19.2 and 1.20.4+ system/player chat, action bar, and titles", () => {
    const system = scene({
      version: "1.20.4",
      name: "system_chat",
      data: { content: textNbt("Server restarting", "red"), isActionBar: false },
    });
    expect(system).toMatchObject({ kind: "chat", channel: "system" });
    if (system.kind === "chat") {
      expect(runsToPlainText(system.lines)).toBe("Server restarting");
      expect(system.lines[0]?.style.color).toBe("#FF5555");
    }

    const actionBar = scene({
      version: "1.20.4",
      name: "system_chat",
      data: { content: textNbt("Mana 50/100", "aqua"), isActionBar: true },
    });
    expect(actionBar.kind).toBe("action_bar");
    if (actionBar.kind === "action_bar") expect(actionBar.text[0]?.style.color).toBe("#55FFFF");

    const standaloneActionBar = scene({
      version: "1.20.4",
      name: "action_bar",
      data: { text: textNbt("Cooldown 3s", "yellow") },
    });
    expect(standaloneActionBar.kind).toBe("action_bar");

    const playerChat = scene({
      version: "1.20.4",
      name: "player_chat",
      data: {
        plainMessage: "hi there",
        unsignedChatContent: textNbt("hi there", "gold"),
        networkName: textNbt("Alice", "aqua"),
        type: 0,
      },
    });
    expect(playerChat).toMatchObject({ kind: "chat", channel: "player", label: "Player chat" });
    if (playerChat.kind === "chat") {
      expect(runsToPlainText(playerChat.lines)).toBe("<Alice> hi there");
      expect(playerChat.lines.find((run) => run.text === "hi there")?.style.color).toBe("#FFAA00");
    }

    const legacyFormatted = scene({
      version: "1.19.2",
      name: "player_chat",
      data: {
        plainMessage: "hello",
        formattedMessage: '{"text":"<Steve> Hello","color":"green"}',
        networkName: '{"text":"Steve"}',
        type: 0,
      },
    });
    expect(legacyFormatted.kind).toBe("chat");
    if (legacyFormatted.kind === "chat") {
      expect(runsToPlainText(legacyFormatted.lines)).toBe("<Steve> Hello");
      expect(legacyFormatted.lines[0]?.style.color).toBe("#55FF55");
    }

    const inlineChatType = scene({
      version: "1.21.4",
      name: "player_chat",
      data: {
        plainMessage: "psst",
        networkName: textNbt("Alice"),
        type: {
          data: {
            chat: {
              translationKey: "commands.message.display.incoming",
              parameters: [1, 0],
              style: { color: "gray", italic: true },
            },
          },
        },
      },
    });
    expect(inlineChatType).toMatchObject({ kind: "chat", label: "Whisper" });
    if (inlineChatType.kind === "chat") {
      expect(runsToPlainText(inlineChatType.lines)).toBe("Alice whispers to you: psst");
      expect(inlineChatType.lines[0]?.style).toMatchObject({ color: "#AAAAAA", italic: true });
    }

    const profileless = scene({
      version: "1.20.4",
      name: "profileless_chat",
      data: {
        message: textNbt("hello"),
        name: textNbt("Bob"),
        type: 0,
      },
    });
    expect(profileless).toMatchObject({ kind: "chat", channel: "player" });
    if (profileless.kind === "chat") expect(runsToPlainText(profileless.lines)).toBe("<Bob> hello");

    const title = scene({
      version: "1.21.4",
      name: "set_title_text",
      data: { text: textNbt("Boss incoming", "red") },
    });
    expect(title).toMatchObject({ kind: "title", cleared: false });
    if (title.kind === "title") {
      expect(runsToPlainText(title.title)).toBe("Boss incoming");
      expect(title.title[0]?.style.color).toBe("#FF5555");
    }

    const subtitle = scene({
      version: "1.21.4",
      name: "set_title_subtitle",
      data: { text: textNbt("Prepare yourself", "gray") },
    });
    expect(subtitle).toMatchObject({ kind: "title" });
    if (subtitle.kind === "title")
      expect(runsToPlainText(subtitle.subtitle)).toBe("Prepare yourself");

    const timing = scene({
      version: "1.21.4",
      name: "set_title_time",
      data: { fadeIn: 10, stay: 60, fadeOut: 20 },
    });
    expect(timing).toMatchObject({
      kind: "title",
      times: { fadeIn: 10, stay: 60, fadeOut: 20 },
    });

    const cleared = scene({
      version: "1.21.4",
      name: "clear_titles",
      data: { reset: true },
    });
    expect(cleared).toMatchObject({ kind: "title", cleared: true });
  });

  test("renders boss bars, scoreboards, tab list, menus, disconnects, and resource packs", () => {
    const boss = scene({
      name: "boss_bar",
      data: {
        action: 0,
        title: textNbt("Ender Dragon", "red"),
        health: 0.62,
        color: 0,
        dividers: 2,
        flags: 1,
      },
    });
    expect(boss).toMatchObject({
      kind: "boss_bar",
      health: 0.62,
      color: "pink",
      dividers: 2,
      flags: 1,
      removed: false,
    });
    if (boss.kind === "boss_bar") expect(runsToPlainText(boss.title)).toBe("Ender Dragon");

    const removedBoss = scene({
      name: "boss_bar",
      data: { action: "remove" },
    });
    expect(removedBoss).toMatchObject({ kind: "boss_bar", removed: true });

    const objective = scene({
      name: "scoreboard_objective",
      data: { name: "sidebar", action: 0, displayText: textNbt("CHEESE SMP", "gold") },
    });
    expect(objective).toMatchObject({ kind: "scoreboard", objectiveName: "sidebar" });
    if (objective.kind === "scoreboard") {
      expect(runsToPlainText(objective.title)).toBe("CHEESE SMP");
    }

    const score = scene({
      name: "scoreboard_score",
      data: {
        itemName: "kills",
        action: 0,
        scoreName: "sidebar",
        value: 12,
        display_name: textNbt("Kills", "green"),
      },
    });
    expect(score.kind).toBe("scoreboard");
    if (score.kind === "scoreboard") {
      expect(score.lines).toHaveLength(1);
      expect(runsToPlainText(score.lines[0]!.display)).toBe("Kills");
      expect(score.lines[0]?.value).toBe("12");
    }

    const reset = scene({
      name: "reset_score",
      data: { entity_name: "deaths", objective_name: "sidebar" },
    });
    expect(reset).toMatchObject({ kind: "scoreboard", removed: true });

    const header = scene({
      name: "playerlist_header",
      data: { header: textNbt("CHEESE SMP", "gold"), footer: textNbt("play.cheese.gg", "aqua") },
    });
    expect(header).toMatchObject({ kind: "tab_list", players: [] });
    if (header.kind === "tab_list") {
      expect(runsToPlainText(header.header)).toBe("CHEESE SMP");
      expect(runsToPlainText(header.footer)).toBe("play.cheese.gg");
    }

    const playerInfo = scene({
      name: "player_info",
      data: {
        action: 0x0d,
        data: [
          {
            uuid: "11111111-1111-1111-1111-111111111111",
            player: { name: "Alice" },
            latency: 32,
            gamemode: 1,
            displayName: textNbt("Alice", "aqua"),
          },
          {
            uuid: "22222222-2222-2222-2222-222222222222",
            player: { name: "Bob" },
            latency: 140,
            gamemode: 0,
            listed: false,
          },
        ],
      },
    });
    expect(playerInfo.kind).toBe("tab_list");
    if (playerInfo.kind === "tab_list") {
      expect(playerInfo.players).toHaveLength(1);
      expect(runsToPlainText(playerInfo.players[0]!.name)).toBe("Alice");
      expect(playerInfo.players[0]).toMatchObject({ ping: 32, gamemode: "creative" });
    }

    const legacyInfo = scene({
      version: "1.8.9",
      name: "player_info",
      data: {
        action: 0,
        data: [
          {
            uuid: "33333333-3333-3333-3333-333333333333",
            name: "Legacy",
            latency: 50,
            gamemode: 0,
          },
        ],
      },
    });
    expect(legacyInfo.kind).toBe("tab_list");
    if (legacyInfo.kind === "tab_list") {
      expect(runsToPlainText(legacyInfo.players[0]!.name)).toBe("Legacy");
    }

    const removedPlayers = scene({
      name: "player_remove",
      data: { players: [{ uuid: "11111111-1111-1111-1111-111111111111" }] },
    });
    expect(removedPlayers.kind).toBe("text");
    if (removedPlayers.kind === "text") {
      expect(removedPlayers.entries[0]?.runs[0]?.text).toBe("11111111-1111-1111-1111-111111111111");
    }

    const menu = scene({
      name: "open_window",
      data: {
        windowId: 4,
        inventoryType: "minecraft:generic_9x3",
        windowTitle: textNbt("Supply Chest", "dark_gray"),
      },
    });
    expect(menu).toMatchObject({
      kind: "menu",
      windowId: 4,
      containerType: "minecraft:generic_9x3",
      columns: 9,
      rows: 3,
      inventoryColumns: 9,
      inventoryRows: 3,
      hasHotbar: true,
    });
    if (menu.kind === "menu") expect(runsToPlainText(menu.title)).toBe("Supply Chest");

    const disconnect = scene({
      name: "kick_disconnect",
      data: { reason: textNbt("You were kicked", "red") },
    });
    expect(disconnect.kind).toBe("disconnect");
    if (disconnect.kind === "disconnect") {
      expect(runsToPlainText(disconnect.reason)).toBe("You were kicked");
    }

    const pack = scene({
      name: "resource_pack_send",
      version: "1.20.4",
      data: {
        url: "https://example.invalid/pack.zip",
        hash: "abc123",
        forced: true,
        promptMessage: textNbt("Install the resource pack?", "gold"),
      },
    });
    expect(pack.kind).toBe("text");
    if (pack.kind === "text") {
      expect(pack.entries.map((entry) => entry.label)).toEqual([
        "Prompt",
        "URL",
        "SHA-1",
        "Required",
      ]);
      expect(runsToPlainText(pack.entries[0]!.runs)).toBe("Install the resource pack?");
    }

    const addPack = scene({
      name: "add_resource_pack",
      version: "1.20.4",
      data: {
        uuid: "11111111-1111-1111-1111-111111111111",
        url: "https://example.invalid/pack.zip",
        hash: "abc123",
        forced: false,
      },
    });
    expect(addPack.kind).toBe("text");
    if (addPack.kind === "text") expect(addPack.entries.at(-1)?.runs[0]?.text).toBe("No");
  });

  test("renders server data, server links, tab complete, death messages, and teams", () => {
    const serverData = scene({
      name: "server_data",
      data: { motd: textNbt("A Cheese SMP", "gold"), iconBytes: null },
    });
    expect(serverData.kind).toBe("server_list");
    if (serverData.kind === "server_list")
      expect(runsToPlainText(serverData.motd)).toBe("A Cheese SMP");

    const links = scene({
      version: "1.21.6",
      name: "server_links",
      data: {
        links: [
          { hasKnownType: true, knownType: "home_page", link: "https://cheese.example" },
          { hasKnownType: false, unknownType: textNbt("Discord"), link: "https://discord.example" },
        ],
      },
    });
    expect(links.kind).toBe("text");
    if (links.kind === "text") {
      expect(links.entries.map((entry) => entry.label)).toEqual(["Home Page", "Discord"]);
      expect(runsToPlainText(links.entries[0]!.runs)).toBe("https://cheese.example");
    }

    const tabComplete = scene({
      name: "tab_complete",
      data: {
        matches: [
          { match: "/home", tooltip: textNbt("Teleport home", "gray") },
          { match: "/help" },
        ],
      },
    });
    expect(tabComplete.kind).toBe("text");
    if (tabComplete.kind === "text") {
      expect(tabComplete.entries[0]).toMatchObject({ label: "/home" });
      expect(runsToPlainText(tabComplete.entries[0]!.runs)).toBe("Teleport home");
      expect(runsToPlainText(tabComplete.entries[1]!.runs)).toBe("/help");
    }

    const suggestions = scene({
      name: "chat_suggestions",
      data: { action: 0, entries: ["hello", "help"] },
    });
    expect(suggestions.kind).toBe("text");
    if (suggestions.kind === "text") {
      expect(suggestions.entries.map((entry) => runsToPlainText(entry.runs))).toEqual([
        "hello",
        "help",
      ]);
    }

    const death = scene({
      name: "death_combat_event",
      data: { playerId: 1, message: textNbt("Alice was slain by Zombie") },
    });
    expect(death).toMatchObject({ kind: "chat", label: "Death message", channel: "system" });

    const team = scene({
      version: "1.21.6",
      name: "teams",
      data: {
        team: "blue",
        mode: "add",
        name: textNbt("Blue Team"),
        prefix: textNbt("[B] ", "blue"),
        suffix: textNbt(" [B]", "blue"),
        formatting: "minecraft:blue",
        players: ["Alice"],
      },
    });
    expect(team).toMatchObject({ kind: "team", teamColor: "#5555FF", mode: "add" });
    if (team.kind === "team") expect(runsToPlainText(team.sample)).toBe("[B] Alice [B]");
  });

  test("renders 1.21.6+ dialogs and reports registry-only dialog references", () => {
    const dialogNbt = nbtCompound({
      type: nbtString("minecraft:notice"),
      title: textNbt("Welcome", "gold"),
      body: {
        type: "list",
        value: {
          type: "compound",
          value: [
            {
              type: nbtString("minecraft:plain_message"),
              contents: textNbt("Welcome to the server!", "gray"),
            },
          ],
        },
      },
      action: { label: nbtString("Let's go") },
    });

    const configurationDialog = scene({
      version: "1.21.6",
      state: "configuration",
      name: "show_dialog",
      data: { dialog: dialogNbt },
    });
    expect(configurationDialog.kind).toBe("dialog");
    if (configurationDialog.kind === "dialog") {
      expect(configurationDialog.dialog.title).toBe("Welcome");
      expect(configurationDialog.dialog.body[0]?.text).toBe("Welcome to the server!");
      expect(configurationDialog.dialog.buttons[0]?.label).toBe("Let's go");
    }

    const playDialog = scene({
      version: "1.21.6",
      state: "play",
      name: "show_dialog",
      data: { dialog: { data: dialogNbt } },
    });
    expect(playDialog.kind).toBe("dialog");

    const registryOnly = scene({
      version: "1.21.6",
      state: "play",
      name: "show_dialog",
      data: { dialog: { dialog: 2 } },
    });
    expect(registryOnly.kind).toBe("unsupported");
    if (registryOnly.kind === "unsupported")
      expect(registryOnly.message).toContain("registry dialog id");

    const clearDialog = scene({
      version: "1.21.6",
      name: "clear_dialog",
      data: {},
    });
    expect(clearDialog).toMatchObject({ kind: "text", label: "Dialog closed" });
  });

  test("renders GUI container, slot, cursor, inventory, close, trade, and book packets", () => {
    const numericMenu = scene({
      name: "open_window",
      data: {
        windowId: 4,
        inventoryType: 0,
        windowTitle: textNbt("Supply Chest", "dark_gray"),
      },
    });
    expect(numericMenu).toMatchObject({
      kind: "menu",
      windowId: 4,
      stateId: null,
      containerType: "minecraft:generic_9x3",
      columns: 9,
      rows: 3,
      inventoryColumns: 9,
      inventoryRows: 3,
      hasHotbar: true,
      containerSlots: 27,
      inventoryStart: 27,
      hotbarStart: 54,
      slots: [],
      cursor: null,
      focusSlot: null,
    });

    const untitledMenu = scene({ name: "open_window", data: { windowId: 7, inventoryType: 1 } });
    expect(untitledMenu).toMatchObject({ kind: "menu", windowId: 7, columns: 9, rows: 6 });
    if (untitledMenu.kind === "menu") expect(runsToPlainText(untitledMenu.title)).toBe("Window 7");

    const horse = scene({
      name: "open_horse_window",
      data: { windowId: 5, nbSlots: 15, entityId: 42 },
    });
    expect(horse).toMatchObject({
      kind: "menu",
      containerType: "minecraft:horse",
      windowId: 5,
      containerSlots: 15,
      inventoryStart: 15,
      hotbarStart: 42,
    });

    const emptySlot = { itemCount: 0, components: [], removeComponents: [] };
    const items: unknown[] = Array.from({ length: 63 }, () => emptySlot);
    items[0] = { present: true, itemCount: 5, itemId: 836, components: [] };
    items[10] = {
      present: true,
      itemCount: 1,
      itemId: 42,
      components: [{ type: "custom_name", data: textNbt("Lucky Pick", "gold") }],
    };
    const contents = scene({
      name: "window_items",
      data: {
        windowId: 4,
        stateId: 7,
        items,
        carriedItem: { present: true, itemCount: 32, itemId: 15, components: [] },
      },
    });
    expect(contents).toMatchObject({
      kind: "menu",
      windowId: 4,
      stateId: 7,
      columns: 9,
      rows: 3,
      inventoryColumns: 9,
      inventoryRows: 3,
      hasHotbar: true,
      containerSlots: 27,
      inventoryStart: 27,
      hotbarStart: 54,
      cursor: { slot: -1, itemId: "item:15", count: 32 },
    });
    if (contents.kind === "menu") {
      expect(contents.slots).toHaveLength(2);
      expect(contents.slots[0]).toMatchObject({ slot: 0, itemId: "item:836", count: 5 });
      expect(contents.slots[1]).toMatchObject({
        slot: 10,
        itemId: "item:42",
        itemName: "Lucky Pick",
      });
      expect(contents.note).toContain("63 slots");
    }

    const inventoryItems: unknown[] = Array.from({ length: 46 }, () => emptySlot);
    inventoryItems[9] = { present: true, itemCount: 2, itemId: 1, components: [] };
    const inventory = scene({
      name: "window_items",
      data: { windowId: 0, stateId: 3, items: inventoryItems, carriedItem: emptySlot },
    });
    expect(inventory).toMatchObject({
      kind: "menu",
      windowId: 0,
      containerSlots: 0,
      columns: 0,
      rows: 0,
      inventoryColumns: 9,
      inventoryRows: 3,
      inventoryStart: 9,
      hotbarStart: 36,
    });

    const slot = scene({
      name: "set_slot",
      data: {
        windowId: 4,
        stateId: 8,
        slot: 3,
        item: { present: true, itemCount: 12, itemId: 264, components: [] },
      },
    });
    expect(slot).toMatchObject({
      kind: "menu",
      windowId: 4,
      stateId: 8,
      columns: 1,
      rows: 1,
      containerSlots: 1,
      containerStart: 3,
      focusSlot: 3,
      slots: [{ slot: 3, itemId: "item:264", count: 12 }],
    });

    const cursor = scene({
      name: "set_cursor_item",
      data: { contents: { present: true, itemCount: 1, itemId: 7, components: [] } },
    });
    expect(cursor).toMatchObject({
      kind: "menu",
      label: "Cursor item",
      focusSlot: 0,
      slots: [{ slot: 0, itemId: "item:7", count: 1 }],
    });
    expect(scene({ name: "set_cursor_item", data: { contents: emptySlot } })).toMatchObject({
      kind: "menu",
      slots: [],
      note: "Cursor item cleared.",
    });

    const playerSlot = scene({
      name: "set_player_inventory",
      data: { slotId: 36, contents: { present: true, itemCount: 4, itemId: 9, components: [] } },
    });
    expect(playerSlot).toMatchObject({
      kind: "menu",
      label: "Player inventory slot",
      windowId: 0,
      containerStart: 36,
      focusSlot: 36,
    });

    expect(scene({ name: "close_window", data: { windowId: 4 } })).toMatchObject({
      kind: "text",
      label: "Window closed",
      note: "Window 4 closed on the client.",
    });

    const trades = scene({
      name: "trade_list",
      data: {
        windowId: 9,
        villagerLevel: 2,
        experience: 15,
        trades: [
          {
            inputItem1: { present: true, itemCount: 3, itemId: 5, components: [] },
            inputItem2: null,
            outputItem: { present: true, itemCount: 1, itemId: 10, components: [] },
            nbTradeUses: 1,
            maximumNbTradeUses: 12,
          },
        ],
      },
    });
    expect(trades).toMatchObject({ kind: "text", label: "Villager trades" });
    if (trades.kind === "text") {
      expect(trades.entries[0]?.label).toBe("Trade 1");
      expect(trades.entries[0]?.runs[0]?.text).toContain("-> Item 10");
    }

    expect(scene({ name: "open_book", data: { hand: 1 } })).toMatchObject({
      kind: "text",
      label: "Book opened",
    });

    for (const name of [
      "open_window",
      "open_horse_window",
      "window_items",
      "set_slot",
      "set_cursor_item",
      "set_player_inventory",
      "close_window",
      "trade_list",
      "open_book",
      "playerlist_header",
      "player_info",
      "player_remove",
      "boss_bar",
    ]) {
      expect(hasDedicatedPacketRenderer(name, "incoming")).toBe(true);
    }
    expect(hasDedicatedPacketRenderer("keep_alive", "incoming")).toBe(false);
    expect(hasDedicatedPacketRenderer("chat_message", "outgoing")).toBe(true);
  });

  test("renders modern tab-list bitflags and empty headers plus boss bar updates", () => {
    const playerInfo = scene({
      name: "player_info",
      data: {
        action: { _value: 13, add_player: true, update_game_mode: true, update_listed: true },
        data: [
          {
            uuid: "11111111-1111-1111-1111-111111111111",
            player: { name: "Alice", properties: [] },
            gamemode: 1,
            listed: 1,
            latency: 42,
            displayName: textNbt("Alice", "aqua"),
          },
          {
            uuid: "22222222-2222-2222-2222-222222222222",
            player: { name: "Hidden", properties: [] },
            listed: 0,
          },
        ],
      },
    });
    expect(playerInfo.kind).toBe("tab_list");
    if (playerInfo.kind === "tab_list") {
      expect(playerInfo.players).toEqual([
        {
          name: [{ text: "Alice", style: expect.objectContaining({ color: "#55FFFF" }) }],
          ping: 42,
          gamemode: "creative",
        },
      ]);
    }

    const latencyOnly = scene({
      name: "player_info",
      data: {
        action: { _value: 16 },
        data: [
          {
            uuid: "33333333-4444-5555-8666-777777777777",
            latency: 88,
          },
        ],
      },
    });
    expect(latencyOnly.kind).toBe("tab_list");
    if (latencyOnly.kind === "tab_list") {
      expect(latencyOnly.players[0]).toMatchObject({ ping: 88 });
      expect(runsToPlainText(latencyOnly.players[0]!.name)).toContain("Player 33333333");
    }

    const clearedHeader = scene({
      name: "playerlist_header",
      data: { header: textNbt(""), footer: textNbt("") },
    });
    expect(clearedHeader).toMatchObject({
      kind: "tab_list",
      label: "Tab list header cleared",
      header: [],
      footer: [],
    });

    const healthUpdate = scene({
      name: "boss_bar",
      data: { action: 2, health: 0.4 },
    });
    expect(healthUpdate).toMatchObject({ kind: "boss_bar", health: 0.4, removed: false });
    if (healthUpdate.kind === "boss_bar") expect(healthUpdate.note).toContain("health updated");

    const titleUpdate = scene({
      name: "boss_bar",
      data: { action: 3, title: textNbt("New Boss", "purple") },
    });
    expect(titleUpdate.kind).toBe("boss_bar");
    if (titleUpdate.kind === "boss_bar") {
      expect(runsToPlainText(titleUpdate.title)).toBe("New Boss");
      expect(titleUpdate.note).toContain("title updated");
    }

    const styleUpdate = scene({
      name: "boss_bar",
      data: { action: 4, color: "blue", dividers: 3 },
    });
    expect(styleUpdate).toMatchObject({
      kind: "boss_bar",
      color: "blue",
      dividers: 3,
      note: expect.stringContaining("style updated"),
    });
  });

  test("renders outgoing chat and commands and falls back for non-visual packets", () => {
    const chat = scene({
      direction: "outgoing",
      name: "chat_message",
      data: { message: "\u00a7ahello world" },
    });
    expect(chat).toMatchObject({ kind: "chat", channel: "outgoing" });
    if (chat.kind === "chat") {
      expect(runsToPlainText(chat.lines)).toBe("hello world");
      expect(chat.lines[0]?.style.color).toBe("#55FF55");
    }

    const command = scene({
      direction: "outgoing",
      name: "chat_command",
      data: { command: "home" },
    });
    expect(command.kind).toBe("chat");
    if (command.kind === "chat") expect(runsToPlainText(command.lines)).toBe("/home");

    const unsupported = scene({ name: "keep_alive", data: { keepAliveId: 123n } });
    expect(unsupported.kind).toBe("unsupported");
    if (unsupported.kind === "unsupported") {
      expect(unsupported.supported.length).toBeGreaterThan(5);
    }
  });
});
