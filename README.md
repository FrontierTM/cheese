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
- Export and import captures as `.cheese` files, or export the capture as a ReplayMod `.mcpr` replay.
- Built-in local MCP server (Streamable HTTP) with bearer auth and tools for search, packet inspection, stats, filters, codecs, scripts, proxy control, and complete exports.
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
4. Watch packets in Monitor. Click one to inspect it, search or filter the list, or switch to Stats, Entities, Filters, Codecs, Scripts, and Settings from the bar at the top.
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

Available tools (annotated read-only or destructive where appropriate):

- **Workspace & control**: `get_overview`, `get_catalog`, `get_proxy_state`, `get_log_status`, `get_settings`, `update_settings`, `get_preferences`, `update_preferences`, `list_accounts`, `add_offline_account`, `delete_account`, Microsoft device-code sign-in tools, `start_listening`, `stop_listening`, `list_pending_transfers`, `respond_transfer`, `resend_packet`, `get_packet_types`.
- **Search & packets**: `get_search_syntax`, `search_packets`, `list_packets`, `get_stats`, `get_packet`, `get_packet_detail`, `get_packet_previews`, `get_packet_json`, `get_packet_hex`, `get_packet_field_map`, `get_packet_wiki`, `get_packet_matches`, `delete_packet`, `clear_packets`, `save_packet`, `import_capture`.
- **Filters, profiles & codecs**: `get_filter_config`, `evaluate_filters`, `create_filter`, `update_filter`, `delete_filter`, `set_filter_enabled`, `import_filters`, `save_recent_searches`, hidden packet type tools, capture detail level tools, filter profile tools, `list_codecs`, `import_codecs`, `save_codec`, `delete_codec`, `set_codec_enabled`.
- **Scripts**: `get_script_api_reference`, `list_scripts`, `get_script`, `save_script`, `delete_script`, `set_script_enabled`, `get_script_logs`, `clear_script_logs`. `save_script` compile-checks the source, keeps a script disabled by default when creating it, and reloads it when it is enabled. Scripts have full Node.js access and `set_script_enabled` can start or stop scripts that modify live traffic, so use it deliberately.
- **Exports**: `export_capture` (`.cheese` or ReplayMod `.mcpr`), `export_packets` (JSON, JSONL, or CSV with optional query scope), `export_stats`, `export_filters`, `export_codecs`, `export_text_file`, and `export_everything`.

`export_everything` writes a timestamped `cheese-everything-<timestamp>/` folder containing the `.cheese` capture, a `.mcpr` replay when the capture is eligible, full `packets.jsonl` (decoded data and raw hex), `stats.json`/`stats.md`, importable `filters.json` and `codecs.json` plus `filter-config.json`, `scripts.json` (saved scripts and source), `settings.json`, redacted `preferences.json` (MCP token blanked) and `accounts.json` (auth cache keys stripped), `catalog.json`, `packet-types.json` for captured versions, log files, and a `manifest.json` with every file and size.

MCP also exposes resources (`cheese://overview`, `cheese://filters`, `cheese://codecs`, `cheese://scripts`, `cheese://script-api`, `cheese://stats`, `cheese://search-syntax`) and prompts (`analyze_capture`, `find_and_export`, `write_script`). The auth token is stored in `preferences.json`; exports deliberately redact it.

## Things to know

- Each Cheese window handles one Minecraft session at a time. A second client connection is refused while the active session is connected.
- The local listener does not authenticate or encrypt your Minecraft client. Keep it on `127.0.0.1` unless you know what you are doing.
- Filters, hidden packet types, and stats only observe traffic. Only enabled scripts and packets you explicitly resend can drop, edit, or inject traffic; disabled scripts never run. Scripts have full Node.js access as your user, so only enable code you trust. See [Scripting](#scripting) for the API and limits.
- Supported versions run from 1.7 through 26.4.1 (whatever the bundled protocol data covers). Bedrock and classic 0.30c are not supported.
- Captures are capped at 10,000 packets / 64 MiB in memory. Nothing is written to disk unless you save or export, or turn logging on.
- Exports can contain decrypted chat and player data. Logging and the MCP server are off by default; the MCP server can modify live app state when a write tool is called.
- No telemetry. Microsoft tokens never leave the main process.

## Project layout

```
src/main/      Bun/Electrobun process: proxy, accounts, capture, search, filters, codecs, scripts, storage, MCP server
src/renderer/  React UI
src/shared/    Shared types, validation, parsers, and protocol helpers
assets/        Branding and app icons
scripts/       Protocol generation, brand assets, release helpers
tests/         Tests
```

Version numbers live in `package.json`. Pushing a `v*` tag starts the release workflow, which checks the tag against `package.json` and builds packages for Windows, Linux, and macOS.

## License

MIT — see [LICENSE](LICENSE). Cheese is not affiliated with Mojang or Microsoft.
