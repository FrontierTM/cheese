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
- Optional settings for transfer redirects, chat signing, interface scale, and file logging.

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

## Things to know

- The local listener does not authenticate or encrypt your Minecraft client. Keep it on `127.0.0.1` unless you know what you are doing.
- Filters, hidden packet types, and stats only observe traffic. Cheese does not block, edit, or inject packets, apart from resending a safe packet you explicitly ask for.
- Supported versions run from 1.7 through 26.4.1 (whatever the bundled protocol data covers). Bedrock and classic 0.30c are not supported.
- Captures are capped at 10,000 packets / 64 MiB in memory. Nothing is written to disk unless you save or export, or turn logging on.
- Exports can contain decrypted chat and player data. Logging is off by default.
- No telemetry. Microsoft tokens never leave the main process.

## Project layout

```
src/main/      Bun/Electrobun process: proxy, accounts, capture, search, filters, codecs, storage
src/renderer/  React UI
src/shared/    Shared types, validation, parsers, and protocol helpers
assets/        Branding and app icons
scripts/       Protocol generation, brand assets, release helpers
tests/         Tests
```

Version numbers live in `package.json`. Pushing a `v*` tag starts the release workflow, which checks the tag against `package.json` and builds packages for Windows, Linux, and macOS.

## License

MIT — see [LICENSE](LICENSE). Cheese is not affiliated with Mojang or Microsoft.
