<p align="center">
  <img src="assets/branding/readme-banner.png" alt="Cheese — Packet Workbench" width="900">
</p>

Cheese is a desktop Minecraft: Java Edition proxy and packet workbench. Your Minecraft client connects to Cheese on a local port, Cheese logs in to the real server with the account you picked, forwards the session, and records every packet so you can look at it. It all stays on your machine.

## What it can do

- Proxy full Java Edition sessions (login, configuration, play) with the offline or Microsoft account you choose.
- Show incoming and outgoing packets in a live list with Hex, JSON, Strings, and Minecraft Wiki views. Hex and JSON views link fields to their bytes.
- Search packets with a query language (`packet:`, `dir:`, `state:`, `json:`, `hex:`, `size:`, and more) and save filters for highlights or alerts.
- Stats page with packet counts, bandwidth, timeline, protocol breakdowns, and largest packets.
- Reveal custom payload contents with built-in codecs or your own field-by-field codecs.
- Export and import captures as `.cheese` files, or export a session as a ReplayMod `.mcpr` replay.
- Built-in local MCP server (Streamable HTTP) with bearer auth and tools for search, packet inspection, stats, filters, codecs, proxy control, and complete exports.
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
4. Watch packets in Monitor. Click one to inspect it, search or filter the list, or switch to Stats, Filters, Codecs, and Settings from the bar at the top.
5. Press **Disconnect** when you are done. Packets stay in memory until the app closes, and you can reopen them from the Home screen.

Some search examples:

```
packet:map_chunk
dir:in state:play
channel:minecraft:brand
json:"health"
size:>16kb
```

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
- **Search & packets**: `get_search_syntax`, `search_packets`, `list_packets`, `list_sessions`, `get_stats`, `get_packet`, `get_packet_detail`, `get_packet_previews`, `get_packet_json`, `get_packet_hex`, `get_packet_field_map`, `get_packet_wiki`, `get_packet_matches`, `delete_packet`, `clear_packets`, `save_packet`, `import_capture`.
- **Filters, profiles & codecs**: `get_filter_config`, `evaluate_filters`, `create_filter`, `update_filter`, `delete_filter`, `set_filter_enabled`, `import_filters`, `save_recent_searches`, hidden packet type tools, capture detail level tools, filter profile tools, `list_codecs`, `import_codecs`, `save_codec`, `delete_codec`, `set_codec_enabled`.
- **Exports**: `export_capture` (`.cheese` or ReplayMod `.mcpr`), `export_packets` (JSON, JSONL, or CSV with optional query/session scope), `export_stats`, `export_filters`, `export_codecs`, `export_text_file`, and `export_everything`.

`export_everything` writes a timestamped `cheese-everything-<timestamp>/` folder containing the `.cheese` capture, one `.mcpr` per eligible session, full `packets.jsonl` (decoded data and raw hex), `stats.json`/`stats.md`, importable `filters.json` and `codecs.json` plus `filter-config.json`, `settings.json`, redacted `preferences.json` (MCP token blanked) and `accounts.json` (auth cache keys stripped), `catalog.json`, `packet-types.json` for captured versions, log files, and a `manifest.json` with every file and size.

MCP also exposes resources (`cheese://overview`, `cheese://filters`, `cheese://codecs`, `cheese://stats`, `cheese://search-syntax`) and prompts (`analyze_capture`, `find_and_export`). The auth token is stored in `preferences.json`; exports deliberately redact it.

## Things to know

- The local listener does not authenticate or encrypt your Minecraft client. Keep it on `127.0.0.1` unless you know what you are doing.
- Filters, hidden packet types, and stats only observe traffic. Cheese does not block, edit, or inject packets, apart from resending a safe packet you explicitly ask for.
- Supported versions run from 1.7 through 26.4.1 (whatever the bundled protocol data covers). Bedrock and classic 0.30c are not supported.
- Captures are capped at 10,000 packets / 64 MiB in memory. Nothing is written to disk unless you save or export, or turn logging on.
- Exports can contain decrypted chat and player data. Logging and the MCP server are off by default; the MCP server can modify live app state when a write tool is called.
- No telemetry. Microsoft tokens never leave the main process.

## Project layout

```
src/main/      Bun/Electrobun process: proxy, accounts, capture, search, filters, codecs, storage, MCP server
src/renderer/  React UI
src/shared/    Shared types, validation, parsers, and protocol helpers
assets/        Branding and app icons
scripts/       Protocol generation, brand assets, release helpers
tests/         Tests
```

Version numbers live in `package.json`. Pushing a `v*` tag starts the release workflow, which checks the tag against `package.json` and builds packages for Windows, Linux, and macOS.

## License

MIT — see [LICENSE](LICENSE). Cheese is not affiliated with Mojang or Microsoft.
