import type { Pointer } from "bun:ffi";
import { basename, isAbsolute, join } from "node:path";
import type { ActionResult, WindowControlAction } from "@shared/contracts/models";
import type { BunMessages, CheeseRPC, LiveViewRPC } from "@shared/contracts/rpc";
import Electrobun, {
  ApplicationMenu,
  BrowserView,
  BrowserWindow,
  Screen,
  Utils,
} from "electrobun/main";
import { fail, ok } from "./actionResult";
import { AppService } from "./app/AppService";
import {
  sanitizeTitleBarMaxOverlayRect,
  type TitleBarMaxOverlayRect,
} from "./window/titleBarOverlay";
import {
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  resolveWindowFrame,
  WindowStateStore,
  WindowStateTracker,
} from "./window/windowState";
import { loadWindowsOverlayHelper, type WindowsOverlayHelper } from "./window/windowsOverlayHelper";

const DEV_SERVER_URL = "http://localhost:5173";

function resolveDataDirectory(): string {
  const candidate = Utils.paths.userData;
  if (isAbsolute(candidate) && basename(candidate).length > 0) {
    return candidate;
  }
  return join(Utils.paths.appData, "Cheese");
}

function isAllowedExternalUrl(raw: unknown): raw is string {
  if (typeof raw !== "string" || raw.length > 2048) return false;
  try {
    return new URL(raw).protocol === "https:";
  } catch {
    return false;
  }
}

interface ViewUrls {
  main: string;
  live: string;
}

const BUNDLED_VIEW_URLS: ViewUrls = {
  main: "views://renderer/index.html",
  live: "views://renderer/live.html",
};

async function getViewUrls(): Promise<ViewUrls> {
  const channel = await import("electrobun/main")
    .then((module) => module.Updater.localInfo.channel())
    .catch(() => "dev");

  if (channel === "dev") {
    try {
      await fetch(DEV_SERVER_URL, { method: "HEAD" });
      return { main: DEV_SERVER_URL, live: `${DEV_SERVER_URL}/live.html` };
    } catch {
      // No Vite server: fall through to the bundled views.
    }
  }
  return BUNDLED_VIEW_URLS;
}

let sendToWebview: ((type: keyof BunMessages, payload: unknown) => void) | undefined;
let mainWindow: BrowserWindow | undefined;
let liveWindow: BrowserWindow | undefined;
let viewUrls: ViewUrls = BUNDLED_VIEW_URLS;
let windowTracker: WindowStateTracker | undefined;
let windowStateStore: WindowStateStore | undefined;
let windowSaveTimer: ReturnType<typeof setTimeout> | null = null;
let windowStateReady = false;
let windowInitTimer: ReturnType<typeof setTimeout> | null = null;
let overlayHelper: WindowsOverlayHelper | null = null;
let overlayParent: Pointer | null = null;
let titleBarMaxOverlayRect: TitleBarMaxOverlayRect | null = null;
let currentPageZoom = 1;
let overlayState = { hovered: false, pressed: false };

function syncTitleBarOverlay(): void {
  if (!overlayHelper || overlayParent === null) return;
  try {
    overlayHelper.update(
      overlayParent,
      titleBarMaxOverlayRect,
      currentPageZoom,
      MIN_WINDOW_WIDTH,
      MIN_WINDOW_HEIGHT,
    );
  } catch {
    // Native title-bar helpers are optional; keep the HTML controls usable.
  }
}

function attachTitleBarOverlay(window: BrowserWindow): void {
  if (process.platform !== "win32" || overlayParent !== null) return;
  const helper = loadWindowsOverlayHelper();
  if (!helper) return;
  const parent = window.ptr;
  if (!parent) return;
  const attached = helper.attach(parent, (state) => {
    const hovered = (state & 1) !== 0;
    const pressed = (state & 2) !== 0;
    if (overlayState.hovered === hovered && overlayState.pressed === pressed) return;
    overlayState = { hovered, pressed };
    sendToWebview?.("titleBarOverlay", overlayState);
  });
  if (!attached) return;
  overlayHelper = helper;
  overlayParent = parent;
  syncTitleBarOverlay();
}

