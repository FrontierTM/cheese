import { sanitizeBotServiceSnapshot } from "@shared/contracts/bots";
import { sanitizeMcpUsage } from "@shared/mcp/usage";
import type { AppStoreContext } from "@/renderer/store/appStoreRuntime";
import type { AppStoreActions } from "@/renderer/store/appStoreTypes";

type ActivityActionKey = "handleMcpUsageChanged" | "handleBotsChanged";

export function createActivitySlice({
  set,
}: AppStoreContext): Pick<AppStoreActions, ActivityActionKey> {
  return {
    handleMcpUsageChanged: ({ usage }) => {
      set({ mcpUsage: sanitizeMcpUsage(usage) });
    },

    handleBotsChanged: ({ snapshot }) => {
      set({ bots: sanitizeBotServiceSnapshot(snapshot) });
    },
  };
}
