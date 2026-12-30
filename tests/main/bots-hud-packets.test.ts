import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import {
  glyphWidth,
  parseDialogView,
  parseLegacyRuns,
  parseTextComponent,
  runsToMotd,
  runsToPlainText,
} from "@shared/minecraft";
import { BotSession } from "@/main/bots/BotSession";
import { collectHudState, type HudEventState } from "@/main/bots/botState";
import { getMinecraftFontAtlas } from "@/main/bots/hud/fontAtlas";
import { HudPainter } from "@/main/bots/hud/HudPainter";
import { renderBotHud } from "@/main/bots/hud/HudRenderer";
import { ItemIconResolver } from "@/main/bots/hud/itemIcons";
import { HudEventTracker } from "@/main/bots/hudEvents";
import type { BotHudState, HudRenderOptions } from "@/main/bots/types";
import { chatComponent, createFakeMineflayerBot } from "../support/botFixtures";

const FIXED_TIME = 1_800_000_000_000;

const HUD_OFF: HudRenderOptions = {
  showChat: false,
  showScoreboard: false,
  showBossBars: false,
  showActionBar: false,
  showHotbar: false,
  showMenu: false,
  showDialog: false,
  showTabList: false,
  showTitle: false,
  showCrosshair: false,
  showEffects: false,
  showDebug: false,
};

function nbtString(value: string) {
  return { type: "string", value };
}

function nbtCompound(value: Record<string, unknown>) {
  return { type: "compound", value };
}

function nbtText(text: string, color?: string) {
  return nbtCompound({
    text: nbtString(text),
    ...(color ? { color: nbtString(color) } : {}),
  });
}

function nbtList(entries: Record<string, unknown>[]) {
  return {
    type: "list",
    value: {
      type: "compound",
      value: entries.map((entry) => nbtCompound(entry)),
    },
  };
}

function sampleDialogNbt() {
  return nbtCompound({
    type: nbtString("minecraft:notice"),
    title: nbtText("Server Notice", "gold"),
    body: nbtList([
      {
        type: nbtString("minecraft:plain_message"),
        contents: nbtText("Welcome to the server!", "gray"),
      },
    ]),
    action: { label: nbtText("Got it") },
  });
}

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

function makeTracker() {
  const emitter = new EventEmitter();
  const tracker = new HudEventTracker({ now: () => FIXED_TIME });
  tracker.attach((event, handler) => emitter.on(event, handler));
  return { emitter, tracker };
}