function persistWindowState(captureLiveWindow: boolean): void {
  if (!windowTracker || !windowStateStore) return;
  if (captureLiveWindow && mainWindow) {
    try {
      const maximized = mainWindow.isMaximized();
      windowTracker.recordMaximized(maximized);
      if (!maximized) windowTracker.recordResize(mainWindow.getFrame(), false);
    } catch {
      // The native window may already be disposing during quit.
    }
  }
  try {
    windowStateStore.save(windowTracker.snapshot());
  } catch {
    // Window-state persistence is best-effort and must never block resize or quit.
  }
}

function flushWindowState(captureLiveWindow: boolean): void {
  if (windowSaveTimer !== null) {
    clearTimeout(windowSaveTimer);
    windowSaveTimer = null;
  }
  if (windowInitTimer !== null) {
    clearTimeout(windowInitTimer);
    windowInitTimer = null;
  }
  persistWindowState(captureLiveWindow);
}

function scheduleWindowStateSave(): void {
  if (windowSaveTimer !== null) return;
  windowSaveTimer = setTimeout(() => {
    windowSaveTimer = null;
    persistWindowState(true);
  }, 250);
}

function handleWindowControl(action: WindowControlAction): { maximized: boolean } {
  const window = mainWindow;
  if (!window) return { maximized: false };

  switch (action) {
    case "minimize":
      window.minimize();
      break;
    case "toggleMaximize": {
      const maximized = !window.isMaximized();
      if (maximized) window.maximize();
      else window.unmaximize();
      windowTracker?.recordMaximized(maximized);
      scheduleWindowStateSave();
      return { maximized };
    }
    case "close":
      window.close();
      return { maximized: false };
    default:
      break;
  }

  return { maximized: window.isMaximized() };
}

const dataDir = resolveDataDirectory();
const service = new AppService({
  dataDir,
  downloadsDir: Utils.paths.downloads,
  emit: (message) => {
    sendToWebview?.(message.type, message.payload);
  },
  notifyDesktop: ({ title, body }) => {
    try {
      Utils.showNotification({ title, body });
    } catch {
      // Native notifications are best-effort; the in-app alert still appears.
    }
  },
});

function createLiveViewRpc() {
  return BrowserView.defineRPC<LiveViewRPC>({
    maxRequestTime: 30_000,
    handlers: {
      requests: {
        getLiveViewState: () => service.getLiveViewState(),
        updateLiveViewSettings: ({ settings }) => service.updateLiveViewSettings(settings),
        renderLiveFrame: () => service.renderLiveFrame(),
      },
      messages: {},
    },
  });
}

function openLiveViewWindow(): ActionResult<{ opened: boolean }> {
  try {
    if (liveWindow) {
      liveWindow.show();
      liveWindow.activate();
      return ok({ opened: true });
    }
    const window = new BrowserWindow({
      title: "Cheese Live View",
      url: viewUrls.live,
      frame: { width: 1180, height: 760 },
      titleBarStyle: "default",
      activate: true,
      rpc: createLiveViewRpc(),
    });
    liveWindow = window;
    window.on("close", () => {
      if (liveWindow === window) liveWindow = undefined;
    });
    return ok({ opened: true });
  } catch (error) {
    return fail(
      "live_view_open_failed",
      "Could not open live view",
      error instanceof Error ? error.message : String(error),
      "Close and reopen Cheese, then try again.",
    );
  }
}

function closeLiveViewWindow(): void {
  const window = liveWindow;
  liveWindow = undefined;
  if (!window) return;
  try {
    window.close();
  } catch {
    // The window may already be disposing during quit.
  }
}

