import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import {
  measureRunsWidth,
  parseLegacyRuns,
  runsToMotd,
  runsToPlainText,
  wrapStyledRuns,
} from "@shared/minecraft";
import { BotSession } from "@/main/bots/BotSession";
import { collectNearbyEntities, serializeWindow } from "@/main/bots/botState";
import { HudPainter } from "@/main/bots/hud/HudPainter";
import { renderBotHud } from "@/main/bots/hud/HudRenderer";
import { ItemIconResolver } from "@/main/bots/hud/itemIcons";
import type { BotHudState, HudRenderOptions } from "@/main/bots/types";
import { createFakeMineflayerBot, emitSampleHudEvents } from "../support/botFixtures";

const FIXED_TIME = 1_800_000_000_000;

function makeFrame(width = 640, height = 360) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < data.length; index += 4) {
    data[index] = 96;
    data[index + 1] = 128;
    data[index + 2] = 176;
    data[index + 3] = 255;
  }
  return { width, height, data, zbuffer: new Float32Array(width * height) };
}

function makeHud(): BotHudState {
  const fixture = createFakeMineflayerBot();
  const session = new BotSession({
    label: "Test bot",
    host: "127.0.0.1",
    port: 25565,
    username: "ProbeBot",
    auth: "offline",
    requestedVersion: "1.21.4",
    viewDistance: 4,
    bot: fixture.bot,
    now: () => FIXED_TIME,
  });
  fixture.bot.emit("login");
  fixture.bot.emit("spawn");
  emitSampleHudEvents(fixture.bot);
  const hud = session.getHudState();
  session.dispose();
  return hud;
}

function diffPixels(
  before: Uint8ClampedArray,
  after: Uint8ClampedArray,
  width: number,
  region: { x: number; y: number; width: number; height: number },
): number {
  let changed = 0;
  for (let y = region.y; y < region.y + region.height; y += 1) {
    for (let x = region.x; x < region.x + region.width; x += 1) {
      const index = (y * width + x) * 4;
      if (
        before[index] !== after[index] ||
        before[index + 1] !== after[index + 1] ||
        before[index + 2] !== after[index + 2] ||
        before[index + 3] !== after[index + 3]
      ) {
        changed += 1;
      }
    }
  }
  return changed;
}

const HUD_OFF: HudRenderOptions = {
  showChat: false,
  showScoreboard: false,
  showBossBars: false,
  showActionBar: false,
  showHotbar: false,
  showMenu: false,
  showTabList: false,
  showTitle: false,
  showCrosshair: false,
  showEffects: false,
  showDebug: false,
};

