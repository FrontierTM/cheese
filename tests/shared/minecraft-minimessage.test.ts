import { describe, expect, test } from "bun:test";
import { parseLegacyRuns, runsToMotd, runsToPlainText } from "@shared/minecraft";

function colorPairs(input: string): Array<[string, string]> {
  return parseLegacyRuns(input).map((run) => [run.text, run.style.color]);
}

describe("Minecraft modern hex and gradient text", () => {
  test("parses legacy &#RRGGBB and MiniMessage hex color tags", () => {
    expect(colorPairs("&#12AB34Legacy <#FF00AA>Mini</#FF00AA>")).toEqual([
      ["Legacy ", "#12AB34"],
      ["Mini", "#FF00AA"],
    ]);
    expect(colorPairs("&#12AB3NotHex")).toEqual([["&#12AB3NotHex", "#FFFFFF"]]);
    expect(colorPairs("<color:#12AB34>Verbose</color>")).toEqual([["Verbose", "#12AB34"]]);
    expect(colorPairs("<gold>Named</gold>")).toEqual([["Named", "#FFAA00"]]);
  });

  test("renders multi-stop MiniMessage gradients with phase, wrapping, and overrides", () => {
    expect(colorPairs("<gradient:red:green:blue>abc</gradient>")).toEqual([
      ["a", "#FF5555"],
      ["b", "#55FF55"],
      ["c", "#5555FF"],
    ]);
    // Phase 0.5 maps three characters to green, blue, then wraps to red.
    expect(colorPairs("<gradient:red:green:blue:0.5>abc</gradient>")).toEqual([
      ["a", "#55FF55"],
      ["b", "#5555FF"],
      ["c", "#FF5555"],
    ]);

    const stepped = parseLegacyRuns("<gradient:#FF0000:#0000FF>Hello</gradient>");
    expect(runsToPlainText(stepped)).toBe("Hello");
    expect(stepped.map((run) => run.style.color)).toEqual([
      "#FF0000",
      "#BF0040",
      "#800080",
      "#4000BF",
      "#0000FF",
    ]);

    const bold = parseLegacyRuns("<gradient:red:blue><bold>Hi</bold></gradient>");
    expect(bold.map((run) => [run.text, run.style.color, run.style.bold])).toEqual([
      ["H", "#FF5555", true],
      ["i", "#5555FF", true],
    ]);

    const override = parseLegacyRuns("<gradient:red:blue>a<yellow>b</yellow>c</gradient>");
    expect(override.map((run) => [run.text, run.style.color])).toEqual([
      ["a", "#FF5555"],
      ["b", "#FFFF55"],
      ["c", "#5555FF"],
    ]);

    expect(colorPairs("<gradient>Hi</gradient>")).toEqual([
      ["H", "#FFFFFF"],
      ["i", "#000000"],
    ]);
  });

  test("supports rainbow gradients, phases, and reverse mode", () => {
    expect(colorPairs("<rainbow>Hello</rainbow>")).toEqual([
      ["H", "#FF0000"],
      ["e", "#CCFF00"],
      ["l", "#00FF66"],
      ["l", "#0066FF"],
      ["o", "#CC00FF"],
    ]);
    expect(colorPairs("<rainbow:5>Hi</rainbow>")).toEqual([
      ["H", "#00FFFF"],
      ["i", "#FF0000"],
    ]);
    expect(colorPairs("<rainbow:!2>Hi</rainbow>")).toEqual([
      ["H", "#3300FF"],
      ["i", "#CCFF00"],
    ]);
  });

  test("handles scoped styles, reset, newlines, invalid tags, and escapes", () => {
    expect(colorPairs("<red>Red <blue>Blue</blue> Again</red>")).toEqual([
      ["Red ", "#FF5555"],
      ["Blue", "#5555FF"],
      [" Again", "#FF5555"],
    ]);
    const styles = parseLegacyRuns("<bold>B<italic>I</italic>B</bold>");
    expect(styles.map((run) => [run.text, run.style.bold, run.style.italic])).toEqual([
      ["B", true, false],
      ["I", true, true],
      ["B", true, false],
    ]);
    expect(runsToPlainText(parseLegacyRuns("one<newline>two"))).toBe("one\ntwo");
    expect(runsToPlainText(parseLegacyRuns("<red>a<reset>b"))).toBe("ab");
    expect(parseLegacyRuns("a < b > c")).toMatchObject([{ text: "a < b > c" }]);
    expect(parseLegacyRuns("<notacolor>Hi</notacolor>")).toMatchObject([
      { text: "<notacolor>Hi</notacolor>", style: { color: "#FFFFFF" } },
    ]);
    expect(parseLegacyRuns("\\<red>literal</red> <red>Red</red>")).toMatchObject([
      { text: "<red>literal</red> ", style: { color: "#FFFFFF" } },
      { text: "Red", style: { color: "#FF5555" } },
    ]);
    expect(parseLegacyRuns("plain")).toMatchObject([{ text: "plain" }]);
  });

  test("serializes gradient runs to legacy hex that round-trips", () => {
    const runs = parseLegacyRuns("<gradient:#12AB34:#FEDCBA>Hi</gradient>");
    const motd = runsToMotd(runs);
    expect(motd).toContain("§#12AB34");
    expect(motd).toContain("§#FEDCBA");
    expect(parseLegacyRuns(motd).map((run) => run.style.color)).toEqual(["#12AB34", "#FEDCBA"]);
  });
});