const rpc = BrowserView.defineRPC<CheeseRPC>({
  maxRequestTime: 30_000,
  handlers: {
    requests: {
      getBootstrap: () => service.getBootstrap(),
      startListening: ({ settings }) => service.startListening(settings),
      stopListening: () => service.stopListening(),
      respondTransfer: ({ requestId, decision }) => service.respondTransfer(requestId, decision),
      updateSettings: ({ settings }) => service.updateSettings(settings),
      updatePreferences: async ({ preferences }) => {
        const result = await service.updatePreferences(preferences);
        if (result.ok) {
          currentPageZoom = result.data.preferences.ui.scale;
          try {
            mainWindow?.setPageZoom(currentPageZoom);
          } catch {
            // Keep the saved preference even if native zoom is unavailable.
          }
          syncTitleBarOverlay();
        }
        return result;
      },
      addOfflineAccount: ({ username }) => service.addOfflineAccount(username),
      microsoftAuthStart: () => service.startMicrosoftSignIn(),
      microsoftAuthSave: ({ flowId }) => service.microsoftAuthSave(flowId),
      microsoftAuthCancel: ({ flowId }) => service.microsoftAuthCancel(flowId),
      deleteAccount: ({ id }) => service.deleteAccount(id),
      getPacketDetail: ({ id }) => service.getPacketDetail(id),
      getPacketPreviews: ({ ids }) => service.getPacketPreviews(ids),
      getPacketFullJson: ({ id }) => service.getPacketFullJson(id),
      getPacketFullHex: ({ id }) => service.getPacketFullHex(id),
      getPacketFieldMap: ({ id }) => service.getPacketFieldMap(id),
      getPacketWikiTarget: ({ id }) => service.getPacketWikiTarget(id),
      deletePacket: ({ id }) => service.deletePacket(id),
      clearPackets: () => service.clearPackets(),
      savePacket: async ({ id, directory }) => {
        const result = await service.savePacket(id, directory);
        if (result.ok) {
          try {
            Utils.showItemInFolder(result.data.path);
          } catch {
            // The file is saved even if the OS file manager cannot be opened.
          }
        }
        return result;
      },
      pickCaptureFile: async () => {
        try {
          const paths = await Utils.openFileDialog({
            startingFolder: Utils.paths.downloads,
            allowedFileTypes: "cheese,mcpr",
            canChooseFiles: true,
            canChooseDirectory: false,
            allowsMultipleSelection: false,
          });
          const path = paths[0] ?? null;
          return ok({ path, filename: path ? basename(path) : null });
        } catch (error) {
          return fail(
            "file_dialog_failed",
            "Could not open file picker",
            error instanceof Error ? error.message : "The system file picker could not be opened.",
          );
        }
      },
      pickExportDirectory: async ({ startingFolder }) => {
        try {
          const paths = await Utils.openFileDialog({
            startingFolder:
              typeof startingFolder === "string" && isAbsolute(startingFolder)
                ? startingFolder
                : Utils.paths.downloads,
            allowedFileTypes: "*",
            canChooseFiles: false,
            canChooseDirectory: true,
            allowsMultipleSelection: false,
          });
          return ok({ path: paths[0] ?? null });
        } catch (error) {
          return fail(
            "file_dialog_failed",
            "Could not open folder picker",
            error instanceof Error
              ? error.message
              : "The system folder picker could not be opened.",
          );
        }
      },
      exportCapture: async (params) => {
        const result = await service.exportCapture(params);
        if (result.ok) {
          try {
            Utils.showItemInFolder(result.data.path);
          } catch {
            // The file is exported even if the OS file manager cannot be opened.
          }
        }
        return result;
      },
      writeExportFile: async (params) => {
        const result = await service.writeExportFile(params);
        if (result.ok) {
          try {
            Utils.showItemInFolder(result.data.path);
          } catch {
            // The file is exported even if the OS file manager cannot be opened.
          }
        }
        return result;
      },
      importCapture: (params) => service.importCapture(params),
      resendPacket: ({ id }) => service.resendPacket(id),
      searchPackets: ({ query }) => service.searchPackets(query),
      getPacketMatches: ({ id, query }) => service.getPacketMatches(id, query),
      evaluateFilters: () => service.evaluateFilters(),
      createFilter: ({ filter }) => service.createFilter(filter),
      updateFilter: ({ id, filter }) => service.updateFilter(id, filter),
      deleteFilter: ({ id }) => service.deleteFilter(id),
      setFilterEnabled: ({ id, enabled }) => service.setFilterEnabled(id, enabled),
      importFilters: ({ rules, mode }) => service.importFilters(rules, mode),
      saveRecentSearches: ({ recents }) => service.saveRecentSearches(recents),
      getPacketTypes: ({ version }) => service.getPacketTypes(version),
      setHiddenPacketTypes: ({ version, entries }) =>
        service.setHiddenPacketTypes(version, entries),
      applyHiddenPreset: ({ version, preset }) => service.applyHiddenPreset(version, preset),
      clearHiddenPacketTypes: ({ versions }) => service.clearHiddenPacketTypes(versions),
      setCaptureDetailLevels: ({ detailLevels }) => service.setCaptureDetailLevels(detailLevels),
      createFilterProfile: ({ profile }) => service.createFilterProfile(profile),
      duplicateFilterProfile: ({ id }) => service.duplicateFilterProfile(id),
      updateFilterProfile: ({ id, profile }) => service.updateFilterProfile(id, profile),
      deleteFilterProfile: ({ id }) => service.deleteFilterProfile(id),
      activateFilterProfile: ({ id }) => service.activateFilterProfile(id),
      overwriteFilterProfile: ({ id }) => service.overwriteFilterProfile(id),
      importCodecs: ({ manifest, mode }) => service.importCodecs(manifest, mode),
      saveCodec: ({ codec, originalId }) => service.saveCodec(codec, originalId),
      deleteCodec: ({ id }) => service.deleteCodec(id),
      setCodecEnabled: ({ id, enabled }) => service.setCodecEnabled(id, enabled),
      getScripts: () => service.getScriptsSnapshot(),
      saveScript: ({ script, originalId }) => service.saveScript(script, originalId),
      deleteScript: ({ id }) => service.deleteScript(id),
      setScriptEnabled: ({ id, enabled }) => service.setScriptEnabled(id, enabled),
      clearScriptLogs: ({ scriptId }) => service.clearScriptLogs(scriptId),
      setInterceptEnabled: ({ enabled }) => service.setInterceptEnabled(enabled),
      saveInterceptRule: ({ rule, originalId }) => service.saveInterceptRule(rule, originalId),
      deleteInterceptRule: ({ id }) => service.deleteInterceptRule(id),
      setInterceptRuleEnabled: ({ id, enabled }) => service.setInterceptRuleEnabled(id, enabled),
      getInterceptPacket: ({ id }) => service.getInterceptPacket(id),
      forwardInterceptPacket: ({ id, dataJson, unsafe }) =>
        service.forwardInterceptPacket(id, dataJson, unsafe),
      dropInterceptPacket: ({ id }) => service.dropInterceptPacket(id),
      copyText: ({ text }) => {
        if (typeof text !== "string" || text.length > 4_000_000) {
          return fail("invalid_clipboard", "Could not copy", "The text is too large to copy.");
        }
        try {
          Utils.clipboardWriteText(text);
          return ok({ copied: true as const });
        } catch (error) {
          return {
            ok: false,
            error: {
              code: "clipboard_failed",
              title: "Could not copy",
              message: "Cheese could not write to the clipboard.",
              context: error instanceof Error ? error.message : String(error),
            },
          };
        }
      },
      openExternal: ({ url }) => {
        if (!isAllowedExternalUrl(url)) {
          return fail("invalid_url", "Link blocked", "Only secure https links can be opened.");
        }
        try {
          return ok({ opened: Utils.openExternal(url) });
        } catch (error) {
          return {
            ok: false,
            error: {
              code: "open_external_failed",
              title: "Could not open link",
              message: "Cheese could not open your browser.",
              context: error instanceof Error ? error.message : String(error),
            },
          };
        }
      },
      openLiveView: () => openLiveViewWindow(),
      windowControl: ({ action }) => {
        const allowed: readonly string[] = ["query", "minimize", "toggleMaximize", "close"];
        if (!allowed.includes(action)) return { maximized: false };
        const result = handleWindowControl(action);
        if (action === "toggleMaximize" || action === "query") syncTitleBarOverlay();
        return result;
      },
      setTitleBarMaxOverlay: ({ rect }) => {
        const sanitized = sanitizeTitleBarMaxOverlayRect(rect);
        if (sanitized === undefined) return { ok: false };
        titleBarMaxOverlayRect = sanitized;
        syncTitleBarOverlay();
        return { ok: true };
      },
    },
    messages: {},
  },
});

