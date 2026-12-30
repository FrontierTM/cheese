import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * Records the README demo GIF by driving the Vite preview in headless
 * Chrome/Edge, painting a soft cursor overlay, capturing frames, and encoding
 * them with ffmpeg. Usage:
 *   node scripts/preview/record-demo.mjs <output.gif> [width] [height]
 * The preview server must already be running on http://localhost:5199.
 */

const BROWSERS = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
];
const PREVIEW_URL = process.env.PREVIEW_URL ?? "http://localhost:5199";
const FFMPEG = process.env.FFMPEG_PATH ?? "ffmpeg";

const outputPath = resolve(process.argv[2] ?? "demo.gif");
const width = Number(process.argv[3] ?? 1400);
const height = Number(process.argv[4] ?? 900);
const gifWidth = Number(process.env.GIF_WIDTH ?? 1100);
const gifFps = Number(process.env.GIF_FPS ?? 12);

const browserPath = BROWSERS.find((candidate) => existsSync(candidate));
if (!browserPath) {
  console.error("No Chrome or Edge executable found.");
  process.exit(1);
}

const workDir = mkdtempSync(join(tmpdir(), "cheese-demo-"));
const profileDir = join(workDir, "profile");
const framesDir = join(workDir, "frames");
mkdirSync(profileDir, { recursive: true });
mkdirSync(framesDir, { recursive: true });

const port = 9700 + Math.floor(Math.random() * 200);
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

async function waitForText(text, timeout = 10000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const found = await evaluate(`document.body.innerText.includes(${JSON.stringify(text)})`);
    if (found) return;
    await sleep(80);
  }
  throw new Error(`Timed out waiting for text: ${text}`);
}

async function waitUntil(expression, description, timeout = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await evaluate(expression)) return;
    await sleep(80);
  }
  throw new Error(`Timed out waiting for: ${description}`);
}

/* ---------------------------------------------------------------- cursor -- */

const CURSOR_SETUP = `(() => {
  if (window["__demoCursor"]) return;
  const style = document.createElement("style");
  style.textContent = \`
    #__demo_cursor {
      position: fixed; left: 0; top: 0; z-index: 2147483647; pointer-events: none;
      width: 24px; height: 24px; will-change: transform;
      filter: drop-shadow(0 2px 3px rgba(0, 0, 0, 0.5));
    }
    #__demo_cursor svg {
      display: block; width: 100%; height: 100%;
      transform-origin: 4px 3px; transition: transform 90ms ease;
    }
    #__demo_cursor.is-down svg { transform: scale(0.86); }
    .__demo_ripple {
      position: fixed; z-index: 2147483646; pointer-events: none;
      width: 14px; height: 14px; margin: -7px 0 0 -7px; border-radius: 999px;
      border: 2px solid rgba(255, 171, 64, 0.95); background: rgba(255, 171, 64, 0.16);
      animation: __demo_ripple 430ms ease-out forwards;
    }
    @keyframes __demo_ripple {
      from { transform: scale(0.45); opacity: 1; }
      to { transform: scale(2.7); opacity: 0; }
    }
  \`;
  document.head.appendChild(style);

  const cursor = document.createElement("div");
  cursor.id = "__demo_cursor";
  cursor.innerHTML = '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M4 2.8 L19.4 12.6 L11.9 13.8 L15.5 20.3 L12.6 21.9 L9 15.3 L4.4 19.2 Z" fill="#fff" stroke="#14161a" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  document.body.appendChild(cursor);

  const state = { x: -100, y: -100, down: false };
  const place = () => {
    cursor.style.transform = "translate(" + (state.x - 4) + "px, " + (state.y - 3) + "px)";
    cursor.classList.toggle("is-down", state.down);
  };
  window.__demoCursor = state;
  window.__demoCursorPlace = (x, y) => { state.x = x; state.y = y; place(); };
  window.__demoCursorDown = (down) => { state.down = down; place(); };
  window.__demoCursorMove = (x, y, ms) => new Promise((resolveMove) => {
    const sx = state.x, sy = state.y;
    const started = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - started) / Math.max(1, ms));
      const eased = 1 - Math.pow(1 - t, 3);
      state.x = sx + (x - sx) * eased;
      state.y = sy + (y - sy) * eased;
      place();
      if (t < 1) requestAnimationFrame(step);
      else resolveMove();
    };
    requestAnimationFrame(step);
  });
  window.__demoRipple = (x, y) => {
    const ripple = document.createElement("span");
    ripple.className = "__demo_ripple";
    ripple.style.left = x + "px";
    ripple.style.top = y + "px";
    document.body.appendChild(ripple);
    setTimeout(() => ripple.remove(), 520);
  };
})()`;

