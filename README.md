<p align="center">
  <img src="assets/branding/readme-banner.png" alt="Cheese — Packet Workbench" width="900">
</p>

Cheese is a desktop Minecraft: Java Edition proxy and packet workbench. Your Minecraft client connects to Cheese on a local port, Cheese logs in to the real server with the account you picked, forwards the session, and records every packet so you can look at it. It all stays on your machine.

## What it can do

- Proxy one full Java Edition session (login, configuration, play) at a time per window with the offline or Microsoft account you choose.
- Show incoming and outgoing packets in a live list with Hex, JSON, Strings, and Minecraft Wiki views. Hex and JSON views link fields to their bytes.
- Search packets with a query language (`packet:`, `dir:`, `state:`, `json:`, `hex:`, `size:`, and more) and save filters for highlights or alerts.
- Stats page with packet counts, bandwidth, timeline, protocol breakdowns, and largest packets.
- Reveal custom payload contents with built-in codecs or your own field-by-field codecs.
- Script on proxy events in JavaScript: inspect, drop, rewrite, or send packets during the live session from the Scripts page, with a live console, timeouts, and action limits. JavaScript, JSON, and packet search queries are syntax-highlighted in editors and previews.
- Intercept live traffic like a proxy debugger: set pause rules on the Intercept page, see paused and queued packets highlighted at the top of Monitor, then click the paused packet to edit its JSON and Resume or Drop it.
- Export and import captures as `.cheese` files, or export the capture as a ReplayMod `.mcpr` replay.
- Built-in local MCP server (Streamable HTTP) with bearer auth and tools for search, packet inspection, stats, filters, codecs, scripts, interactive interception, proxy control, complete exports, and exclusive Mineflayer bot control.
- Launch Mineflayer bots from MCP and return packet-rendered PNG/JPEG game views with the full HUD — scoreboard, boss bars, chat, action bar, title/subtitle, hotbar, hearts/armor/hunger/air/XP, tab list, potion effects, and open container/inventory menus — without taking a screenshot from a Minecraft client.
- Render every Minecraft entity type from packet state: entity nametags, block/item/text display entities, falling blocks, primed TNT, dropped items, projectiles, velocity/fuse-driven physics poses, boats, minecarts, item frames, paintings, and Bedrock mob/player models (with visible proxy bodies when the optional asset pack is absent).
- Optional settings for the MCP port/token, transfer redirects, chat signing, interface scale, and file logging.

## Screenshots

The packet page with a captured `map_chunk` packet open in Hex:

![Packet monitor with Hex view](assets/screenshots/monitor-hex.png)

Hex and JSON side by side, with fields linked to their bytes:

![Linked Hex and JSON split view](assets/screenshots/monitor-linked-split.png)

JSON view of a `player_chat` packet:

![Packet monitor with JSON view](assets/screenshots/monitor-json.png)

## Running it

