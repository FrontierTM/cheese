import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

/**
 * Drives the Vite preview in headless Chrome/Edge and saves a screenshot for
 * one named scenario. Usage:
 *   node scripts/preview/capture.mjs <scenario> <output.png> [width] [height]
 * The preview server must already be running on http://127.0.0.1:5199.
 */

const BROWSERS = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
];

const PREVIEW_URL = process.env.PREVIEW_URL ?? "http://localhost:5199";

const scenario = process.argv[2] ?? "monitor";
const outputPath = resolve(process.argv[3] ?? `capture-${scenario}.png`);
const width = Number(process.argv[4] ?? 1400);
const height = Number(process.argv[5] ?? 900);
const scale = Number(process.env.PREVIEW_SCALE ?? 1);

const browserPath = BROWSERS.find((candidate) => existsSync(candidate));
if (!browserPath) {
  console.error("No Chrome or Edge executable found.");
  process.exit(1);
}

const profileDir = mkdtempSync(join(tmpdir(), "cheese-preview-"));
const port = 9300 + Math.floor(Math.random() * 400);
//noinspection DuplicatedCode
const browser = spawn(
  browserPath,
  [
    "--headless=new",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--hide-scrollbars",
    "--force-device-scale-factor=1",
    `--window-size=${width},${height}`,
    "about:blank",
  ],
  { stdio: "ignore" },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForTarget() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await response.json();
      const page = targets.find((target) => target.type === "page");
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {
      // browser still starting
    }
    await sleep(150);
  }
  throw new Error("Timed out waiting for the preview browser target.");
}

const wsUrl = await waitForTarget();
const ws = new WebSocket(wsUrl);
await new Promise((resolveOpen, rejectOpen) => {
  ws.addEventListener("open", resolveOpen, { once: true });
  ws.addEventListener("error", rejectOpen, { once: true });
});

let nextId = 1;
const pending = new Map();
const problems = [];

ws.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
    return;
  }
  if (message.method === "Runtime.exceptionThrown") {
    problems.push(`EXCEPTION: ${message.params.exceptionDetails.text}`);
  }
  if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
    problems.push(
      `CONSOLE ERROR: ${message.params.args.map((arg) => arg.value ?? arg.description).join(" ")}`,
    );
  }
});

function send(method, params = {}) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}

async function evaluate(expression) {
  const result = await send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text);
  }
  return result.result?.value;
}

async function waitForText(text, timeout = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const found = await evaluate(`document.body.innerText.includes(${JSON.stringify(text)})`);
    if (found) return;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for text: ${text}`);
}

async function waitUntil(expression, description, timeout = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await evaluate(expression)) return;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for: ${description}`);
}

async function click(selectorExpression, { optional = false } = {}) {
  const clicked = await evaluate(`(() => {
    const el = ${selectorExpression};
    if (!el) return false;
    el.click();
    return true;
  })()`);
  if (!clicked && !optional) {
    throw new Error(`Could not click: ${selectorExpression}`);
  }
  await sleep(250);
}

const clickText = (text, tag = "*") =>
  `[...document.querySelectorAll(${JSON.stringify(tag)})].find((el) => el.textContent?.trim() === ${JSON.stringify(text)})`;
const clickAria = (label) => `document.querySelector('[aria-label="${label}"]')`;
const clickContains = (selector, text) =>
  `[...document.querySelectorAll(${JSON.stringify(selector)})].find((el) => el.textContent?.includes(${JSON.stringify(text)}))`;

async function load(state) {
  await send("Page.navigate", { url: `${PREVIEW_URL}/?state=${state}` });
  await sleep(800);
}

async function loadLiveView() {
  await send("Page.navigate", { url: `${PREVIEW_URL}/live.html` });
  await sleep(800);
}

await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", {
  width,
  height,
  deviceScaleFactor: scale,
  mobile: false,
});

const clickNav = (label) => click(clickAria(label));
const selectRow = (name) =>
  click(
    `[...document.querySelectorAll('[role="option"]')].find((el) => el.textContent?.includes(${JSON.stringify(name)}))`,
  );