async function installCursor(x, y) {
  await evaluate(CURSOR_SETUP);
  await evaluate(`window.__demoCursorPlace(${x}, ${y})`);
}

function findTargetRect(expression) {
  return evaluate(`(() => {
    const el = ${expression};
    if (!el) return null;
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
    const rect = el.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  })()`);
}

function requireRect(rect, message) {
  if (!rect) throw new Error(message);
  return rect;
}

const byText = (tag, text) =>
  `[...document.querySelectorAll(${JSON.stringify(tag)})].find((el) => el.textContent?.trim() === ${JSON.stringify(text)})`;
const byContains = (selector, text) =>
  `[...document.querySelectorAll(${JSON.stringify(selector)})].find((el) => el.textContent?.includes(${JSON.stringify(text)}))`;
const byAria = (label) => `document.querySelector('[aria-label="${label}"]')`;
const byTab = (label) =>
  `[...document.querySelectorAll('[role="tab"]')].find((el) => el.textContent?.trim().startsWith(${JSON.stringify(label)}))`;

/** Moves the visible cursor to an element, optionally presses the real mouse. */
async function pointAt(expression, { moveMs = 300, dy = 0, dx = 0, fx = 0.5, fy = 0.5 } = {}) {
  const rect = await findTargetRect(expression);
  if (!rect) throw new Error(`Target not found: ${expression}`);
  const x = Math.round(rect.x + rect.width * fx + dx);
  const y = Math.round(rect.y + rect.height * fy + dy);
  await evaluate(`window.__demoCursorMove(${x}, ${y}, ${moveMs})`);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await sleep(90);
  return { x, y };
}

async function clickAt(x, y) {
  await evaluate(`window.__demoCursorDown(true); window.__demoRipple(${x}, ${y})`);
  await send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x,
    y,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  await sleep(65);
  await send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x,
    y,
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
  await evaluate("window.__demoCursorDown(false)");
}

async function clickTarget(expression, options) {
  const point = await pointAt(expression, options);
  await clickAt(point.x, point.y);
}

/** Clicks a range input at a fraction of its track width. */
async function clickRangeAt(selector, fraction, { moveMs = 380 } = {}) {
  const rect = requireRect(await findTargetRect(selector), `Range not found: ${selector}`);
  const x = Math.round(rect.x + rect.width * fraction);
  const y = Math.round(rect.y + rect.height / 2);
  await evaluate(`window.__demoCursorMove(${x}, ${y}, ${moveMs})`);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await sleep(90);
  await clickAt(x, y);
}

/* --------------------------------------------------------------- recorder -- */

const takes = [];
let activeFrames = null;

function startTake(name) {
  const frames = { name, dir: join(framesDir, name), files: [], times: [] };
  mkdirSync(frames.dir, { recursive: true });
  activeFrames = frames;
  const startedAt = Date.now();
  frames.startedAt = startedAt;
  frames.promise = (async () => {
    let index = 0;
    let nextAt = startedAt;
    while (activeFrames === frames) {
      const shot = await send("Page.captureScreenshot", { format: "png" });
      const file = join(frames.dir, `frame-${String(index).padStart(4, "0")}.png`);
      writeFileSync(file, Buffer.from(shot.data, "base64"));
      frames.files.push(file);
      frames.times.push(Date.now() - startedAt);
      index += 1;
      nextAt += 95;
      const wait = nextAt - Date.now();
      if (wait > 0) await sleep(wait);
    }
  })();
  return frames;
}

async function stopTake() {
  const frames = activeFrames;
  if (!frames) return;
  await sleep(110);
  activeFrames = null;
  await frames.promise;
  frames.endedAt = Date.now();
  frames.durationMs = frames.endedAt - frames.startedAt;
  takes.push(frames);
  console.log(`take ${frames.name}: ${frames.files.length} frames, ${frames.durationMs} ms`);
}

