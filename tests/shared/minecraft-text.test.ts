import { describe, expect, test } from "bun:test";
import {
  defaultTextStyle,
  findMinecraftBitmapGlyph,
  glyphWidth,
  linesWidth,
  normalizeMinecraftColor,
  parseLegacyRuns,
  parseTextComponent,
  runsToMotd,
  runsToPlainText,
  runsWidth,
  simplifyNbtValue,
  splitRunsToLines,
  wrapStyledRuns,
} from "@shared/minecraft";

describe("Minecraft rich text", () => {
  test("parses legacy color, format, hex, and hidden formatting codes", () => {
    const runs = parseLegacyRuns(
      "\u00a7aGreen \u00a7lBold\u00a7r Plain \u00a7#12AB34Hex \u00a7x\u00a7f\u00a7e\u00a7d\u00a7c\u00a7b\u00a7aFade \u00a7zHidden",
    );
    expect(runsToPlainText(runs)).toBe("Green Bold Plain Hex Fade Hidden");
    expect(runs[0]?.style).toMatchObject({ color: "#55FF55", bold: false });
    const bold = runs.find((run) => run.text.includes("Bold"));
    expect(bold?.style).toMatchObject({ color: "#55FF55", bold: true });
    const plain = runs.find((run) => run.text.includes("Plain"));
    expect(plain?.style).toMatchObject({ color: "#FFFFFF", bold: false });
    expect(runs.find((run) => run.text.includes("Hex"))?.style.color).toBe("#12AB34");
    expect(runs.find((run) => run.text.includes("Fade"))?.style.color).toBe("#FEDCBA");
    expect(runsToPlainText(runs)).not.toContain("\u00a7");
  });

  test("color codes reset decorations like vanilla", () => {
    const runs = parseLegacyRuns("\u00a7lBold\u00a7cRed");
    const red = runs.find((run) => run.text === "Red");
    expect(red?.style).toMatchObject({ color: "#FF5555", bold: false });
  });

  test("serializes styled runs to MOTD that round-trips through the legacy parser", () => {
    const runs = parseLegacyRuns("\u00a7cRed \u00a7lBold \u00a7#123456Hex");
    const motd = runsToMotd(runs);
    expect(motd).toContain("\u00a7cRed");
    const roundTripped = parseLegacyRuns(motd);
    expect(runsToPlainText(roundTripped)).toBe("Red Bold Hex");
    expect(roundTripped.find((run) => run.text.includes("Bold"))?.style.bold).toBe(true);
    expect(roundTripped.find((run) => run.text.includes("Hex"))?.style.color).toBe("#123456");
  });

  test("normalizes named, hex, array, and packed numeric colors", () => {
    expect(normalizeMinecraftColor("gold")).toBe("#FFAA00");
    expect(normalizeMinecraftColor("#abc")).toBe("#AABBCC");
    expect(normalizeMinecraftColor(0x55ff55)).toBe("#55FF55");
    expect(normalizeMinecraftColor([1, 0, 0])).toBe("#FF0000");
    expect(normalizeMinecraftColor([12, 34, 56])).toBe("#0C2238");
    expect(normalizeMinecraftColor("not-a-color", "#112233")).toBe("#112233");
  });

  test("resolves JSON components, translations, and sibling styles", () => {
    const json = JSON.stringify({
      text: "Hello ",
      color: "gold",
      bold: true,
      extra: [{ text: "world", color: "#12ab34" }],
    });
    const runs = parseTextComponent(json);
    expect(runsToPlainText(runs)).toBe("Hello world");
    expect(runs[0]?.style).toMatchObject({ color: "#FFAA00", bold: true });
    const world = runs.find((run) => run.text === "world");
    expect(world?.style).toMatchObject({ color: "#12AB34", bold: true });

    // A bare component array must not inherit the first sibling's style.
    const array = parseTextComponent([{ text: "a", color: "red", bold: true }, { text: "b" }]);
    expect(array.map((run) => [run.text, run.style.color, run.style.bold])).toEqual([
      ["a", "#FF5555", true],
      ["b", "#FFFFFF", false],
    ]);

    const translated = parseTextComponent({
      translate: "chat.type.text",
      with: ["Steve", { text: "hi", color: "yellow" }],
    });
    expect(runsToPlainText(translated)).toBe("<Steve> hi");
    expect(translated.find((run) => run.text === "hi")?.style.color).toBe("#FFFF55");

    expect(
      parseTextComponent({ translate: "some.unknown.key", fallback: "Fallback %s", with: ["ok"] }),
    ).toMatchObject([{ text: "Fallback ok" }]);
    expect(parseTextComponent({ keybind: "key.jump" })).toMatchObject([{ text: "Space" }]);
  });

  test("resolves NBT components including 1.20.3+ compounds and 1.21.5+ colors", () => {
    const compound = {
      type: "compound",
      value: {
        text: { type: "string", value: "Hi " },
        color: { type: "string", value: "aqua" },
        extra: {
          type: "list",
          value: {
            type: "compound",
            value: [
              {
                type: "compound",
                value: {
                  text: { type: "string", value: "there" },
                  color: { type: "int", value: 0x55ff55 },
                },
              },
            ],
          },
        },
      },
    };
    const runs = parseTextComponent(compound);
    expect(runsToPlainText(runs)).toBe("Hi there");
    expect(runs[0]?.style.color).toBe("#55FFFF");
    expect(runs.find((run) => run.text === "there")?.style).toMatchObject({
      color: "#55FF55",
      bold: false,
    });

    const nbtList = {
      type: "list",
      value: {
        type: "compound",
        value: [
          { text: { type: "string", value: "one" }, color: { type: "int", value: 0xff0000 } },
          { text: { type: "string", value: " two" } },
        ],
      },
    };
    const listRuns = parseTextComponent(nbtList);
    expect(runsToPlainText(listRuns)).toBe("one two");
    expect(listRuns[0]?.style.color).toBe("#FF0000");
    expect(listRuns.find((run) => run.text.includes("two"))?.style.color).toBe("#FFFFFF");

    const modern = parseTextComponent({
      text: "Modern",
      color: [64, 128, 255],
      shadow_color: 0x40000000,
      underlined: true,
    });
    expect(modern[0]?.style).toMatchObject({
      color: "#4080FF",
      shadowColor: "#000000",
      underline: true,
    });

    expect(
      simplifyNbtValue({
        type: "compound",
        value: { present: { type: "byte", value: 1 } },
      }),
    ).toEqual({ present: 1 });
  });

  test("supports structured gradient components and resolved per-character gradients", () => {
    const fromColor = parseTextComponent({
      text: "Hello",
      color: { gradient: ["#FF0000", "#0000FF"] },
    });
    expect(fromColor.map((run) => [run.text, run.style.color])).toEqual([
      ["H", "#FF0000"],
      ["e", "#BF0040"],
      ["l", "#800080"],
      ["l", "#4000BF"],
      ["o", "#0000FF"],
    ]);

    const fromField = parseTextComponent({
      text: "A",
      gradient: ["red", "blue"],
      extra: [{ text: "B", bold: true }],
    });
    expect(fromField.map((run) => [run.text, run.style.color, run.style.bold])).toEqual([
      ["A", "#FF5555", false],
      ["B", "#5555FF", true],
    ]);

    const arrayColor = parseTextComponent({ text: "Hi", color: ["#FF0000", "#0000FF"] });
    expect(arrayColor.map((run) => run.style.color)).toEqual(["#FF0000", "#0000FF"]);

    const nbtGradient = parseTextComponent({
      type: "compound",
      value: {
        text: { type: "string", value: "Go" },
        gradient: {
          type: "list",
          value: { type: "string", value: ["#FF0000", "#0000FF"] },
        },
      },
    });
    expect(nbtGradient.map((run) => [run.text, run.style.color])).toEqual([
      ["G", "#FF0000"],
      ["o", "#0000FF"],
    ]);

    // Adventure serializes gradients into per-character highlighted components.
    const resolved = parseTextComponent({
      text: "",
      extra: [
        { text: "A", color: "#FF0000" },
        { text: "B", color: "#808080" },
        { text: "C", color: "#0000FF" },
      ],
    });
    expect(resolved.map((run) => [run.text, run.style.color])).toEqual([
      ["A", "#FF0000"],
      ["B", "#808080"],
      ["C", "#0000FF"],
    ]);

    const motd = runsToMotd(fromField);
    expect(parseLegacyRuns(motd).map((run) => run.style.color)).toEqual(["#FF5555", "#5555FF"]);
  });

  test("wraps styled runs with vanilla glyph widths and preserves styles", () => {
    const runs = parseLegacyRuns("\u00a7aAAA \u00a7cBBB \u00a7lCCC");
    const lines = wrapStyledRuns(runs, 20);
    const plainLines = lines.map((line) => runsToPlainText(line));
    expect(plainLines.length).toBeGreaterThan(1);
    expect(plainLines.join(" ")).toContain("AAA");
    for (const line of lines) {
      expect(linesWidth([line])).toBeLessThanOrEqual(20);
    }
    const colored = lines.flat().filter((run) => run.style.color === "#FF5555");
    expect(runsToPlainText(colored)).toContain("BBB");

    const multiline = splitRunsToLines(parseLegacyRuns("first\nsecond"));
    expect(multiline.map((line) => runsToPlainText(line))).toEqual(["first", "second"]);

    const normalWidth = runsWidth(parseLegacyRuns("A"));
    const boldWidth = runsWidth(parseLegacyRuns("\u00a7lA"));
    expect(boldWidth).toBeGreaterThan(normalWidth);
  });

  test("uses vanilla bitmap font sheets and advances for non-ASCII glyphs", () => {
    expect(findMinecraftBitmapGlyph(0x00e9)).toMatchObject({
      provider: { file: "accented.png" },
      advance: 6,
    });
    expect(findMinecraftBitmapGlyph(0x0416)).toMatchObject({
      provider: { file: "nonlatin_european.png" },
    });
    expect(findMinecraftBitmapGlyph(0x2605)).toMatchObject({
      provider: { file: "nonlatin_european.png" },
      advance: 8,
    });
    expect(findMinecraftBitmapGlyph(0x1f525)).toMatchObject({
      provider: { file: "nonlatin_european.png" },
    });
    expect(glyphWidth(" ")).toBe(4);
    expect(glyphWidth("A")).toBe(6);
    expect(glyphWidth("ą")).toBe(6);
    expect(glyphWidth("Ж")).toBe(8);
    expect(glyphWidth("★")).toBe(8);
    expect(glyphWidth("中")).toBe(9);
  });

  test("keeps default style objects free of undefined shadow keys", () => {
    const style = defaultTextStyle();
    expect(Object.keys(style).sort()).toEqual([
      "bold",
      "color",
      "italic",
      "obfuscated",
      "strike",
      "underline",
    ]);
  });

  test("keeps rich styles when running without a pre-existing Node Buffer global", () => {
    const originalBuffer = globalThis.Buffer;
    let parsed: ReturnType<typeof parseTextComponent> = [];
    let wrapped: ReturnType<typeof wrapStyledRuns> = [];
    try {
      (globalThis as { Buffer?: unknown }).Buffer = undefined;
      parsed = parseTextComponent({ text: "Browser", color: "aqua", bold: true });
      wrapped = wrapStyledRuns(
        [{ text: "Browser", style: defaultTextStyle({ color: "#55FFFF" }) }],
        100,
      );
    } finally {
      globalThis.Buffer = originalBuffer;
    }
    expect(parsed[0]?.style).toMatchObject({ color: "#55FFFF", bold: true });
    expect(wrapped[0]?.[0]?.style.color).toBe("#55FFFF");
  });
});