function makeHud(events: Partial<HudEventState> = {}): BotHudState {
  const fixture = createFakeMineflayerBot({ withWorld: false });
  return collectHudState(
    fixture.bot,
    { chat: [], actionBar: null, title: null, dialog: null, ...events },
    FIXED_TIME,
  );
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

function countMatchingPixels(
  frame: ReturnType<typeof makeFrame>,
  region: { x: number; y: number; width: number; height: number },
  match: (red: number, green: number, blue: number) => boolean,
): number {
  let count = 0;
  for (let y = region.y; y < region.y + region.height; y += 1) {
    for (let x = region.x; x < region.x + region.width; x += 1) {
      const index = (y * frame.width + x) * 4;
      if (match(frame.data[index]!, frame.data[index + 1]!, frame.data[index + 2]!)) {
        count += 1;
      }
    }
  }
  return count;
}

describe("raw packet HUD observation", () => {
  test("captures rich titles, subtitles, timings, and clears before derived events", () => {
    const { emitter, tracker } = makeTracker();

    tracker.observePacket("set_title_text", "play", { text: nbtText("Gold Title", "gold") });
    emitter.emit("title", chatComponent("Plain title"), "title");
    expect(tracker.snapshot().title?.title).toContain("Gold Title");
    expect(tracker.snapshot().title?.title).toContain("\u00a76");
    expect(tracker.snapshot().title?.title).not.toBe("Plain title");

    tracker.observePacket("set_title_subtitle", "play", {
      text: nbtText("Season Two", "green"),
    });
    emitter.emit("title", chatComponent("Plain subtitle"), "subtitle");
    expect(tracker.snapshot().title?.subtitle).toContain("Season Two");
    expect(tracker.snapshot().title?.subtitle).toContain("\u00a7a");

    tracker.observePacket("set_title_time", "play", { fadeIn: 5, stay: 30, fadeOut: 10 });
    emitter.emit("title_times", 99, 99, 99);
    expect(tracker.snapshot().title).toMatchObject({
      fadeInTicks: 5,
      stayTicks: 30,
      fadeOutTicks: 10,
    });

    tracker.observePacket("clear_titles", "play", { reset: true });
    emitter.emit("title_clear");
    expect(tracker.snapshot().title).toBeNull();
  });

  test("captures action bars from standalone, system chat, and legacy title packets", () => {
    const { emitter, tracker } = makeTracker();

    tracker.observePacket("action_bar", "play", { text: nbtText("Mana 80/100", "aqua") });
    emitter.emit("actionBar", chatComponent("stripped by mineflayer"));
    expect(tracker.snapshot().actionBar?.text).toBe("Mana 80/100");
    expect(tracker.snapshot().actionBar?.motd).toContain("\u00a7b");

    tracker.observePacket("system_chat", "play", {
      content: nbtText("Cooldown 3s", "yellow"),
      isActionBar: true,
    });
    emitter.emit("actionBar", chatComponent("ignored"));
    expect(tracker.snapshot().actionBar?.text).toBe("Cooldown 3s");
    expect(tracker.snapshot().actionBar?.motd).toContain("\u00a7e");

    tracker.observePacket("system_chat", "play", {
      content: nbtText("Regular system chat"),
      isActionBar: false,
    });
    expect(tracker.snapshot().actionBar?.text).toBe("Cooldown 3s");

    tracker.observePacket("title", "play", {
      action: 2,
      text: '{"text":"Legacy action bar","color":"red"}',
    });
    emitter.emit("actionBar", chatComponent("ignored"));
    emitter.emit("title_times", 99, 99, 99);
    expect(tracker.snapshot().actionBar?.text).toBe("Legacy action bar");
    expect(tracker.snapshot().actionBar?.motd).toContain("\u00a7c");
    expect(tracker.snapshot().title).toBeNull();

    // 1.8–1.10 action 2 carries timing, not action bar text.
    tracker.observePacket("title", "play", { action: 2, fadeIn: 5, stay: 30, fadeOut: 10 });
    emitter.emit("title_times", 99, 99, 99);
    expect(tracker.snapshot().title).toMatchObject({
      fadeInTicks: 5,
      stayTicks: 30,
      fadeOutTicks: 10,
    });

    tracker.observePacket("title", "play", {
      action: 0,
      text: '{"text":"Legacy title","color":"gold"}',
    });
    emitter.emit("title", chatComponent("plain"), "title");
    expect(tracker.snapshot().title?.title).toContain("Legacy title");
    expect(tracker.snapshot().title?.title).toContain("\u00a76");

    tracker.observePacket("title", "play", { action: 4 });
    emitter.emit("title_clear");
    expect(tracker.snapshot().title).toBeNull();
  });

  test("tracks 1.21.6+ dialog packets and clears them on close or respawn", () => {
    const { tracker } = makeTracker();
    const dialogNbt = sampleDialogNbt();

    tracker.observePacket("show_dialog", "play", { dialog: { data: dialogNbt } });
    expect(tracker.snapshot().dialog).toMatchObject({
      type: "minecraft:notice",
      title: "Server Notice",
    });
    expect(tracker.snapshot().dialog?.body[0]?.text).toBe("Welcome to the server!");

    // Registry-only references cannot be resolved locally and clear the overlay.
    tracker.observePacket("show_dialog", "play", { dialog: { dialog: 4 } });
    expect(tracker.snapshot().dialog).toBeNull();

    tracker.observePacket("show_dialog", "configuration", { dialog: dialogNbt });
    expect(tracker.snapshot().dialog?.title).toBe("Server Notice");

    tracker.observePacket("clear_dialog", "play", {});
    expect(tracker.snapshot().dialog).toBeNull();

    for (const name of ["respawn", "login", "start_configuration"]) {
      tracker.observePacket("show_dialog", "play", { dialog: { data: dialogNbt } });
      expect(tracker.snapshot().dialog?.title).toBe("Server Notice");
      tracker.observePacket(name, "play", {});
      expect(tracker.snapshot().dialog).toBeNull();
    }
  });

  test("BotSession observes raw client packets and enriches tab-list names", () => {
    const fixture = createFakeMineflayerBot({ withWorld: false });
    const session = new BotSession({
      label: "Packet bot",
      host: "127.0.0.1",
      port: 25565,
      username: "ProbeBot",
      auth: "offline",
      requestedVersion: "1.21.4",
      viewDistance: 4,
      bot: fixture.bot,
      now: () => FIXED_TIME,
    });
    const client = (fixture.bot as unknown as { _client: EventEmitter })._client;

    client.emit(
      "packet",
      { text: nbtText("Packet Title", "gold") },
      { name: "set_title_text", state: "play" },
    );
    fixture.bot.emit("title", chatComponent("Plain title"), "title");
    let hud = session.getHudState();
    expect(hud.title?.title).toContain("Packet Title");
    expect(hud.title?.title).toContain("\u00a76");

    client.emit(
      "packet",
      { dialog: { data: sampleDialogNbt() } },
      { name: "show_dialog", state: "play" },
    );
    hud = session.getHudState();
    expect(hud.dialog?.title).toBe("Server Notice");

    client.emit("packet", {}, { name: "clear_dialog", state: "play" });
    expect(session.getHudState().dialog).toBeNull();

    fixture.bot.players.Alice.displayName = chatComponent("Alice", "\u00a7b\u00a7lAlice");
    const alice = session.getHudState().tabList.players.find((player) => player.name === "Alice");
    expect(alice?.displayNameMotd).toBe("\u00a7b\u00a7lAlice");

    session.dispose();
  });
});

describe("styled HUD and dialog rendering", () => {
  test("loads the vanilla ascii font atlas", () => {
    const atlas = getMinecraftFontAtlas();
    expect(atlas).not.toBeNull();
    expect(atlas?.size).toBeGreaterThan(200);
    expect(atlas?.glyph("A")?.advance).toBeGreaterThan(0);
  });

  test("renders rich title and chat colors through the styled font path", () => {
    const hud = makeHud({
      title: {
        title: "\u00a76\u00a7lGold Title",
        subtitle: "\u00a7bSeason Two",
        updatedAt: FIXED_TIME,
        fadeInTicks: 10,
        stayTicks: 100,
        fadeOutTicks: 20,
      },
      chat: [
        {
          id: 1,
          timestamp: FIXED_TIME,
          channel: "chat",
          sender: "Alice",
          text: "Red Alert",
          motd: "\u00a7cRed Alert",
          verified: true,
        },
      ],
    });
    const frame = makeFrame();
    const result = renderBotHud(
      frame,
      hud,
      { ...HUD_OFF, showTitle: true, showChat: true },
      new ItemIconResolver(),
    );
    expect(result.surfaces).toEqual(["title", "chat"]);

    const gold = countMatchingPixels(
      frame,
      { x: 80, y: 20, width: 480, height: 110 },
      (red, green, blue) => red > 220 && green > 130 && green < 200 && blue < 90,
    );
    expect(gold).toBeGreaterThan(40);

    const red = countMatchingPixels(
      frame,
      { x: 0, y: 250, width: 320, height: 110 },
      (r, g, b) => r > 220 && g < 120 && b < 120,
    );
    expect(red).toBeGreaterThan(30);
  });

  test("uses vanilla bitmap sheets and the Unicode fallback instead of substituting question marks", () => {
    const atlas = getMinecraftFontAtlas();
    expect(atlas).not.toBeNull();
    for (const char of ["é", "ą", "Ж", "★", "❤", "✔", "🔥", "中"]) {
      const glyph = atlas?.glyph(char);
      expect(glyph, char).not.toBeNull();
      expect(glyph?.advance, char).toBeGreaterThan(0);
      expect(
        glyph?.pixels.some((value) => value > 0),
        char,
      ).toBe(true);
    }
    expect(atlas?.glyph("😀")).toBeNull();

    for (const char of ["é", "ą", "Ж", "★", "❤", "✔", "🔥", "中", "😀"]) {
      const frame = makeFrame(24, 24);
      const blank = new Uint8ClampedArray(frame.data);
      const painter = new HudPainter(frame, { scale: 1, icons: new ItemIconResolver() });
      painter.drawStyledText(parseTextComponent({ text: char, color: "#FFFFFF" }), 4, 8, {
        shadow: false,
      });
      expect(
        diffPixels(blank, frame.data, 24, { x: 0, y: 0, width: 24, height: 24 }),
        char,
      ).toBeGreaterThan(0);
    }
    // An unsupported astral character becomes one missing-glyph box, not question marks.
    expect(glyphWidth("😀")).toBe(9);
    expect(glyphWidth("\u2764\ufe0f")).toBe(8);
  });

  test("renders custom hex and gradient text through the styled HUD path", () => {
    const gradientRuns = parseTextComponent({
      text: "Hi",
      color: { gradient: ["#FF0000", "#0000FF"] },
    });
    const gradientMotd = runsToMotd(gradientRuns);
    expect(gradientMotd).toContain("\u00a7#FF0000");
    expect(gradientMotd).toContain("\u00a7#0000FF");

    const hud = makeHud({
      title: {
        title: gradientMotd,
        subtitle: "\u00a7#12AB34Hex",
        updatedAt: FIXED_TIME,
        fadeInTicks: 10,
        stayTicks: 100,
        fadeOutTicks: 20,
      },
    });
    const frame = makeFrame();
    renderBotHud(frame, hud, { ...HUD_OFF, showTitle: true }, new ItemIconResolver());
    const red = countMatchingPixels(
      frame,
      { x: 80, y: 20, width: 480, height: 110 },
      (r, g, b) => r > 200 && g < 90 && b < 90,
    );
    const blue = countMatchingPixels(
      frame,
      { x: 80, y: 20, width: 480, height: 110 },
      (r, g, b) => r < 90 && g < 90 && b > 200,
    );
    const hexGreen = countMatchingPixels(
      frame,
      { x: 80, y: 20, width: 480, height: 110 },
      (r, g, b) => r > 10 && r < 60 && g > 140 && g < 200 && b > 30 && b < 90,
    );
    expect(red).toBeGreaterThan(4);
    expect(blue).toBeGreaterThan(4);
    expect(hexGreen).toBeGreaterThan(4);

    const hexRuns = parseLegacyRuns("\u00a7#12AB34Hex");
    expect(runsToPlainText(hexRuns)).toBe("Hex");
    expect(hexRuns[0]?.style.color).toBe("#12AB34");
  });

  test("draws the dialog overlay, hides the crosshair, and honors showDialog", () => {
    const dialog = parseDialogView({
      type: "notice",
      title: "Server Notice",
      body: [{ type: "minecraft:plain_message", contents: { text: "Welcome!" } }],
      inputs: [
        {
          type: "boolean",
          key: "flag",
          label: "Flag",
          initial: true,
          on_true: "On",
          on_false: "Off",
        },
        { type: "text", key: "name", label: "Name", initial: "Steve" },
      ],
      action: { label: "Got it" },
    });
    expect(dialog).not.toBeNull();
    const hud = makeHud({ dialog });
    const icons = new ItemIconResolver();
    const blank = makeFrame();

    const withDialog = makeFrame();
    const dialogResult = renderBotHud(
      withDialog,
      hud,
      { ...HUD_OFF, showDialog: true, showCrosshair: true },
      icons,
    );
    expect(dialogResult.surfaces).toEqual(["dialog"]);
    expect(dialogResult.surfaces).not.toContain("crosshair");
    expect(
      diffPixels(blank.data, withDialog.data, 640, { x: 160, y: 100, width: 320, height: 200 }),
    ).toBeGreaterThan(2000);
    // The screen behind the dialog is dimmed.
    expect(
      diffPixels(blank.data, withDialog.data, 640, { x: 0, y: 0, width: 40, height: 40 }),
    ).toBeGreaterThan(100);

    const hiddenDialog = makeFrame();
    const hiddenResult = renderBotHud(
      hiddenDialog,
      hud,
      { ...HUD_OFF, showDialog: false, showCrosshair: true },
      icons,
    );
    expect(hiddenResult.surfaces).toEqual(["crosshair"]);
    expect(
      diffPixels(blank.data, hiddenDialog.data, 640, { x: 0, y: 0, width: 40, height: 40 }),
    ).toBe(0);
  });
});