/** Scrolls a virtualized packet row into view before selecting it. */
const selectRowVisible = async (name) => {
  const found = await evaluate(`(() => {
    const el = [...document.querySelectorAll('[role="option"]')].find((row) => row.textContent?.includes(${JSON.stringify(name)}));
    if (!el) return false;
    el.scrollIntoView({ block: "center" });
    return true;
  })()`);
  if (!found) throw new Error(`Could not find row: ${name}`);
  await sleep(350);
  await selectRow(name);
};
const clickTab = (name) =>
  click(
    `[...document.querySelectorAll('[role="tab"]')].find((el) => el.textContent?.trim().startsWith(${JSON.stringify(name)}))`,
  );

const scenarios = {
  async home() {
    await load("home");
    await waitForText("Connection");
  },
  async "home-accounts"() {
    await load("home");
    await waitForText("Connection");
    await click(clickText("Add account", "button"));
    await waitForText("Add an account");
  },
  async "home-accounts-microsoft"() {
    await load("home");
    await waitForText("Connection");
    await click(clickText("Add account", "button"));
    await clickTab("Microsoft account");
    await waitForText("Sign in with your Microsoft account");
  },
  async "home-connection-expanded"() {
    await load("home");
    await waitForText("Connection");
    await click(clickContains("button", "Listen settings"));
    await click(clickContains("button", "Spoof settings"));
    await click(clickContains("button", "Forge FML"));
    await sleep(200);
  },
  async "home-transfer-dialog"() {
    await load("home");
    await waitForText("Connection");
    await click(clickText("Import capture", "button"));
    await waitForText("Export & import");
  },
  async monitor() {
    await load("live");
    await waitForText("Follow tail");
  },
  async "monitor-selected"() {
    await load("live");
    await waitForText("Follow tail");
    await selectRow("map_chunk");
    await waitForText("Minecraft.Wiki");
  },
  async "monitor-chat"() {
    await load("live");
    await waitForText("Follow tail");
    await click(
      `[...document.querySelectorAll('[role="option"]')].find((el) => el.textContent?.includes("player_chat"))`,
    );
    await clickTab("Json");
    await sleep(300);
  },
  async "monitor-json"() {
    await load("live");
    await waitForText("Follow tail");
    await selectRow("map_chunk");
    await waitForText("Minecraft.Wiki");
    await clickTab("Json");
    await sleep(250);
  },
  async "monitor-render"() {
    await load("live");
    await waitForText("Follow tail");
    await selectRow("player_chat");
    await waitForText("Minecraft.Wiki");
    await clickTab("Render");
    await waitForText("Player chat");
    await sleep(450);
  },
  async "monitor-render-outgoing"() {
    await load("live");
    await waitForText("Follow tail");
    await selectRow("chat_message");
    await waitForText("Minecraft.Wiki");
    await clickTab("Render");
    await waitForText("Outgoing chat");
    await sleep(450);
  },
  async "monitor-render-gui"() {
    await load("live");
    await waitForText("Follow tail");
    await selectRowVisible("window_items");
    await waitForText("Minecraft.Wiki");
    await clickTab("Render");
    await waitForText("Container contents");
    await sleep(450);
  },
  async "monitor-render-tab"() {
    await load("live");
    await waitForText("Follow tail");
    await selectRowVisible("player_info");
    await waitForText("Minecraft.Wiki");
    await clickTab("Render");
    await waitForText("Tab list players");
    await sleep(450);
  },
  async "monitor-render-bossbar"() {
    await load("live");
    await waitForText("Follow tail");
    await selectRowVisible("boss_bar");
    await waitForText("Minecraft.Wiki");
    await clickTab("Render");
    await waitForText("Boss bar");
    await sleep(450);
  },
  async "monitor-render-map"() {
    await load("live");
    await waitForText("Follow tail");
    await selectRowVisible("map");
    await waitForText("Minecraft.Wiki");
    await clickTab("Render");
    await waitForText("Map #12");
    await sleep(500);
  },
  async "monitor-render-chunk"() {
    await load("live");
    await waitForText("Follow tail");
    await selectRowVisible("map_chunk");
    await waitForText("Minecraft.Wiki");
    await clickTab("Render");
    await waitForText("Chunk 12, -4");
    await sleep(500);
  },
  async "monitor-render-entity"() {
    await load("live");
    await waitForText("Follow tail");
    await selectRowVisible("spawn_entity");
    await waitForText("Minecraft.Wiki");
    await clickTab("Render");
    await waitForText("Zombie spawned");
    await sleep(500);
  },
  async "monitor-render-fallback"() {
    await load("live");
    await waitForText("Follow tail");
    await selectRow("player_chat");
    await waitForText("Minecraft.Wiki");
    await clickTab("Render");
    await waitForText("Player chat");
    await selectRowVisible("keep_alive");
    await waitForText("Json");
    await sleep(450);
  },
  async "monitor-strings"() {
    await load("live");
    await waitForText("Follow tail");
    await selectRow("player_chat");
    await waitForText("Minecraft.Wiki");
    await clickTab("Strings");
    await sleep(250);
  },
  async "monitor-wiki"() {
    await load("live");
    await waitForText("Follow tail");
    await selectRow("map_chunk");
    await waitForText("Minecraft.Wiki");
    await clickTab("Minecraft.Wiki");
    await sleep(350);
  },
  async "monitor-linked"() {
    await load("live");
    await waitForText("Follow tail");
    await selectRow("map_chunk");
    await waitForText("Minecraft.Wiki");
    await click(clickAria("Show Hex and JSON in a linked split"));
    await sleep(350);
  },
  async "monitor-map-linked"() {
    await load("live");
    await waitForText("Follow tail");
    await selectRowVisible("map_chunk");
    await waitForText("Minecraft.Wiki");
    await click(clickAria("Show Hex and JSON in a linked split"));
    await sleep(400);
  },
  async "monitor-map-json"() {
    await load("live");
    await waitForText("Follow tail");
    await selectRowVisible("map_chunk");
    await waitForText("Minecraft.Wiki");
    await clickTab("Json");
    await sleep(300);
  },
  async "monitor-chat-linked"() {
    await load("live");
    await waitForText("Follow tail");
    await selectRow("player_chat");
    await waitForText("Minecraft.Wiki");
    await click(clickAria("Show Hex and JSON in a linked split"));
    await sleep(400);
  },
  async "monitor-hidden"() {
    await load("live");
    await waitForText("Follow tail");
    await click(clickContains("button", "Hidden"));
    await sleep(200);
  },
  async "monitor-clear"() {
    await load("live");
    await waitForText("Follow tail");
    await click(`document.querySelector('button[title^="Clear 44"]')`);
    await sleep(200);
  },
  async "monitor-invalid"() {
    await load("live");
    await waitForText("Follow tail");
    await click(
      `[...document.querySelectorAll('[role="option"]')].find((el) => el.textContent?.includes("invalid"))`,
    );
    await sleep(400);
  },
  async "monitor-empty"() {
    await load("empty");
    await waitForText("No packets yet");
  },
  async stats() {
    await load("live");
    await waitForText("Follow tail");
    await clickNav("Stats");
    await waitForText("Traffic Stats");
  },
  async entities() {
    await load("live");
    await waitForText("Follow tail");
    await clickNav("Entities");
    await waitForText("Entity breakdown");
  },
  async "entities-players"() {
    await load("live");
    await waitForText("Follow tail");
    await clickNav("Entities");
    await waitForText("Entity breakdown");
    await click(clickContains("button", "Player"));
    await waitForText("Captured players");
  },
  async filters() {
    await load("live");
    await waitForText("Follow tail");
    await clickNav("Filters");
    await waitForText("Saved filters");
  },
  async "filters-advanced"() {
    await load("live");
    await waitForText("Follow tail");
    await clickNav("Filters");
    await waitForText("Saved filters");
    await clickTab("Advanced");
    await sleep(300);
  },
  async "filters-new"() {
    await load("live");
    await waitForText("Follow tail");
    await clickNav("Filters");
    await waitForText("Saved filters");
    await click(clickText("New filter", "button"));
    await sleep(350);
  },
  async "filters-profiles"() {
    await load("live");
    await waitForText("Follow tail");
    await clickNav("Filters");
    await waitForText("Saved filters");
    await click(clickContains("button", "Profiles"));
    await waitForText("Filter profiles");
  },
  async "filters-query-typed"() {
    await load("live");
    await waitForText("Follow tail");
    await clickNav("Filters");
    await waitForText("Saved filters");
    await click(clickText("New filter", "button"));
    await sleep(300);
    await click(clickContains('[role="tab"]', "Query"));
    await sleep(300);
    await evaluate(`document.querySelector("#filter-query")?.focus()`);
    await send("Input.insertText", {
      text: 'packet:/^entity_/c OR size:>16kb -packet:keep_alive strings:"Welcome to"',
    });
    await sleep(350);
  },
  async "filters-query-ref"() {
    await load("live");
    await waitForText("Follow tail");
    await clickNav("Filters");
    await waitForText("Saved filters");
    await click(clickText("Query reference", "button"));
    await waitForText("Query reference");
  },
  async codecs() {
    await load("live");
    await waitForText("Follow tail");
    await clickNav("Codecs");
    await waitForText("Mod codecs");
  },
  async "codecs-builder"() {
    await load("live");
    await waitForText("Follow tail");
    await clickNav("Codecs");
    await waitForText("Mod codecs");
    await click(clickText("New codec", "button"));
    await waitForText("New codec");
    await sleep(250);
  },
  async settings() {
    await load("live");
    await waitForText("Follow tail");
    await clickNav("Settings");
    await waitForText("App preferences");
    await waitForText("MCP live usage");
  },
  async "live-view"() {
    await loadLiveView();
    await waitForText("Live view");
    await waitForText("Stream settings");
    await waitUntil(
      `(() => { const img = document.querySelector('main img'); return Boolean(img && img.complete && img.naturalWidth > 0); })()`,
      "live view frame",
    );
    await sleep(500);
  },
  async "live-view-debug"() {
    await loadLiveView();
    await waitForText("Live view");
    await waitForText("Stream settings");
    await waitUntil(
      `(() => { const img = document.querySelector('main img'); return Boolean(img && img.complete && img.naturalWidth > 0); })()`,
      "live view frame",
    );
    await click(clickAria("Debug overlay"));
    await click(clickAria("Tab list"));
    await sleep(600);
  },
  async "settings-live"() {
    await load("live");
    await waitForText("Follow tail");
    await clickNav("Settings");
    await waitForText("MCP live usage");
    await evaluate(`(() => {
      const now = Date.now();
      window.__previewEmit("mcpUsageChanged", { usage: {
        requests: 65, activeRequests: 0, failedRequests: 1, rejectedRequests: 2,
        lastRequestAt: now, calls: 40, activeCalls: 0, failedCalls: 1, lastCallAt: now,
        byName: {
          "tool:get_overview": { calls: 8, errors: 0, lastCalledAt: now - 6000, lastDurationMs: 4 },
          "tool:get_state": { calls: 8, errors: 0, lastCalledAt: now, lastDurationMs: 6 },
          "tool:search_packets": { calls: 6, errors: 0, lastCalledAt: now - 9000, lastDurationMs: 12 }
        },
        recent: [
          { id: 40, kind: "tool", name: "get_state", status: "ok", startedAt: now - 6, completedAt: now, durationMs: 6, error: null },
          { id: 39, kind: "tool", name: "get_state", status: "ok", startedAt: now - 4000, completedAt: now - 3900, durationMs: 100, error: null },
          { id: 38, kind: "tool", name: "screenshot", status: "ok", startedAt: now - 9000, completedAt: now - 8300, durationMs: 700, error: null }
        ]
      }});
      window.__previewEmit("botsChanged", { snapshot: {
        total: 1, active: 1, ready: 1,
        bots: [{
          label: "Probe", username: "CheeseMcpBot", host: "play.example.com", port: 25565,
          requestedVersion: "1.21.4", version: "1.21.4", auth: "offline", state: "ready",
          connected: true, spawned: true, kicked: false, error: null, authPrompt: null,
          createdAt: now - 42000, connectedAt: now - 41000, spawnedAt: now - 39500, endedAt: null,
          lastActivityAt: now, position: { x: 129.1, y: 72, z: -63.5 }, dimension: "overworld",
          health: 19, food: 14, ping: 38, warnings: []
        }],
        recentActivity: [{
          id: 6, username: "CheeseMcpBot", kind: "action",
          message: "Held forward for 1500 ms", timestamp: now, status: "ok"
        }]
      }});
    })()`);
    await sleep(500);
    await waitForText("Held forward for 1500 ms");
  },
  async "empty-stats"() {
    await load("empty");
    await waitForText("No packets yet");
    await clickNav("Stats");
    await waitForText("No traffic to analyze yet");
  },
  async "empty-entities"() {
    await load("empty");
    await waitForText("No packets yet");
    await clickNav("Entities");
    await waitForText("No entities to analyze yet");
  },
  async "transfer-dialog"() {
    await load("live");
    await waitForText("Follow tail");
    await evaluate(`window.__previewEmit("transferRequested", {
      id: "transfer-1", version: "1.21.4", state: "play",
      host: "lobby.example.net", port: 25565, fromHost: "play.example.com", fromPort: 25565,
      timestamp: Date.now()
    })`);
    await waitForText("Allow transfer to another server?");
  },
  async "error-dialog"() {
    await load("live");
    await waitForText("Follow tail");
    await evaluate(`window.__previewEmit("errorOccurred", { error: {
      code: "start_failed", title: "Couldn't start listening",
      message: "Port 25565 is already in use by another process.",
      hint: "Close the other process or choose a different listen port.",
      context: "RPC method: startListening"
    }})`);
    await waitForText("Something went wrong");
  },
  async "save-dialog"() {
    await load("live");
    await waitForText("Follow tail");
    await selectRow("map_chunk");
    await waitForText("Minecraft.Wiki");
    await click(clickText("Save", "button"));
    await waitForText("Save packet");
  },
  async "monitor-query"() {
    await load("live");
    await waitForText("Follow tail");
    await evaluate(`(() => {
      const input = document.querySelector("#packet-search");
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      input.focus();
      setter.call(input, "packet:*chat* dir:in");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await sleep(450);
  },
  async "monitor-suggest"() {
    await load("live");
    await waitForText("Follow tail");
    await evaluate(`(() => {
      const input = document.querySelector("#packet-search");
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      input.focus();
      setter.call(input, "packet:");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await sleep(350);
  },
  async "export-dialog"() {
    await load("live");
    await waitForText("Follow tail");
    await click(clickAria("Export capture"));
    await waitForText("Export & import");
    await sleep(250);
  },
  async "filters-new-query"() {
    await load("live");
    await waitForText("Follow tail");
    await clickNav("Filters");
    await waitForText("Saved filters");
    await click(clickText("New filter", "button"));
    await click(clickContains('[role="tab"]', "Query"));
    await sleep(300);
  },
  async "monitor-home"() {
    await load("live");
    await waitForText("Follow tail");
    await click(clickAria("Disconnect"));
    await waitForText("Open monitor");
  },
  async "select-open"() {
    await load("home");
    await waitForText("Connection");
    await click(clickText("1.21.4", "button"));
    await sleep(250);
  },
  async toast() {
    await load("live");
    await waitForText("Follow tail");
    await evaluate(
      `window.__previewEmit("filterAlerts", { alerts: [{ filterId: "f-chat", name: "Chat and commands", color: "cheese", alert: "toast", count: 3, samples: ["player_chat", "chat_message"], latestPacketId: 4, timestamp: Date.now() }] })`,
    );
    await sleep(300);
  },
  async "codecs-import"() {
    await load("live");
    await waitForText("Follow tail");
    await clickNav("Codecs");
    await waitForText("Mod codecs");
    await click(clickText("Import codecs", "button"));
    await waitForText("Import codecs");
    await sleep(250);
  },
  async scripts() {
    await load("live");
    await waitForText("Follow tail");
    await clickNav("Scripts");
    await waitForText("Your scripts");
  },
  async "scripts-reference"() {
    await load("live");
    await waitForText("Follow tail");
    await clickNav("Scripts");
    await waitForText("Your scripts");
    await click(clickText("Reference", "button"));
    await waitForText("Scripting reference");
  },
  async "scripts-new"() {
    await load("live");
    await waitForText("Follow tail");
    await clickNav("Scripts");
    await waitForText("Your scripts");
    await click(clickText("New script", "button"));
    await waitForText("Unsaved changes");
  },
  async "scripts-saved"() {
    await load("live");
    await waitForText("Follow tail");
    await clickNav("Scripts");
    await waitForText("Your scripts");
    await click(clickText("New script", "button"));
    await waitForText("Unsaved changes");
    await click(clickText("Save", "button"));
    await waitForText("Script created");
  },
  async intercept() {
    await load("intercept");
    await waitForText("Follow tail");
    await waitForText("Click to edit JSON");
  },
  async "intercept-detail"() {
    await load("intercept");
    await waitForText("Follow tail");
    await click(
      `[...document.querySelectorAll('[role="option"]')].find((el) => el.textContent?.includes("chat_command") && el.textContent?.includes("Paused"))`,
    );
    await waitForText("Paused in the proxy queue");
    await waitForText("Resume");
    await sleep(300);
  },
  async "intercept-settings"() {
    await load("intercept");
    await waitForText("Follow tail");
    await clickNav("Intercept");
    await waitForText("Choose which packets pause for review");
    await waitForText("Pause rules");
  },
  async "intercept-rules"() {
    await load("live");
    await waitForText("Follow tail");
    await clickNav("Intercept");
    await waitForText("Pause rules");
    await click(clickText("New rule", "button"));
    await waitForText("New pause rule");
  },
  async "scripts-save-error"() {
    await load("live");
    await waitForText("Follow tail");
    await clickNav("Scripts");
    await waitForText("Your scripts");
    await click(clickText("New script", "button"));
    await waitForText("Unsaved changes");
    await evaluate(`document.querySelector("#script-source")?.focus()`);
    await send("Input.dispatchKeyEvent", {
      type: "keyDown",
      modifiers: 2,
      key: "a",
      code: "KeyA",
      windowsVirtualKeyCode: 65,
    });
    await send("Input.dispatchKeyEvent", {
      type: "keyUp",
      modifiers: 2,
      key: "a",
      code: "KeyA",
      windowsVirtualKeyCode: 65,
    });
    await send("Input.insertText", { text: "cheese.on('packet.incoming', (event) => {" });
    await sleep(200);
    await click(clickText("Save", "button"));
    await waitForText("Script has a syntax error");
  },
  async "boot-error"() {
    await load("booterror");
    await waitForText("Couldn't open the workbench");
  },
  async splash() {
    await send("Page.navigate", { url: `${PREVIEW_URL}/?state=loading` });
    await sleep(700);
  },
  async "import-dialog"() {
    await load("live");
    await waitForText("Follow tail");
    await click(clickText("Import", "button"));
    await waitForText("Export & import");
  },
};

const run = scenarios[scenario];
if (!run) {
  console.error(`Unknown scenario "${scenario}". Known: ${Object.keys(scenarios).join(", ")}`);
  process.exit(1);
}

try {
  await run();
  await sleep(300);
  const shot = await send("Page.captureScreenshot", { format: "png" });
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, Buffer.from(shot.data, "base64"));
  console.log(`Saved ${outputPath}`);
  if (problems.length > 0) {
    console.log(problems.join("\n"));
  }
} catch (error) {
  console.error(`Scenario failed: ${error.message}`);
  if (problems.length > 0) console.error(problems.join("\n"));
  process.exitCode = 1;
} finally {
  ws.close();
  browser.kill();
  await sleep(200);
  try {
    rmSync(profileDir, { recursive: true, force: true });
  } catch {
    // profile cleanup is best-effort on Windows
  }
}
