import type { ScriptDefinition } from "@shared/scripts";
import { action } from "@/renderer/lib/platform/rpc";
import { appendScriptLogs } from "@/renderer/lib/scripts/scriptsUi";
import type { AppStoreContext } from "@/renderer/store/appStoreRuntime";
import type { AppStoreActions } from "@/renderer/store/appStoreTypes";

type ScriptActionKey =
  | "saveScript"
  | "deleteScript"
  | "setScriptEnabled"
  | "clearScriptLogs"
  | "handleScriptsChanged"
  | "handleScriptLogs";

export function createScriptSlice({
  set,
  runtime,
}: AppStoreContext): Pick<AppStoreActions, ScriptActionKey> {
  return {
    saveScript: async (script: ScriptDefinition, originalId: string | null) => {
      const result = await action("saveScript", { script, originalId }, { timeoutMs: 15_000 });
      if (result.ok) set({ scripts: result.data.snapshot });
      return result;
    },

    deleteScript: async (id) => {
      const result = await action("deleteScript", { id }, { timeoutMs: 15_000 });
      if (result.ok) set({ scripts: result.data.snapshot });
      return result;
    },

    setScriptEnabled: async (id, enabled) => {
      const result = await action("setScriptEnabled", { id, enabled }, { timeoutMs: 15_000 });
      if (result.ok) set({ scripts: result.data.snapshot });
      else runtime.reportErrorToast("Couldn't update script", result.error.message);
      return result;
    },

    clearScriptLogs: async (scriptId = null) => {
      const result = await action("clearScriptLogs", { scriptId }, { timeoutMs: 10_000 });
      if (result.ok) {
        set({ scripts: result.data.snapshot });
        return;
      }
      runtime.reportErrorToast("Couldn't clear script console", result.error.message);
    },

    handleScriptsChanged: ({ snapshot }) => {
      set({ scripts: snapshot });
    },

    handleScriptLogs: ({ entries }) => {
      set((state) => {
        const logs = appendScriptLogs(state.scripts.logs, entries);
        if (logs.length === state.scripts.logs.length) return {};
        return { scripts: { ...state.scripts, logs } };
      });
    },
  };
}