/* ----------------------------------------------------------------- takes -- */

await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", {
  width,
  height,
  deviceScaleFactor: 1,
  mobile: false,
});

try {
  // Take 1 — Home setup screen.
  await send("Page.navigate", { url: `${PREVIEW_URL}/?state=home` });
  await sleep(800);
  await waitForText("Connection");
  await waitForText("Start listening");
  await sleep(900);
  await installCursor(1060, 760);
  startTake("home");
  await sleep(300);
  const listenButton = byText("button", "Start listening");
  await pointAt(listenButton, { moveMs: 380, fx: 0.9, fy: 0.8 });
  await sleep(700);
  await stopTake();

  // Take 2 — interactive tour: intercept, inspect, script, settings.
  await send("Page.navigate", { url: `${PREVIEW_URL}/?state=intercept` });
  await sleep(800);
  await waitForText("Follow tail");
  await waitForText("Click to edit JSON");
  await sleep(900);
  await installCursor(690, 520);
  startTake("tour");

  // Paused chat_command row pinned at the top of Monitor.
  await sleep(450);
  const pausedRow = byContains('[role="option"]', "Click to edit JSON");
  await pointAt(pausedRow, { moveMs: 320, dx: -70, dy: -6 });
  const pausedRect = requireRect(await findTargetRect(pausedRow), "Paused row missing");
  await clickAt(Math.round(pausedRect.x + pausedRect.width * 0.42), Math.round(pausedRect.y + 24));
  await waitForText("Paused in the proxy queue");
  await sleep(1000);

  // Resume it: the next queued chat packet becomes the new paused head.
  await clickTarget(byText("button", "Resume"), { moveMs: 360 });
  await waitUntil(
    `(() => {
      const row = [...document.querySelectorAll('[role="option"]')].find((el) => el.textContent?.includes("Click to edit JSON"));
      return !row || !row.textContent?.includes("chat_command");
    })()`,
    "next paused packet",
  );
  await sleep(850);

  // Inspect a normal player_chat packet below the held rows.
  const chatRow = `[...document.querySelectorAll('[role="option"]')].find((el) => el.textContent?.includes("player_chat") && !el.textContent?.includes("Click to edit JSON") && !el.textContent?.includes("Waiting behind") && !el.textContent?.includes("Queued") && !el.textContent?.includes("Paused"))`;
  const chatRect = requireRect(await findTargetRect(chatRow), "player_chat row missing");
  const chatX = Math.round(chatRect.x + 210);
  const chatY = Math.round(chatRect.y + chatRect.height * 0.5);
  await evaluate(`window.__demoCursorMove(${chatX}, ${chatY}, 330)`);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: chatX, y: chatY });
  await sleep(110);
  await clickAt(chatX, chatY);
  await waitForText("Minecraft.Wiki");
  await sleep(650);

  // JSON view.
  await clickTarget(byTab("Json"), { moveMs: 280 });
  await sleep(850);

  // Linked Hex + JSON split.
  await clickTarget(byAria("Show Hex and JSON in a linked split"), { moveMs: 300, dx: -10 });
  await waitForText("Linked split");
  await sleep(1500);

  // Scripts page.
  await clickTarget(byAria("Scripts"), { moveMs: 320 });
  await waitForText("Your scripts");
  await sleep(1150);
  await pointAt('document.querySelector(".cm-content")', { moveMs: 300, dx: 90, dy: 40 }).catch(
    () => {},
  );
  await sleep(700);

  // Settings page with live MCP and bot activity (refresh the preview feed so
  // the recent calls and bot actions carry current timestamps).
  await clickTarget(byAria("Settings"), { moveMs: 320 });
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
  await evaluate("window.__demoCursorMove(1010, 470, 450)");
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1010, y: 470 });
  await sleep(950);

  // Open the live view window from the Settings card.
  await clickTarget(byText("button", "Open live view"), { moveMs: 420 });
  await sleep(600);

  await stopTake();

  // Take 3 — live view window: stream, frame rate, overlays, pause/resume.
  await send("Page.navigate", { url: `${PREVIEW_URL}/live.html` });
  await sleep(800);
  await waitForText("Live view");
  await waitForText("Stream settings");
  await waitUntil(
    `(() => {
      const img = document.querySelector('main img');
      return Boolean(img && img.complete && img.naturalWidth > 0);
    })()`,
    "live view frame",
  );
  await sleep(900);
  await installCursor(670, 545);
  startTake("live");
  await sleep(700);

  // Raise frame rate from 8 to 15 fps.
  await clickRangeAt('document.querySelector("#live-fps")', 14 / 29);
  await sleep(850);

  // Turn on the tab list and debug overlays.
  await clickTarget(byAria("Tab list"), { moveMs: 460 });
  await sleep(750);
  await clickTarget(byAria("Debug overlay"), { moveMs: 300 });
  await sleep(900);

  // Pause the stream, then resume live rendering.
  await clickTarget(byText("button", "Pause"), { moveMs: 520 });
  await waitForText("Paused — showing last frame");
  await sleep(650);
  await clickTarget(byText("button", "Resume"), { moveMs: 280 });
  await sleep(500);
  await evaluate("window.__demoCursorMove(810, 600, 420)");
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 810, y: 600 });
  await sleep(900);

  await stopTake();

  if (problems.length > 0) console.log(problems.join("\n"));
} catch (error) {
  console.error(`Recording failed: ${error.message}`);
  if (problems.length > 0) console.error(problems.join("\n"));
  if (activeFrames) await stopTake().catch(() => {});
  process.exitCode = 1;
} finally {
  ws.close();
  browser.kill();
  await sleep(250);
}

