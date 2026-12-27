import { describe, expect, test } from "bun:test";
import {
  emptyScriptRuntimeStatus,
  MAX_SCRIPT_LOGS,
  SCRIPT_EXAMPLE,
  type ScriptLogEntry,
  type ScriptRecord,
} from "@shared/scripts";
import {
  appendScriptLogs,
  isDraftDirty,
  logLevelClass,
  logsForScript,
  newScriptDraft,
  sanitizeScriptsSnapshot,
  scriptDraftFromRecord,
  scriptLineCount,
  scriptsStatsLine,
  statusMetaFor,
  suggestScriptName,
} from "@/renderer/lib/scripts/scriptsUi";

const RECORD: ScriptRecord = {
  id: "script-1",
  name: "Chat logger",
  description: "Logs chat",
  source: "console.log('hi');",
  enabled: true,
  createdAt: 1,
  updatedAt: 2,
};

function logEntry(
  id: number,
  scriptId = "script-1",
  level: ScriptLogEntry["level"] = "log",
): ScriptLogEntry {
  return {
    id,
    scriptId,
    scriptName: scriptId === "script-1" ? "Chat logger" : "Other",
    level,
    message: `line ${id}`,
    timestamp: 1000 + id,
  };
}

describe("scripts UI helpers", () => {
  test("maps runtime states and enabled flags to status meta", () => {
    expect(statusMetaFor(undefined, false).label).toBe("Off");
    expect(statusMetaFor(emptyScriptRuntimeStatus("disabled"), true).label).toBe("Running");
    expect(statusMetaFor(emptyScriptRuntimeStatus("error"), true).label).toBe("Error");
    expect(statusMetaFor(emptyScriptRuntimeStatus("error"), false).label).toBe("Off");
  });

  test("suggests unique starter names within the character limit", () => {
    expect(suggestScriptName([])).toBe("Untitled script");
    expect(suggestScriptName([{ name: "untitled script" }])).toBe("Untitled script 2");
    expect(suggestScriptName([{ name: "Untitled script" }, { name: "Untitled script 2" }])).toBe(
      "Untitled script 3",
    );
    const draft = newScriptDraft([{ name: "Untitled script" }]);
    expect(draft).toMatchObject({
      id: null,
      name: "Untitled script 2",
      description: "",
      source: SCRIPT_EXAMPLE,
      enabled: true,
    });
  });

  test("tracks draft dirtiness against the saved record", () => {
    const draft = scriptDraftFromRecord(RECORD);
    expect(isDraftDirty(draft, RECORD)).toBe(false);
    expect(isDraftDirty(draft, null)).toBe(true);
    expect(isDraftDirty({ ...draft, name: "Renamed" }, RECORD)).toBe(true);
    expect(isDraftDirty({ ...draft, enabled: false }, RECORD)).toBe(true);
    expect(isDraftDirty({ ...draft, description: "" }, RECORD)).toBe(true);
    expect(isDraftDirty({ ...draft, source: "1;" }, RECORD)).toBe(true);
  });

  test("summarizes scripts and runtime errors", () => {
    const second: ScriptRecord = { ...RECORD, id: "script-2", name: "Other", enabled: false };
    const third: ScriptRecord = { ...RECORD, id: "script-3", name: "Broken", enabled: true };
    expect(scriptsStatsLine([RECORD], { "script-1": emptyScriptRuntimeStatus("ready") })).toBe(
      "1 script · 1 enabled",
    );
    expect(
      scriptsStatsLine([RECORD, second, third], {
        "script-1": emptyScriptRuntimeStatus("ready"),
        "script-2": emptyScriptRuntimeStatus("error"),
        "script-3": emptyScriptRuntimeStatus("error"),
      }),
    ).toBe("3 scripts · 2 enabled · 1 error");
  });

  test("filters, dedupes, caps, and colors console lines", () => {
    const logs = [logEntry(1), logEntry(2, "script-2", "warn"), logEntry(3, "script-1", "error")];
    expect(logsForScript(logs, null).map((entry) => entry.id)).toEqual([1, 2, 3]);
    expect(logsForScript(logs, "script-2").map((entry) => entry.id)).toEqual([2]);

    expect(
      appendScriptLogs(logs, [logEntry(2), logEntry(3), logEntry(4)]).map((e) => e.id),
    ).toEqual([1, 2, 3, 4]);
    const many = Array.from({ length: MAX_SCRIPT_LOGS + 10 }, (_, index) => logEntry(index + 1));
    const capped = appendScriptLogs([], many);
    expect(capped).toHaveLength(MAX_SCRIPT_LOGS);
    expect(capped[0]?.id).toBe(11);
    expect(capped[capped.length - 1]?.id).toBe(MAX_SCRIPT_LOGS + 10);
    expect(appendScriptLogs(many, [])).toHaveLength(MAX_SCRIPT_LOGS + 10);

    expect(logLevelClass("error")).toContain("rose");
    expect(logLevelClass("warn")).toContain("amber");
    expect(logLevelClass("info")).toContain("sky");
    expect(logLevelClass("log")).toContain("cream");
    expect(scriptLineCount("")).toBe(1);
    expect(scriptLineCount("a\nb\nc")).toBe(3);
  });

  test("sanitizes bootstrap snapshots defensively", () => {
    expect(sanitizeScriptsSnapshot(null)).toEqual({ scripts: [], statuses: {}, logs: [] });
    expect(sanitizeScriptsSnapshot({ scripts: "nope" })).toEqual({
      scripts: [],
      statuses: {},
      logs: [],
    });
    const sanitized = sanitizeScriptsSnapshot({
      scripts: [RECORD],
      statuses: { "script-1": emptyScriptRuntimeStatus("ready") },
      logs: [logEntry(1)],
    });
    expect(sanitized.scripts).toHaveLength(1);
    expect(sanitized.statuses["script-1"]?.state).toBe("ready");
    expect(sanitized.logs).toHaveLength(1);
  });
});
