import { createRoot } from "react-dom/client";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./index.css";
import { initRpc } from "@/renderer/lib/platform/rpc";
import { setTitleBarOverlayState } from "@/renderer/lib/platform/titleBarOverlay";
import { App } from "./App";
import { useAppStore } from "./store/appStore";

// Subscribe to main-process messages before the first bootstrap request.
initRpc({
  packetsAdded: (payload) => useAppStore.getState().handlePacketsAdded(payload),
  packetsRemoved: (payload) => useAppStore.getState().handlePacketsRemoved(payload),
  proxyStateChanged: (payload) => useAppStore.getState().handleProxyStateChanged(payload),
  transferRequested: (payload) => useAppStore.getState().handleTransferRequested(payload),
  transferRequestResolved: (payload) =>
    useAppStore.getState().handleTransferRequestResolved(payload),
  microsoftAuthUpdated: (payload) => useAppStore.getState().handleMicrosoftAuthUpdated(payload),
  errorOccurred: (payload) => useAppStore.getState().handleErrorOccurred(payload),
  filterAlerts: (payload) => useAppStore.getState().handleFilterAlerts(payload),
  filterIgnored: (payload) => useAppStore.getState().handleFilterIgnored(payload),
  filterConfigReloaded: (payload) => useAppStore.getState().handleFilterConfigReloaded(payload),
  filterConfigReloadError: (payload) =>
    useAppStore.getState().handleFilterConfigReloadError(payload),
  logError: (payload) => useAppStore.getState().handleLogError(payload),
  titleBarOverlay: (payload) => setTitleBarOverlayState(payload),
  scriptsChanged: (payload) => useAppStore.getState().handleScriptsChanged(payload),
  scriptLogs: (payload) => useAppStore.getState().handleScriptLogs(payload),
  interceptChanged: (payload) => useAppStore.getState().handleInterceptChanged(payload),
  mcpUsageChanged: (payload) => useAppStore.getState().handleMcpUsageChanged(payload),
  botsChanged: (payload) => useAppStore.getState().handleBotsChanged(payload),
});

const container = document.getElementById("root");
if (!container) {
  throw new Error("Cheese renderer could not find the #root mount point.");
}

createRoot(container).render(<App />);
