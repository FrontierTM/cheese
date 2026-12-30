<p align="center">
  <img src="assets/branding/readme-banner.png" alt="Cheese — Packet Workbench" width="900">
</p>

Cheese is a desktop proxy and packet workbench for Minecraft: Java Edition. Your client connects to Cheese on a local port, Cheese logs in to the real server with the account you picked, forwards the session, and keeps a copy of every packet so you can look inside. Everything stays on your machine.

![Cheese demo: set up a session, pause and edit a packet, inspect traffic, script the proxy, watch MCP activity, and stream the live view window](assets/screenshots/demo.gif)

## What you can do

- **Proxy a session.** One Java Edition session per window, with an offline or Microsoft account.
- **Read packets.** Live packet list with Hex, JSON, Render, Strings, and Minecraft Wiki views. Hex and JSON can sit side by side and link fields to their bytes; **Render** previews chat, titles, action bars, boss bars, scoreboards, tab lists, menus, dialogs, MOTDs, teams, and prompts in a clean Minecraft-style viewport with modern custom hex colors and gradients.
- **Find things fast.** Search with a small query language (`packet:`, `dir:`, `state:`, `json:`, `hex:`, `size:`, …) and save filters that highlight, alert, or hide traffic.
- **Pause and edit live traffic.** Set pause rules, click a paused packet in Monitor, change its JSON, then Resume or Drop it.
- **Script the proxy.** Run event-driven JavaScript against proxy events to inspect, drop, rewrite, or send packets, with a live console.
- **See the whole session.** Stats, entity breakdowns, and timelines are computed from the capture already in memory.
- **Watch it live.** Open **Settings → Live view → Open live view** to stream the active bot or proxied session into its own window with configurable FPS, resolution, view distance, field of view, JPEG quality, nametags, and HUD overlays, including rich-text titles, action bars, tab lists, and 1.21.6+ dialogs.
- **Plug in an AI assistant.** A built-in local MCP server exposes the workspace, can drive and control either a Mineflayer bot or the Minecraft session connected through the proxy, and can render packet-derived screenshots with the full in-game HUD.
- **Keep what you find.** Export `.cheese` captures, ReplayMod `.mcpr` replays, packet lists as JSON/JSONL/CSV, or everything at once.

## Getting started