describe("packet-derived HUD rendering", () => {
  test("renders every active HUD surface into its expected screen region", () => {
    const hud = makeHud();
    expect(hud.menu?.slots).toHaveLength(63);
    expect(hud.scoreboard.sidebar?.items).toHaveLength(4);
    expect(hud.bossBars).toHaveLength(1);
    expect(hud.chat).toHaveLength(3);
    expect(hud.actionBar?.text).toBe("Mana 80/100");
    expect(hud.title).toMatchObject({ title: "Welcome!", subtitle: "Season 2" });
    expect(hud.tabList.players.map((player) => player.name)).toEqual(["Alice", "Bob", "ProbeBot"]);
    expect(hud.hotbar[0]?.name).toBe("diamond_sword");
    expect(hud.hotbar[2]?.count).toBe(32);
    expect(hud.heldItem?.name).toBe("oak_planks");
    expect(hud.armor).toBe(19);

    const icons = new ItemIconResolver();
    const blank = makeFrame();
    const rendered = makeFrame();
    const result = renderBotHud(rendered, hud, { showMenu: false, showCrosshair: false }, icons);
    expect(result.scale).toBe(1);
    expect(result.surfaces).toEqual(
      expect.arrayContaining([
        "title",
        "bossBars",
        "scoreboard",
        "effects",
        "hotbar",
        "statusBars",
        "actionBar",
        "chat",
      ]),
    );
    expect(result.surfaces).not.toContain("menu");
    expect(result.surfaces).not.toContain("crosshair");

    // Scoreboard sits on the right, boss bar at top center, title below it,
    // chat at lower-left, hotbar/status bars at bottom center.
    expect(
      diffPixels(blank.data, rendered.data, 640, { x: 500, y: 140, width: 140, height: 140 }),
    ).toBeGreaterThan(500);
    expect(
      diffPixels(blank.data, rendered.data, 640, { x: 220, y: 4, width: 200, height: 24 }),
    ).toBeGreaterThan(100);
    expect(
      diffPixels(blank.data, rendered.data, 640, { x: 240, y: 40, width: 160, height: 45 }),
    ).toBeGreaterThan(100);
    expect(
      diffPixels(blank.data, rendered.data, 640, { x: 0, y: 240, width: 300, height: 82 }),
    ).toBeGreaterThan(500);
    expect(
      diffPixels(blank.data, rendered.data, 640, { x: 200, y: 268, width: 240, height: 30 }),
    ).toBeGreaterThan(60);
    expect(
      diffPixels(blank.data, rendered.data, 640, { x: 225, y: 300, width: 190, height: 59 }),
    ).toBeGreaterThan(1000);
    expect(
      diffPixels(blank.data, rendered.data, 640, { x: 500, y: 0, width: 140, height: 32 }),
    ).toBeGreaterThan(100);

    const allOff = makeFrame();
    const offResult = renderBotHud(allOff, hud, HUD_OFF, icons);
    expect(offResult.surfaces).toEqual([]);
    expect(Buffer.compare(Buffer.from(allOff.data), Buffer.from(blank.data))).toBe(0);
  });

  test("draws crosshair, tab list, debug panel, and full menus independently", () => {
    const hud = makeHud();
    const icons = new ItemIconResolver();
    const blank = makeFrame();

    const crosshair = makeFrame();
    const crosshairResult = renderBotHud(
      crosshair,
      hud,
      { ...HUD_OFF, showMenu: false, showCrosshair: true },
      icons,
    );
    expect(crosshairResult.surfaces).toEqual(["crosshair"]);
    expect(
      diffPixels(blank.data, crosshair.data, 640, { x: 310, y: 170, width: 20, height: 20 }),
    ).toBeGreaterThan(10);

    const tabList = makeFrame();
    const tabResult = renderBotHud(tabList, hud, { ...HUD_OFF, showTabList: true }, icons);
    expect(tabResult.surfaces).toEqual(["tabList"]);
    expect(
      diffPixels(blank.data, tabList.data, 640, { x: 140, y: 50, width: 360, height: 120 }),
    ).toBeGreaterThan(1000);

    const debug = makeFrame();
    const debugResult = renderBotHud(
      debug,
      hud,
      { ...HUD_OFF, showDebug: true, debugLines: ["Cheese bot bot-1", "XYZ 8.5 / 64.0 / 10.5"] },
      icons,
    );
    expect(debugResult.surfaces).toEqual(["debug"]);
    expect(
      diffPixels(blank.data, debug.data, 640, { x: 0, y: 0, width: 180, height: 36 }),
    ).toBeGreaterThan(100);

    const menuFrame = makeFrame();
    const menuResult = renderBotHud(menuFrame, hud, { ...HUD_OFF, showMenu: true }, icons);
    expect(menuResult.surfaces).toEqual(["menu"]);
    expect(
      diffPixels(blank.data, menuFrame.data, 640, { x: 225, y: 40, width: 190, height: 280 }),
    ).toBeGreaterThan(10_000);
    // The whole screen is dimmed behind the open menu.
    expect(
      diffPixels(blank.data, menuFrame.data, 640, { x: 0, y: 0, width: 40, height: 40 }),
    ).toBeGreaterThan(100);
  });

  test("scales the HUD at higher resolutions and honors individual surface toggles", () => {
    const hud = makeHud();
    const icons = new ItemIconResolver();
    const large = makeFrame(1280, 720);
    const result = renderBotHud(
      large,
      hud,
      {
        showMenu: false,
        showTitle: false,
        showBossBars: false,
        showEffects: false,
        showActionBar: false,
        showCrosshair: false,
        showHotbar: true,
        showChat: true,
        showScoreboard: true,
      },
      icons,
    );
    expect(result.scale).toBe(2);
    expect(result.surfaces).toEqual(["scoreboard", "chat", "hotbar", "statusBars"]);

    const enabled = makeFrame();
    renderBotHud(enabled, hud, { showTabList: true, showEffects: true }, icons);
    const withoutChat = makeFrame();
    const resultWithoutChat = renderBotHud(
      withoutChat,
      hud,
      { showTabList: true, showEffects: true, showChat: false },
      icons,
    );
    expect(resultWithoutChat.surfaces).not.toContain("chat");
    expect(resultWithoutChat.surfaces).toContain("tabList");
    expect(
      diffPixels(enabled.data, withoutChat.data, 640, { x: 0, y: 240, width: 300, height: 82 }),
    ).toBeGreaterThan(500);
  });

  test("parses MOTD formatting and wraps text without losing colors", () => {
    const runs = parseLegacyRuns("\u00a7aGreen \u00a7lBold\u00a7r Plain");
    expect(runsToPlainText(runs)).toBe("Green Bold Plain");
    expect(runs[0]?.style.color).toBe("#55FF55");
    expect(runs.find((run) => run.text.includes("Bold"))?.style.bold).toBe(true);
    expect(runs.find((run) => run.text.includes("Plain"))?.style).toEqual({
      color: "#FFFFFF",
      bold: false,
      italic: false,
      underline: false,
      strike: false,
      obfuscated: false,
    });

    const wrapped = wrapStyledRuns(parseLegacyRuns("\u00a7aAAA BBB"), 18);
    expect(wrapped.map((line) => runsToPlainText(line).trim())).toEqual(["AAA", "BBB"]);
    expect(wrapped.every((line) => measureRunsWidth(line) <= 18)).toBe(true);
    for (const line of wrapped) {
      expect(parseLegacyRuns(runsToMotd(line))[0]?.style.color).toBe("#55FF55");
    }
    expect(
      new HudPainter(makeFrame(640, 360), {
        scale: 1,
        icons: new ItemIconResolver(),
      }).width,
    ).toBe(640);
    expect(new ItemIconResolver().resolve("diamond_sword")).not.toBeNull();
  });

  test("parses hex MOTD colors and hides unknown scoreboard formatting codes", () => {
    const runs = parseLegacyRuns("\u00a7#ff55ffEU \u00a7lPractice\u00a7v\u00a7?");
    expect(runsToPlainText(runs)).toBe("EU Practice");
    expect(runs[0]?.style.color).toBe("#FF55FF");
    expect(runs.find((run) => run.text.includes("Practice"))?.style).toMatchObject({
      color: "#FF55FF",
      bold: true,
    });
  });

  test("serializes nearby entities and windows for HUD and state tools", () => {
    const fixture = createFakeMineflayerBot({ withExtraEntities: true });
    const nearby = collectNearbyEntities(fixture.bot);
    expect(nearby.map((entity) => entity.name)).toEqual(["player", "zombie"]);
    expect(nearby[0]?.distance).toBeLessThan(nearby[1]!.distance);
    const menu = serializeWindow(fixture.bot.currentWindow);
    expect(menu).toMatchObject({
      id: 1,
      type: "minecraft:generic_9x3",
      title: "Supply Chest",
      containerSlots: 27,
      inventoryStart: 27,
      hotbarStart: 54,
    });
    expect(menu?.slots[0]).toMatchObject({ name: "diamond", count: 3 });
  });

  test("answers login cookie requests and replays stored cookies", () => {
    const fixture = createFakeMineflayerBot();
    const writes: Array<{ name: string; data: Record<string, unknown> }> = [];
    const client = Object.assign(new EventEmitter(), {
      write: (name: string, data: Record<string, unknown>) => writes.push({ name, data }),
    });
    (fixture.bot as unknown as { _client: typeof client })._client = client;
    const session = new BotSession({
      label: "Cookie bot",
      host: "127.0.0.1",
      port: 25565,
      username: "ProbeBot",
      auth: "offline",
      requestedVersion: "1.21.4",
      viewDistance: 4,
      bot: fixture.bot,
      now: () => FIXED_TIME,
    });

    client.emit("cookie_request", { cookie: "xelib:transfer_cookie" });
    expect(writes).toEqual([
      {
        name: "cookie_response",
        data: { key: "xelib:transfer_cookie", value: null },
      },
    ]);

    const stored = Buffer.from("transfer-value");
    client.emit("store_cookie", { key: "xelib:transfer_cookie", value: stored });
    client.emit("cookie_request", { cookie: "xelib:transfer_cookie" });
    expect(writes[1]).toEqual({
      name: "cookie_response",
      data: { key: "xelib:transfer_cookie", value: stored },
    });

    session.dispose();
    client.emit("cookie_request", { cookie: "xelib:transfer_cookie" });
    expect(writes).toHaveLength(2);
  });
});