sendToWebview = (type, payload) => {
  const sender = (rpc.send as unknown as Record<string, (value: unknown) => void>)[type];
  sender?.(payload);
};

// Windows and Linux use the custom in-app title bar, so no native menu is
// installed there. macOS keeps its system menu bar for standard app/edit roles.
if (process.platform === "darwin") {
  ApplicationMenu.setApplicationMenu([
    {
      label: "Cheese",
      submenu: [{ role: "quit" }],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
  ]);
}

windowStateStore = new WindowStateStore(dataDir);
const resolvedWindow = resolveWindowFrame(windowStateStore.load(), Screen.getAllDisplays());
windowTracker = new WindowStateTracker({
  ...resolvedWindow.frame,
  maximized: resolvedWindow.maximized,
});

viewUrls = await getViewUrls();
const window = new BrowserWindow({
  title: "Cheese",
  url: viewUrls.main,
  frame: resolvedWindow.frame,
  // Windows hiddenInset keeps the native resize frame, DWM shadow and
  // WebView2 non-client drag/snap behavior while still hiding the system
  // titlebar. Other platforms keep the fully custom hidden chrome.
  titleBarStyle: process.platform === "win32" ? "hiddenInset" : "hidden",
  rpc,
});
mainWindow = window;

currentPageZoom = service.getPreferences().ui.scale;
try {
  window.setPageZoom(currentPageZoom);
} catch {
  // The renderer remains usable at the webview's default zoom.
}
attachTitleBarOverlay(window);

window.on("move", (event: unknown) => {
  if (!windowStateReady) return;
  const data = (event as { data?: { x?: unknown; y?: unknown } }).data;
  if (!data || typeof data.x !== "number" || typeof data.y !== "number") return;
  let maximized = false;
  try {
    maximized = window.isMaximized();
  } catch {
    // Treat an unreadable maximize state as normal.
  }
  windowTracker?.recordMove({ x: data.x, y: data.y }, maximized);
  scheduleWindowStateSave();
});

window.on("resize", (event: unknown) => {
  if (!windowStateReady) return;
  const data = (event as { data?: { x?: unknown; y?: unknown; width?: unknown; height?: unknown } })
    .data;
  if (!data || typeof data.width !== "number" || typeof data.height !== "number") return;
  let maximized = false;
  try {
    maximized = window.isMaximized();
  } catch {
    // Treat an unreadable maximize state as normal.
  }
  windowTracker?.recordResize(
    {
      ...(typeof data.x === "number" ? { x: data.x } : {}),
      ...(typeof data.y === "number" ? { y: data.y } : {}),
      width: data.width,
      height: data.height,
    },
    maximized,
  );
  scheduleWindowStateSave();
});

window.on("close", () => {
  flushWindowState(false);
  closeLiveViewWindow();
});

// Maximize only after the native window exists; startup resize/move events
// before tracking is ready must not overwrite the saved restored state.
const finishWindowStateInit = () => {
  windowInitTimer = null;
  try {
    const maximized = window.isMaximized();
    windowTracker?.recordMaximized(maximized);
    if (!maximized) windowTracker?.recordResize(window.getFrame(), false);
  } catch {
    // Keep the restored tracker state if the window cannot be queried yet.
  }
  windowStateReady = true;
};

windowInitTimer = setTimeout(() => {
  if (resolvedWindow.maximized) {
    try {
      window.maximize();
    } catch {
      windowTracker?.recordMaximized(false);
    }
    windowInitTimer = setTimeout(finishWindowStateInit, 300);
  } else {
    finishWindowStateInit();
  }
}, 350);

Electrobun.events.on("before-quit", () => {
  flushWindowState(true);
  closeLiveViewWindow();
  void service.dispose();
});