Download the latest build from the [Releases](https://github.com/FrontierTM/cheese/releases) page and open it. Windows is the main target right now; macOS and Linux builds are configured too.

To run it from source, you'll need Node, pnpm, Bun, and Hutch:

```sh
pnpm install
hutch install
pnpm start
```

Other useful commands:

```sh
pnpm dev          # run with reload on main-process changes
pnpm build        # make a release package
pnpm typecheck
pnpm lint
pnpm test
```

## Using Cheese

1. On the Home screen, add an account. Offline accounts just need a username; Microsoft accounts sign in with a device code.
2. Enter the server you want to join and pick your Minecraft version. Leave the listen address at `127.0.0.1:25565` unless something else already uses that port.
3. Press **Start listening**, then join the local address from Minecraft.
4. Packets appear in **Monitor**. Click one to inspect it, or switch to Stats, Entities, Filters, Codecs, Scripts, Intercept, and Settings from the top bar.
5. In **Settings → Live view**, press **Open live view** to watch the active bot or proxied session render live in a separate window. Its FPS, resolution, view distance, FOV, JPEG quality, nametag, and HUD/tab-list/debug controls save automatically; Pause freezes the last frame and Resume continues streaming.
6. Press **Disconnect** when you're done. The capture stays in memory until you close the app, and you can reopen it from Home.

A few search examples:

```
packet:map_chunk
dir:in state:play
channel:minecraft:brand
json:"health"
size:>16kb
```

## Scripting

The **Scripts** page runs event-driven JavaScript in the main process. Write a handler, save it, and turn it on — it starts handling the next matching event without restarting the proxy.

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

To rewrite a packet, change `event.data` and call `event.modify()`; Cheese validates the edited decoded fields against the packet schema and re-encodes them, ignoring the change with an error if the data is invalid (use `event.modifyUnsafe()` / `event.setDataUnsafe(data)` for deliberate malformed packets). Scripts are CommonJS-style JavaScript with full Node.js access: `require("node:fs")`, helper files in the app-data `scripts/` folder, installed packages, and the usual `process`, `Buffer`, `fetch`, and `URL` globals.

Scripts run with your normal OS permissions, so there's no sandbox — only enable code you trust.

<details>
<summary>Scripting reference and limits</summary>

- **Events:** `packet`, `packet.incoming` (server → client), `packet.outgoing` (client → server), `session.start`, and `session.end`.
- **Packet events:** expose `data`, `rawHex`, `name`, `state`, `version`, and helpers `drop()`, `modify()`, `modifyUnsafe()`, `setData()`, and `setDataUnsafe()`. Returning `false` from a handler also drops the packet. Validated rewrites reject corrupted fields; unsafe rewrites bypass syntax validation and normalization.
- **Sending:** `cheese.sendToServer(name, data, options?)` and `cheese.sendToClient(name, data, options?)` validate packet syntax and reject invalid packets before sending; `sendToServerUnsafe` and `sendToClientUnsafe` bypass validation for deliberate malformed-packet testing. Read the active session with `cheese.session()` and `cheese.proxyState()`.
- **Logging:** `console.log/info/warn/error/debug` writes to the script console, which keeps the last 250 lines.
- **Timers:** `setTimeout`, `setInterval`, `setImmediate`, and `queueMicrotask` are available and cleared when a script reloads or is disabled.
- **Budgets:** each event's synchronous part and timer callbacks get 50 ms, top-level code gets 250 ms, and each event allows up to 16 sent packets and 20 log lines. Make drop/modify decisions before the first `await`; async work after that runs outside the budget.
- **Provenance:** dropped packets aren't forwarded or captured. Rewritten packets are captured as `proxy_rewritten`, and script-sent packets as `proxy_generated`.
- **Limits:** up to 32 saved scripts. A syntax error or timeout leaves the affected packet unchanged and marks the script as errored until you save or re-enable it.
- **Signed chat:** outgoing signed chat and commands are signed by Cheese before scripts see them, so editing them may fail signature checks on strict servers.

</details>

## Intercept

The **Intercept** page controls which packets pause for review across the active session — either proxied relay traffic or the active Mineflayer bot's incoming and outgoing packets. Turn **Intercept on** and add pause rules by direction, protocol state, and packet-name pattern. A fresh install starts with an `All packets` rule enabled, so narrow or disable it before turning interception on if you only want specific traffic.

Paused and queued packets are pinned at the top of **Monitor** in amber. Click the paused row to open its decoded JSON, edit it, then press **Resume** (or Ctrl+Enter) to validate and forward the edited packet, or **Drop** to throw it away. Packets behind it are released in arrival order until the next rule match pauses.

<details>
<summary>Intercept details</summary>

- Rules and the on/off switch live in `intercept.json` in the app-data folder; the held queue stays in memory for the current session and holds up to 2,000 packets.
- Each rule has an enabled switch, a direction (`both`, `incoming`, `outgoing`), a state (`any` or one state), and comma- or newline-separated glob patterns (`*` and `?`, case-insensitive).
- Held rows ignore search, direction, and hidden-type filters so the paused packet can't disappear while it blocks the session. Captured traffic continues below them.
- The JSON editor keeps 64-bit integers and bytes exact with `{ "$cheese": "bigint", "v": "123" }` and `{ "$cheese": "bytes", "v": "0a0b" }`. Plain numbers and hex strings also work in those fields. Resuming unchanged JSON forwards the original wire bytes. Edited JSON is validated against the packet schema (required/conditional fields, mappers, bitfields, arrays, buffers, 64-bit integers) and normalized before encoding; invalid edits are rejected and leave the packet paused. Check **Unsafe** to bypass validation and normalization for deliberate malformed-packet testing.
- Interception gates normal live traffic: proxied relay traffic (configuration, play, and relayed status/login packets) and the active Mineflayer bot's normal incoming/outgoing client traffic. Packets Cheese generates internally on the proxy — handshake, encryption, compression, login success, transfer redirects, chat-session updates, script-sent packets, and explicit resends — skip the queue; raw payload injection from `raw_hex` also bypasses the queue.
- Outgoing signed chat and commands are signed before interception, so editing them may fail signature checks on strict servers.

</details>

## MCP server, bots, and proxied sessions

Cheese includes a local [Model Context Protocol](https://modelcontextprotocol.io) server over Streamable HTTP. It's off by default. Open **Settings → MCP server**, enable it, and set the loopback port (default `3847`) and bearer token. The endpoint is `http://127.0.0.1:<port>/mcp`, and every request needs `Authorization: Bearer <token>`. **Copy client config** gives you a ready-to-paste block:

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

The server binds to `127.0.0.1` only, checks the `Host`/`Origin` headers, and requires the bearer token. While it's running, the title bar shows clickable MCP and Bots indicators, and Settings opens live cards for request/call totals, most-used tools, in-progress calls, session/bot state, and recent actions.

From MCP you can search and inspect packets, manage filters, codecs, and scripts, control interception, export captures, and run one Mineflayer bot per Cheese window. Shared session tools work for whichever session is active — a Mineflayer bot or a real Minecraft session connected through the proxy: inspect state with `get_state`, `get_hud`, `get_position`, `get_window`, `get_inventory`/`get_player_inventory`, `get_scoreboard`, `get_chat`, `get_tab_list`, `get_entities`, `get_entity`, `get_block`, and `find_blocks`; debug GUIs, scoreboards, chat, entities, blocks, and server bugs with `get_session_packets` (raw hex via `include_raw_hex`, incremental polling via `after_sequence`/`since_ms`), `clear_session_packets`, `wait_for_packet`, `wait_for_chat`, `wait_for_window`, `wait_for_scoreboard`, `wait_for_entity`, and `wait_for_block`; inspect window history, snapshots, dialogs, timelines, and scoped captures with `describe_window`, `find_in_window`, `get_dialog`, `get_window_history`, `diff_window`, `snapshot_window`, `diff_snapshot`, `get_window_events`, `get_action_timeline`, `start_capture`, `stop_capture`, `get_capture`, `preview_packet`, `wait_for_window_settle`, `wait_for_slot`, `wait_for_chat_regex`, and `collect_chat_until`; navigate with `walk_to` (A* pathfinding), `follow`, and `stop`; drive the player, inventory, and world with `chat`, `look`, `control`, `click_slot`, `select_slot`, `close_window`, `use_item`, `interact_block`, `place_block`, `break_block`, `attack_entity`, `interact_entity`, and `respawn`; search packet definitions with `search_syntax_packets`, inspect field schemas with `get_syntax_packet`, compare versions with `compare_packet_syntax`, dry-run fields with `validate_packet`, send a validated play packet with `send_packet` or a validated multi-packet sequence with `send_packet_sequence`, bypass validation with `send_unsafe_packet` (decoded name/data or true `raw_hex` payload injection), inject synthetic clientbound packets into a proxied client with `inject_client_packet`, and pause/edit/drop/resume live proxied or bot traffic with the shared intercept tools; and render with `screenshot`, `panorama`, `get_render_info`, and `install_render_assets`. For a proxied session, Cheese sends action packets to the server as the player, sends synthetic server position/rotation updates to the real Minecraft client to keep it in sync, and drops conflicting client movement/look packets while Cheese owns movement. Only synthetic teleport confirmations are cancelled; real server teleport confirmations still pass through. Only `launch_bot` and `disconnect_bot` are bot-only. The renderer follows the client's movement, look, inventory, chat, and HUD packets, and draws the packet-derived world plus the full HUD — scoreboard, boss bars, chat, action bar, titles, hotbar, hearts/armor/hunger/air/XP, tab list, effects, open menus, and 1.21.6+ dialogs — with styled vanilla-style fonts and no Minecraft client, GPU, or WebGL involved. Real mob and player models come from an optional asset pack (`install_render_assets`); without it they render as simple proxy bodies while everything else still works. A bot and a proxied session cannot be active in the same window at once. See [docs/bot-rendering.md](docs/bot-rendering.md) for how it works.

<details>
<summary>MCP tools, resources, and prompts</summary>

- **Workspace & control:** `get_overview`, `get_catalog`, `get_proxy_state`, `get_log_status`, `get_settings`, `update_settings`, `get_preferences`, `update_preferences`, `list_accounts`, `add_offline_account`, `delete_account`, Microsoft device-code sign-in tools, `start_listening`, `stop_listening`, `list_pending_transfers`, `respond_transfer`, `resend_packet`, `get_packet_types`.
- **Search & packets:** `get_search_syntax`, `search_packets`, `list_packets`, `get_stats`, `get_packet`, `get_packet_detail`, `get_packet_previews`, `get_packet_json`, `get_packet_hex`, `get_packet_field_map`, `get_packet_wiki`, `get_packet_matches`, `delete_packet`, `clear_packets`, `save_packet`, `import_capture`.
- **Filters, profiles & codecs:** `get_filter_config`, `evaluate_filters`, `create_filter`, `update_filter`, `delete_filter`, `set_filter_enabled`, `import_filters`, `save_recent_searches`, hidden packet type tools, capture detail level tools, filter profile tools, `list_codecs`, `import_codecs`, `save_codec`, `delete_codec`, `set_codec_enabled`.
- **Scripts:** `get_script_api_reference`, `list_scripts`, `get_script`, `save_script`, `delete_script`, `set_script_enabled`, `get_script_logs`, `clear_script_logs`. `save_script` compile-checks the source and creates scripts disabled unless you enable them.
- **Intercept:** `get_intercept_snapshot`, `set_intercept_enabled`, `save_intercept_rule`, `delete_intercept_rule`, `set_intercept_rule_enabled`, `get_intercept_packet`, `resume_intercept_packet` (original bytes/event, schema-validated `dataJson` edits, or `unsafe: true` unchecked edits), and `drop_intercept_packet`. Shared between proxied relay traffic and the active Mineflayer bot's incoming/outgoing traffic.
- **Bots, sessions & rendering:** Bot-only: `launch_bot`, `disconnect_bot`. Shared between bots and proxied sessions: `get_state`, `get_hud`, `get_position`, `get_window`, `get_inventory`, `get_scoreboard`, `get_chat`, `get_tab_list`, `get_entities`, `get_entity`, `get_block`, `find_blocks`, `get_session_packets`, `clear_session_packets`, `get_syntax_packet`, `search_syntax_packets`, `compare_packet_syntax`, `validate_packet`, `wait_for_packet`, `wait_for_chat`, `wait_for_window`, `wait_for_scoreboard`, `wait_for_entity`, `wait_for_block`, `get_render_info`, `install_render_assets`, `screenshot`, `panorama`, `chat`, `look`, `control`, `walk_to`, `follow`, `stop`, `click_slot`, `select_slot`, `close_window`, `use_item`, `interact_block`, `place_block`, `break_block`, `attack_entity`, `interact_entity`, `respawn`, `send_packet`, `send_packet_sequence`, `inject_client_packet`, `send_unsafe_packet`.
- **Session debugging:** `get_window` (with `authoritative: true` for packet-derived server state and pending optimistic changes), `get_player_inventory` (with the open window's player section merged in), `click_slot` (with `state_id`/`changed_slots`/`cursor_item` overrides), `click_slot_and_wait`, `wait_for_window_settle`, `wait_for_slot`, `get_window_history`, `diff_window`, `snapshot_window`, `diff_snapshot`, `describe_window`, `find_in_window`, `get_dialog`, `submit_dialog`, `start_capture`, `stop_capture`, `get_capture`, `get_window_events`, `get_action_timeline`, `send_packet_and_wait`, `preview_packet`, `wait_for_chat_regex`, and `collect_chat_until`.
- **Exports:** `export_capture` (`.cheese` or `.mcpr`), `export_packets` (JSON, JSONL, or CSV with optional query scope), `export_stats`, `export_filters`, `export_codecs`, `export_text_file`, and `export_everything`. `export_everything` writes a timestamped `cheese-everything-<timestamp>/` folder with the `.cheese` capture, an `.mcpr` replay when eligible, `packets.jsonl`, stats, importable filters and codecs, saved scripts, settings, redacted preferences and accounts, logs, and a manifest.
- **Resources:** `cheese://overview`, `cheese://filters`, `cheese://codecs`, `cheese://scripts`, `cheese://script-api`, `cheese://intercept`, `cheese://stats`, `cheese://search-syntax`.
- **Prompts:** `analyze_capture`, `find_and_export`, `write_script`, `monitor_session`.

The server listens on loopback, requires the bearer token, and validates `Host`/`Origin`. Changing the port or token restarts the listener. MCP tools can't edit the MCP server settings. Bot versions follow Mineflayer's tested versions (1.8.8–26.1 in mineflayer 4.39.1); the default is the configured proxy version when supported, otherwise `1.21.4`. Only one Minecraft session can be active per window: a second bot launch is refused with `bot_already_running`, launching a bot while the proxy is listening or connected is refused with `session_active`, and starting the proxy while a bot is active is refused with `session_active`. The shared state, rendering, inspection, waiting, and action tools operate on whichever session is active (bot or proxied session), including block/entity lookups, item use, block interaction/placement/breaking, entity attack/interaction, respawn, packet syntax search/lookup/comparison, `validate_packet` dry runs, validated `send_packet` and `send_packet_sequence`, synthetic clientbound `inject_client_packet` for proxied sessions, unchecked `send_unsafe_packet` (decoded or `raw_hex` raw payload), and shared interception for proxied relay and bot traffic. For a proxied session, Cheese sends action packets upstream, mirrors authoritative movement/rotation back to the local Minecraft client with synthetic server updates, drops conflicting client movement/look packets while Cheese owns movement, and cancels only synthetic teleport confirmations so the real server still sees confirmations for its own teleports. The live session packet journal used by `get_session_packets` and `wait_for_packet` covers both bots and proxied sessions, exposes raw hex on request, supports incremental reads with `after_sequence`/`since_ms`, and can be reset with `clear_session_packets`, while `wait_for_chat`, `wait_for_window`, `wait_for_scoreboard`, `wait_for_entity`, and `wait_for_block` poll the live packet-derived session state and return `found`/`timedOut` on timeout or `found: false`/`cancelled: true` if the session ends, instead of failing.

</details>

## Good to know

- Each Cheese window handles one Minecraft session at a time. A second client connection is refused while a session is active.
- The local listener doesn't authenticate or encrypt your Minecraft client. Keep it on `127.0.0.1` unless you know what you're doing.
- Filters, hidden packet types, and stats only observe traffic. Only enabled scripts, active shared interception (proxy relay and bot traffic), explicit resends, synthetic clientbound injection, and session action tools (which send control packets and, for proxied sessions, suppress conflicting client movement/look updates) can drop, edit, or inject packets.
- Supported Java versions run from 1.7 through 26.4.1 (whatever the bundled protocol data covers). Bedrock and classic 0.30c are not supported.
- Captures are capped at 10,000 packets / 64 MiB in memory. The live session packet journal keeps the most recent 2,000 packets, and chat history keeps up to 100 messages. Nothing is written to disk unless you save or export, or turn logging on.
- Live view settings are saved to `live-view.json` in the app-data folder. The window requests one JPEG frame at a time from the main process (no frame backlog) and renders with CPU software rasterization, so high FPS or resolution settings can slow packet forwarding while the window is open.
- Exports can contain decrypted chat and player data. Logging and the MCP server are off by default, and MCP write tools can change live app state.
- No telemetry. Microsoft tokens never leave the main process.

## Development

```
src/main/      Bun/Electrobun process: proxy, accounts, capture, search, filters, codecs, scripts, intercept, bots, storage, MCP server
src/renderer/  React UI
src/shared/    Shared types, validation, parsers, and protocol helpers
assets/        Branding and screenshots
docs/          Design notes, including bot/session rendering and control
scripts/       Protocol generation, brand assets, preview capture, release helpers
tests/         Tests
```

To refresh the README images, start `pnpm preview:web` and point `scripts/preview/capture.mjs` or `scripts/preview/record-demo.mjs` at it.

Version numbers live in `package.json`. Pushing a `v*` tag runs the release workflow, which checks the tag against `package.json` and builds packages for Windows, Linux, and macOS.

## License

MIT — see [LICENSE](LICENSE). Cheese is not affiliated with Mojang or Microsoft.