Download the latest build from the [Releases](https://github.com/FrontierTM/cheese/releases) page and open it. Windows is the main target right now; macOS and Linux builds are configured too.

To run from source you need Node, pnpm, Bun, and Hutch:

```sh
pnpm install
hutch install
pnpm start
```

Other commands:

```sh
pnpm dev          # run with reload on main-process changes
pnpm build        # make a release package
pnpm typecheck
pnpm lint
pnpm test
```

## Using it

1. On the Home screen, add an account. Offline accounts just need a username; Microsoft accounts use a device code.
2. Set the target server and port, pick your Minecraft version, and leave the listen address at `127.0.0.1:25565` unless you need something else.
3. Press **Start listening**, then join your local address from Minecraft.
4. Watch packets in Monitor. Click one to inspect it, search or filter the list, or switch to Stats, Entities, Filters, Codecs, Scripts, Intercept, and Settings from the bar at the top.
5. Press **Disconnect** when you are done. Packets stay in memory until the app closes, and you can reopen them from the Home screen.

Some search examples:

```
packet:map_chunk
dir:in state:play
channel:minecraft:brand
json:"health"
size:>16kb
```

## Scripting

The **Scripts** page runs event-driven JavaScript inside the main process. Write a handler for session or packet events, save it, and enable it; it runs on the next matching event without restarting the proxy.

```js
cheese.on("session.start", (event) => {
  console.log("Session connected (" + event.version + ")");
});

cheese.on("packet.incoming", (event) => {
  if (event.name === "keep_alive") return false; // drop it
});

cheese.on("packet.outgoing", (event) => {
  if (event.name !== "chat_command") return;
  console.log("Command:", event.data.command);
});

cheese.on("session.end", (event) => {
  console.log("Session ended after " + event.durationMs + " ms");
});
```

To rewrite a packet, change its decoded fields and call `event.modify()`; Cheese re-encodes the packet and forwards it. Outgoing signed chat packets are signed by Cheese before scripts see them, so changing them without matching signatures may be rejected by strict servers.

Scripts are classic CommonJS-style JavaScript with full Node.js support: `require()` loads built-ins (`node:fs`, `node:path`, `node:child_process`, …), helper files relative to the app-data `scripts/` folder, and installed packages. Top-level `import` syntax is not supported; use `require()`. `process`, `Buffer`, `fetch`, `URL`, `crypto`, and other Node/Web globals are available, and `__filename`/`__dirname` point inside that scripts folder.

```js
const fs = require("node:fs");
const path = require("node:path");

cheese.on("session.start", (event) => {
  fs.appendFileSync(path.join(__dirname, "sessions.log"), "session started (" + event.version + ")\n");
});
```

Scripts run with the same OS permissions as Cheese, so there is no security sandbox: only enable scripts you trust.

Events: `packet`, `packet.incoming` (server to client), `packet.outgoing` (client to server), `session.start`, and `session.end`. Packet events expose decoded `data`, `rawHex`, `name`, `state`, `version`, and helpers `drop()`, `modify()`, and `setData()`. Returning `false` from a packet handler also drops the packet. Dropped packets are not forwarded or captured; rewritten packets are captured with `proxy_rewritten · script_rewritten` provenance, and packets sent by scripts are captured as `proxy_generated · script_sent`.

The API also includes `cheese.sendToServer(name, data, options?)`, `cheese.sendToClient(name, data, options?)`, `cheese.session()`, `cheese.proxyState()`, `console.log/info/warn/error/debug`, and `setTimeout`/`setInterval`/`setImmediate`/`queueMicrotask` (timers and immediates are cleared on reload or disable). Each event’s synchronous portion and timer callbacks get a 50 ms budget, top-level code gets 250 ms, and each event allows up to 16 sent packets and 20 log lines. Packet decisions (drop, modify, returned `false`) must happen synchronously before the first `await`; async work and Node callbacks continue after the handler returns, outside the budget, so handle their errors. Up to 32 scripts can be stored; the console keeps the last 250 lines. Sync errors and timeouts leave the affected packet unchanged and mark the script as errored until it is saved or re-enabled. Scripts can send during login, configuration, and play in the peer's current protocol state.

## Intercept

The **Intercept** page is the setup screen for interception: turn interception on or off and manage the pause rules. Intercepted packets are not shown there — they appear at the top of **Monitor** in amber and are edited in Monitor's detail panel. Interception is off until you turn on **Intercept on** on the Intercept page. Rules and the enable toggle are saved in `intercept.json` in the app-data folder; the queue itself lives in memory for the current session.

- **Pause rules**: each rule has an enabled switch, direction (`both`, `incoming`, `outgoing`), protocol state (`any` or one state), and comma- or newline-separated packet-name globs (`*` matches any run, `?` matches one character, case-insensitive). A fresh install starts with an `All packets` rule enabled — narrow or disable it before turning interception on if you only want to pause specific traffic.
- **Held packets in Monitor**: the paused head and every queued packet are pinned at the top of the Monitor list with amber `Paused` / `Queued` styling and in queue order. They ignore search, direction, and hidden-type filters so the paused packet cannot disappear while it blocks the session, and Monitor opens to the packet list when a new packet pauses. Captured traffic continues below them.
- **Editing and Resume**: click a `Paused` row in Monitor to open its detail panel. The decoded packet data opens in an editable JSON editor; **Resume** (or Ctrl+Enter) forwards the edited packet, and **Drop** discards it. While the paused packet is unresolved, `Queued` rows only show their metadata and wait behind it. Resuming or dropping releases the packets behind it in arrival order until the next rule match pauses. Turning interception off forwards all held packets unchanged, and ending the session drops whatever is still held. The queue holds up to 2,000 packets.
- **JSON editing**: 64-bit integers and byte fields keep their exact types through `$cheese` tags: `{ "$cheese": "bigint", "v": "123" }` and `{ "$cheese": "bytes", "v": "0a0b" }`. You can also type plain integer numbers/strings in fields that were originally BigInt/Long and hex strings in byte fields; those are converted before encoding. Resuming unchanged JSON forwards the original wire bytes without re-encoding. Invalid JSON or a codec error keeps the packet paused and shows the reason.

Interception gates normal relayed traffic (configuration and play, plus relayed status/login packets). Packets Cheese generates internally — handshake, encryption, compression, login success, transfer redirects, chat-session updates, script-sent packets, and explicit resends — bypass the queue. Outgoing signed chat and commands are signed before interception, so editing them may fail signature checks on strict servers. For event-driven automation outside interactive interception, use the JavaScript engine on the **Scripts** page.

## MCP server

Cheese can expose its live workspace to MCP clients through a built-in Streamable HTTP server. It is off by default. Open **Settings → MCP server**, enable it, and configure the loopback port (default `3847`) and bearer auth token. The endpoint is `http://127.0.0.1:<port>/mcp`; every request must send `Authorization: Bearer <token>`. **Copy client config** gives a ready-to-paste generic configuration:

```json
{
  "mcpServers": {
    "cheese": {
      "type": "http",
      "url": "http://127.0.0.1:3847/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

The server binds to `127.0.0.1` only, validates the `Host`/`Origin` headers, requires the bearer token, and uses the latest [`@modelcontextprotocol/server`](https://www.npmjs.com/package/@modelcontextprotocol/server) v2 SDK. Changing the port or token restarts the listener; regenerating the token immediately revokes clients using the old token. MCP tools intentionally cannot edit the MCP server settings, so a tool call cannot cut off its own connection.

MCP usage and bot activity stay live in the UI: the title bar shows clickable MCP and Bots indicators while the server is running or bots exist, and **Settings** opens live **MCP live usage** and **Bots** cards with request/call totals, most-used tools, in-progress and recent calls, bot state/vitals, and recent bot actions. These update as requests, tool calls, bot state changes, and actions happen — no refresh needed.

Available tools (annotated read-only or destructive where appropriate):

- **Workspace & control**: `get_overview`, `get_catalog`, `get_proxy_state`, `get_log_status`, `get_settings`, `update_settings`, `get_preferences`, `update_preferences`, `list_accounts`, `add_offline_account`, `delete_account`, Microsoft device-code sign-in tools, `start_listening`, `stop_listening`, `list_pending_transfers`, `respond_transfer`, `resend_packet`, `get_packet_types`.
- **Search & packets**: `get_search_syntax`, `search_packets`, `list_packets`, `get_stats`, `get_packet`, `get_packet_detail`, `get_packet_previews`, `get_packet_json`, `get_packet_hex`, `get_packet_field_map`, `get_packet_wiki`, `get_packet_matches`, `delete_packet`, `clear_packets`, `save_packet`, `import_capture`.
- **Filters, profiles & codecs**: `get_filter_config`, `evaluate_filters`, `create_filter`, `update_filter`, `delete_filter`, `set_filter_enabled`, `import_filters`, `save_recent_searches`, hidden packet type tools, capture detail level tools, filter profile tools, `list_codecs`, `import_codecs`, `save_codec`, `delete_codec`, `set_codec_enabled`.
- **Scripts**: `get_script_api_reference`, `list_scripts`, `get_script`, `save_script`, `delete_script`, `set_script_enabled`, `get_script_logs`, `clear_script_logs`. `save_script` compile-checks the source, keeps a script disabled by default when creating it, and reloads it when it is enabled. Scripts have full Node.js access and `set_script_enabled` can start or stop scripts that modify live traffic, so use it deliberately.
- **Intercept**: `get_intercept_snapshot` (settings, pause rules, held queue metadata, paused id), `set_intercept_enabled`, `save_intercept_rule`, `delete_intercept_rule`, `set_intercept_rule_enabled`, `get_intercept_packet` (paused packet JSON/rawHex), `resume_intercept_packet` (forward original bytes or edited `dataJson`), and `drop_intercept_packet`. Enabling interception can freeze a live session until paused packets are resolved; disabling it releases all held packets unchanged. `dataJson` uses the same lossless `$cheese` BigInt/bytes tags as the Monitor JSON editor.
- **Bots & rendering**: `launch_bot` (launch an offline or saved-account Mineflayer bot), `list_bots`, `get_bot_state`, `get_bot_hud`, `get_bot_render_info`, `install_bot_render_assets`, `disconnect_bot`, `bot_chat`, `bot_look`, `bot_control`, `bot_walk_to` (A* pathfinding to coordinates), `bot_follow` (follow a player or entity), `bot_stop`, `bot_click_slot`, `bot_close_window`, `bot_screenshot` (returns a PNG/JPEG MCP image with the world plus in-game HUD), and `bot_panorama` (wide multi-face world render).
- **Exports**: `export_capture` (`.cheese` or ReplayMod `.mcpr`), `export_packets` (JSON, JSONL, or CSV with optional query scope), `export_stats`, `export_filters`, `export_codecs`, `export_text_file`, and `export_everything`.

`export_everything` writes a timestamped `cheese-everything-<timestamp>/` folder containing the `.cheese` capture, a `.mcpr` replay when the capture is eligible, full `packets.jsonl` (decoded data and raw hex), `stats.json`/`stats.md`, importable `filters.json` and `codecs.json` plus `filter-config.json`, `scripts.json` (saved scripts and source), `settings.json`, redacted `preferences.json` (MCP token blanked) and `accounts.json` (auth cache keys stripped), `catalog.json`, `packet-types.json` for captured versions, log files, and a `manifest.json` with every file and size.

MCP also exposes resources (`cheese://overview`, `cheese://filters`, `cheese://codecs`, `cheese://scripts`, `cheese://script-api`, `cheese://intercept`, `cheese://stats`, `cheese://search-syntax`, `cheese://bots`) and prompts (`analyze_capture`, `find_and_export`, `write_script`, `monitor_bot`). `cheese://intercept` includes the live queue and the paused packet's editable JSON when one is paused. The auth token is stored in `preferences.json`; exports deliberately redact it.

## Bots and packet-rendered screenshots

The embedded MCP server allows one active Mineflayer bot per Cheese window. Call `launch_bot` with the server `host`, `port`, and an offline `username` (or a saved `accountId`; cached Microsoft sign-ins are reused without exposing tokens). By default it waits for spawn, then returns the bot id. A second launch is refused with `bot_already_running` until the current bot is disconnected; launching after a terminal bot replaces that retained session. Active bots and their actions stream live to the title bar indicator and Settings' **Bots** card.

- **Inspect**: `list_bots`, `get_bot_state` (position, vitals, nearby entities, controls, renderer status), and `get_bot_hud` (health, armor, hunger, air, XP, hotbar/offhand, boss bars, scoreboards, chat, action bar, title/subtitle, tab list, open menu, effects).
- **Move**: `bot_walk_to` uses Mineflayer pathfinding (A*) to route around obstacles, climb steps, jump gaps, swim, sprint, and optionally dig with `allow_dig: true` (off by default so it does not break server blocks). It waits for arrival by default with `timeout_ms`, or returns immediately with `wait: false`. `bot_follow` dynamically follows a player or entity id, `bot_stop` cancels navigation and clears controls, and `get_bot_state` exposes the live `navigation` status (walking/following/arrived/stopped/error, path status, distance). Manual `bot_control` and `bot_walk_to`/`bot_follow` stop any active navigation first.
- **Act**: `bot_chat` (chat, `/commands`, or `whisper_to`), `bot_look` (yaw/pitch or `look_at` coordinates), `bot_control` (hold/release `forward`, `back`, `left`, `right`, `jump`, `sneak`, `sprint`, optionally for a duration), `bot_click_slot`, `bot_close_window`, and `disconnect_bot`.
- **See**: `bot_screenshot` renders the bot's current view from its packet-derived prismarine world with the `mineflayer-headless-render` software rasterizer, overlays the HUD with `cheese-pixel-hud`, and returns the PNG or JPEG directly in the MCP result's `image` content block plus JSON metadata. No Minecraft client screenshot, GPU, WebGL, or native canvas is involved. Set `save: true` to also write the image to Downloads/Cheese (or an absolute `directory`). `include_hud: false` returns the world only; `hud` toggles individual surfaces such as chat, scoreboard, menus, tab list (`showTabList`), or the debug panel; `nametags` selects `vanilla` (players and custom-name-visible entities), `all` (label every entity), or `off`.
- **Panorama**: `bot_panorama` renders 2–8 horizontal faces (default 4 across 360° starting north) into one wide image using the same world state, entities, and nametags.
- **Entities**: every entity in `bot.entities` renders — Bedrock mobs/players when the optional Mojang `bedrock-samples` pack is installed, dedicated packet renderers for `block_display`, `item_display`, `text_display`, `falling_block`, TNT, dropped items, arrows/tridents, fireballs, orbs, boats, minecarts, item frames, paintings, fangs, crystals, lightning, clouds, and visible proxy bodies for anything without a model (including newer/unknown entity types). Entity metadata drives nametags (`custom_name`/`custom_name_visible`, player names, sneaking rules, MOTD colors, occlusion), display transforms/content, falling-block/TNT block states, and physics-driven poses (velocity-aligned projectiles, spinning dropped blocks, bobbing items/orbs, TNT fuse swell/flash). Call `install_bot_render_assets` (about a few MB via git sparse checkout) or set `BEDROCK_SAMPLES_PATH` for real player/mob models; without it, those render as simplified proxy bodies while all custom entity renderers, nametags, and HUD still work, and the result reports `entities.reason: "asset_pack_missing"` plus `proxies`/`rendered`/`nametags`/`displayEntities`/`physicsEntities`/`textDisplays` counts. `get_bot_render_info` lists the renderers and asset status.

Bot versions follow Mineflayer's tested versions (1.8.8–26.1 in mineflayer 4.39.1); the default is the configured proxy version when supported, otherwise `1.21.4`. The renderer uses the Java 1.21.4 block/item asset set for every bot version. See [docs/bot-rendering.md](docs/bot-rendering.md) for the library comparison (prismarine-viewer, mineflayer-headless-render, mine-photo, mineflayer-panorama), HUD coverage, and architecture.

## Things to know

- Each Cheese window handles one Minecraft session at a time. A second client connection is refused while the active session is connected.
- The local listener does not authenticate or encrypt your Minecraft client. Keep it on `127.0.0.1` unless you know what you are doing.
- Filters, hidden packet types, and stats only observe traffic. Only enabled scripts, active interception, and packets you explicitly resend can drop, edit, or inject traffic; disabled scripts never run and interception off never holds traffic. Scripts have full Node.js access as your user, so only enable code you trust. See [Scripting](#scripting) and [Intercept](#intercept) for the APIs and limits.
- Supported versions run from 1.7 through 26.4.1 (whatever the bundled protocol data covers). Bedrock and classic 0.30c are not supported.
- Captures are capped at 10,000 packets / 64 MiB in memory. Nothing is written to disk unless you save or export, or turn logging on.
- Exports can contain decrypted chat and player data. Logging and the MCP server are off by default; the MCP server can modify live app state when a write tool is called.
- No telemetry. Microsoft tokens never leave the main process.

## Project layout

```
src/main/      Bun/Electrobun process: proxy, accounts, capture, search, filters, codecs, scripts, intercept, bots, storage, MCP server
src/renderer/  React UI
src/shared/    Shared types, validation, parsers, and protocol helpers
assets/        Branding and app icons
docs/          Design notes, including bot rendering research
scripts/       Protocol generation, brand assets, release helpers
tests/         Tests
```

Version numbers live in `package.json`. Pushing a `v*` tag starts the release workflow, which checks the tag against `package.json` and builds packages for Windows, Linux, and macOS.

## License

MIT — see [LICENSE](LICENSE). Cheese is not affiliated with Mojang or Microsoft.