/* ---------------------------------------------------------------- encode -- */

if (takes.length > 0 && process.exitCode !== 1) {
  const clips = [];
  for (const take of takes) {
    const concatFile = join(workDir, `${take.name}.txt`);
    const lines = [];
    for (let index = 0; index < take.files.length; index += 1) {
      const current = take.times[index] ?? 0;
      const next = take.times[index + 1] ?? take.durationMs;
      const duration = Math.max(0.02, (next - current) / 1000);
      lines.push(`file '${take.files[index].replace(/\\/g, "/")}'`);
      lines.push(`duration ${duration.toFixed(3)}`);
    }
    const last = take.files[take.files.length - 1];
    lines.push(`file '${last.replace(/\\/g, "/")}'`);
    writeFileSync(concatFile, lines.join("\n"));

    const clipPath = join(workDir, `${take.name}.mp4`);
    const clip = spawnSync(
      FFMPEG,
      [
        "-y",
        "-loglevel",
        "error",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        concatFile,
        "-vf",
        "fps=30,format=yuv420p",
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        "14",
        clipPath,
      ],
      { encoding: "utf8" },
    );
    if (clip.status !== 0) {
      console.error(clip.stderr);
      throw new Error(`ffmpeg failed encoding ${take.name}`);
    }
    clips.push({ path: clipPath, duration: take.durationMs / 1000 });
  }

  const filter = [];
  const inputs = [];
  for (const clip of clips) inputs.push("-i", clip.path);

  let videoLabel = "[0:v]";
  let totalDuration = clips[0].duration;
  for (let index = 1; index < clips.length; index += 1) {
    const fade = 0.32;
    const offset = Math.max(0, totalDuration - fade);
    const nextLabel = `[v${index}]`;
    filter.push(
      `${videoLabel}[${index}:v]xfade=transition=fade:duration=${fade}:offset=${offset.toFixed(3)}${nextLabel}`,
    );
    videoLabel = nextLabel;
    totalDuration = totalDuration - fade + clips[index].duration;
  }
  filter.push(
    `${videoLabel}fps=${gifFps},scale=${gifWidth}:-2:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=160:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle[out]`,
  );

  mkdirSync(resolve(outputPath, ".."), { recursive: true });
  const encode = spawnSync(
    FFMPEG,
    [
      "-y",
      "-loglevel",
      "error",
      ...inputs,
      "-filter_complex",
      filter.join(";"),
      "-map",
      "[out]",
      "-loop",
      "0",
      outputPath,
    ],
    { encoding: "utf8" },
  );
  if (encode.status !== 0) {
    console.error(encode.stderr);
    throw new Error("ffmpeg failed encoding the GIF");
  }
  console.log(`Saved ${outputPath} (${(totalDuration).toFixed(2)}s)`);
}

try {
  rmSync(workDir, { recursive: true, force: true });
} catch {
  // temp cleanup is best-effort on Windows
}
