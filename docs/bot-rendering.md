# Bots, proxied sessions, rendering, and session control

Cheese can render packet-derived game views and drive actions for two mutually exclusive session sources in one Cheese window:

- a **Mineflayer bot** launched by Cheese (`launch_bot`), and
- a **real Minecraft client session** connected through the Cheese proxy.

The shared tools in `src/main/mcp/tools/` and services in `src/main/bots/` pick whichever session is active. Only `launch_bot` and `disconnect_bot` are bot-only.

## Shared MCP tool surface

| Capability | Tools | Works with |
| --- | --- | --- |
| Launch/disconnect a bot | `launch_bot`, `disconnect_bot` | Mineflayer bot only |
| Inspect state | `get_state`, `get_hud`, `get_position`, `get_window`, `get_inventory`, `get_scoreboard`, `get_chat`, `get_tab_list`, `get_entities`, `get_entity`, `get_block`, `find_blocks` | Bot or proxied session |
| Debug packets, GUIs, chat, scoreboards, entities, blocks | `get_session_packets`, `wait_for_packet`, `wait_for_chat`, `wait_for_window`, `wait_for_scoreboard`, `wait_for_entity`, `wait_for_block` | Bot or proxied session |
| Render images | `screenshot`, `panorama` | Bot or proxied session |
| Renderer metadata/assets | `get_render_info`, `install_render_assets` | Bot or proxied session (no active session required) |
| Drive the player, inventory, and world | `chat`, `look`, `control`, `walk_to`, `follow`, `stop`, `click_slot`, `select_slot`, `close_window`, `use_item`, `interact_block`, `place_block`, `break_block`, `attack_entity`, `interact_entity`, `respawn` | Bot or proxied session |
| Packet syntax and sending | `get_syntax_packet`, `send_packet`, `send_unsafe_packet` | Bot or proxied session (syntax lookup also works while idle with a version) |

`get_state` returns a `source` field:

- `"bot"` for a launched Mineflayer bot, with `active`, `ready`, `bot`, `hud`, `nearbyEntities`, `controls`, `navigation`, and `render`.
- `"session"` for a proxied client session, with `active`, `ready`, `username`, endpoint info, position, dimension, vitals, warnings, `hud`, `controls`, `navigation`, `nearbyEntities`, and `render`.
- `null` when nothing is active, with `active: false`, `hud: null`, and renderer status.

`get_hud` returns `{ hud }` for either source. Action tools return the same result shapes for both sources, adding `username`/`position` where applicable.

## Inspection, inventory, and debugging tools

All inspection tools use the same active-session resolution as `get_state`: a launched bot or a proxied client session. They read packet-derived state, and return `source` and `username` alongside the payload.

- `get_position`: exact position, velocity, yaw/pitch in radians and degrees, on-ground flag, dimension, eye height/position, block and chunk coordinates, and facing direction.
- `get_window`: currently open container/inventory window (`open: false` and `window: null` when none), with id, type, title/MOTD, slots indexed by protocol slot number, container/inventory/hotbar ranges, and cursor item. `include_empty: false` compacts null entries; `item` adds matching stacks in `matches`.
- `get_inventory`: selected hotbar slot, held item, cursor item, armor slots, offhand, all indexed slots, main inventory, nine hotbar slots, and ranges. `include_empty` and `item` filters work the same way as `get_window`.
- `get_scoreboard`: sidebar, player-list, and below-name scoreboards (`title`, `titleMotd`, raw line `name`, `displayName`, `displayMotd`, and `value`) plus the list of present positions.
- `get_chat`: up to the tracker's 100-message history with `limit`, `after_id`, channel, sender, contains, and regex filters, plus current action bar and active title/subtitle. Each message includes rendered text and MOTD formatting.
- `get_tab_list`: tab list header/footer and players with ping and gamemode.
- `get_entities`: tracked entities sorted by distance with id, name/display name, type, category, username, nametag, invisibility, distance, and position; filters for `max_distance`, `category`, `name`, and `username`.
- `get_entity`: one tracked entity by id with the summary fields plus uuid, velocity, rotation, dimensions, on-ground state, health, equipment, and sanitized metadata (`found: false` when absent).
- `get_block`: block at integer coordinates with name/display name, type/state ID, hardness, diggable/solid/transparent/liquid flags, bounding box, block-state properties, position, and distance from the player (`loaded: false` for unloaded chunks).
- `find_blocks`: nearest blocks around the player matching a name/display-name substring or wildcard (or any non-air block when omitted), up to `max_distance` and `limit`.
- `get_syntax_packet`: field schema, packet id, normalized type tree, referenced type definitions, and a placeholder example for a packet in a version/state/direction; version defaults to the active session (or saved proxy version), state to play, and direction to outgoing.
- `get_session_packets`: bounded live journal (2,000 events) of packets observed in the active session, both directions and all protocol states, including login/configuration, bot traffic that never enters the proxy capture, and Cheese-generated control packets with their provenance. Supports direction, state, packet-name substring/glob, `contains`, regex, ordering, and sanitized decoded data. Use the proxy capture tools (`list_packets`, `get_packet`, etc.) when raw hex and capture ids are needed.
- `wait_for_packet`: event-driven wait for one or more matching packets with `timeout_ms`, `count`, and optional `lookback_ms` for packets already in the journal.
- `wait_for_chat`: waits for new matching chat messages using channel/sender/contains/regex filters; `include_existing` or `after_id` can match existing history too.
- `wait_for_window`: waits for a matching window (`expect: "open"`), no window (`"closed"`), or a changed snapshot (`"changed"`). Filters include window id, type, title, slot, `slot_empty: true`, and item.
- `wait_for_scoreboard`: waits for a scoreboard position (`sidebar`, `list`, `below_name`, or `any`) to be `present`, `absent`, or `changed`, optionally filtered by title or line text.
- `wait_for_entity`: waits for matching entities (optional `entity_id`, `username`, `name`, `category`, `max_distance`) to be `present`, `absent`, or `changed`; changed compares detailed entity snapshots without player-relative distance.
- `wait_for_block`: waits at integer coordinates for a block matching `block` (`expect: "is"`), no longer matching (`"not"`), or changing to any state (`"changed"`, default); `block` is required for `is`/`not`.

Wait tools return `{ source, found, timedOut, cancelled, waitedMs, ... }` rather than throwing on timeout. `wait_for_packet` matches are pushed by the live packet monitor as packets arrive; HUD/world waits poll live session state every 25 ms, wait while the session is still connecting, and return immediately when the current ready state already satisfies the request (chat waits default to future messages only unless `include_existing` or `after_id` is used). If the session ends while a wait is pending, it resolves with `found: false`, `cancelled: true`, and does not throw.

Inventory actions: `click_slot` supports normal (0), shift (1), number-key/swap (2, with `mouse_button` as the hotbar index 0–8), middle (3), drop (4, `mouse_button` 0 drops one and 1 drops the stack), one raw drag click (5; vanilla drag needs multiple packets, so prefer normal/shift clicks for moving items), and double click (6), plus `-999` to drop the cursor item. `select_slot` selects hotbar slot 0–8; for a proxied session Cheese sends serverbound `held_item_slot` and mirrors the clientbound slot update to the real Minecraft client. `close_window` closes the open container.

World actions: `use_item` starts or releases using the held/offhand item (`duration_ms` auto-releases). `interact_block` right-clicks a block face (chests, doors, buttons, levers, beds, item-on-block). `place_block` places the held block at a destination against a support block on the `against` side (default bottom = block below). `break_block` digs a block using the held item. `attack_entity` and `interact_entity` target an entity id from `get_entities`/`get_entity`. `respawn` sends `perform_respawn` when dead (or with `force: true`). `send_packet` validates a serverbound play packet against `get_syntax_packet` (required/conditional fields, mappers, bitfields, arrays, buffers, 64-bit integers, dry-run encode), normalizes JSON-friendly values, rejects invalid syntax with `invalid_packet_syntax`, and returns warnings for ignored fields plus a live-server warning. `send_unsafe_packet` passes the name/data directly to the protocol encoder with no syntax validation or normalization for deliberate malformed-packet testing. All of these dispatch to the active bot or proxied session.

## Rendering pipeline

Both session sources render through the same shared `RenderService` and software rasterizer:

- Engine: `mineflayer-headless-render` (`PovRenderer`) renders terrain, block entities, and registered entities without GPU, WebGL, or native canvas.
- World/HUD source: a packet-fed Mineflayer bot instance.
  - For a launched bot, that is the live Mineflayer connection.
  - For a proxied session, `SessionObserver` feeds the captured clientbound/serverbound play packets into a Mineflayer bot backed by an in-memory client whose writes are discarded. It never opens a second Minecraft connection and never sends anything to the server.
- HUD: Cheese's pixel HUD draws scoreboard, boss bars, chat, action bar, title/subtitle, hotbar with item sprites, health/absorption/armor/hunger/air/XP, tab list, potion effects, open container/inventory menus, and optional debug lines.
- Entities: Bedrock player/mob models come from the optional `bedrock-samples` pack installed by `install_render_assets` (or `BEDROCK_SAMPLES_PATH`). Without it, players/mobs fall back to simplified proxy bodies; display entities, falling blocks, projectiles, items, nametags, terrain, and HUD still render.
- Output: PNG or JPEG MCP image content plus JSON metadata, optionally saved to disk. `screenshot` renders one first-person frame; `panorama` renders 2–8 horizontal faces into one wide strip.

The renderer cache is keyed by attached bot identity and view distance, so switching between a bot and a proxied session reuses one renderer configuration and releases stale attachments on disconnect/session end.

## Driving a proxied Minecraft session

MCP action tools work against a live proxied session through `SessionController` (`src/main/bots/SessionController.ts`):

- **Packets to server:** Cheese synthesizes valid play packets using the session's protocol data and sends them upstream with `session_control` provenance:
  - `chat`: `chat_message` / `chat_command` (signed through `ChatSigner` when chat signing is active; whisper uses `/tell <player> <message>`).
  - `look`: serverbound `look` packet with absolute or look-at rotation.
  - `control`: held movement controls driven at 20 Hz with `position_look` packets; sprint/sneak use `entity_action` or version-gated `player_input`.
  - `walk_to` / `follow`: `mineflayer-pathfinder` computes an A* route against the packet-fed session world; Cheese advances along the path and sends `position_look` updates. `wait: false`, arrival, timeout, stop, and replacement navigation work like the bot navigator.
  - `click_slot`: tracks `window_items` / `set_slot` state IDs and sends `window_click` with the same `changedSlots`/`cursorItem` (or legacy `action`/`item`) fields Mineflayer uses.
  - `select_slot`: sends serverbound `held_item_slot`, mirrors clientbound `held_item_slot` to the real Minecraft client, and updates the observer's selected slot and held item.
  - `close_window`: sends serverbound `close_window` and a synthetic clientbound close to the local client.
  - `use_item`: `use_item` with hand, sequence, and 1.21.2+ rotation (or the 1.8 `block_place` form), and `block_dig` status 5 on release; `duration_ms` timers release automatically.
  - `interact_block` / `place_block`: protocol-mapped `block_place` (`use_item_on` where that is the packet name) with hand, location, direction, face-center cursor, held item on 1.8, and sequence. `place_block` resolves the support block from the destination and `against` side and clicks the opposite face.
  - `break_block`: `block_dig` status 0, waits for the estimated dig time (`bot.digTime` when available, hardness fallback), then sends status 2; replacing or disposing an active dig sends status 1.
  - `attack_entity` / `interact_entity`: `use_entity` (mouse 0 interact / 1 attack, hand, sneaking) or the dedicated `attack` packet where the protocol provides one.
  - `respawn`: `client_command` `perform_respawn` (1.8 uses payload 0).
  - `send_packet`: validates with `src/main/protocol/packetSyntax.ts`, normalizes values (decimal strings/$cheese bigint for 64-bit integers, hex strings/$cheese bytes for binary fields, numeric mapper keys), dry-runs the protocol encoder, then forwards the normalized packet through the session encoder.
  - `send_unsafe_packet`: forwards the caller's packet name and decoded fields straight through the session's protocol encoder.
  - Script rewrites and script sends validate with `src/main/protocol/packetSyntax.ts` before re-encoding/sending: `event.modify()`/`setData()` and `cheese.sendToServer()`/`sendToClient()` reject invalid syntax and normalize fields, while `event.modifyUnsafe()`/`setDataUnsafe()` and `cheese.sendToServerUnsafe()`/`sendToClientUnsafe()` bypass validation.
  - Intercept edits (`resume_intercept_packet` `dataJson` or the Monitor **Unsafe** checkbox) validate and normalize edited fields before encoding; invalid data returns `invalid_packet_syntax` and keeps the packet paused. `unsafe: true` / **Unsafe** bypasses validation and normalization.
- **Client synchronization:** after Cheese changes position or rotation, it sends a synthetic clientbound `position` packet to the real Minecraft client with the authoritative position, yaw, and pitch. Synthetic teleports use tracked IDs starting at `0x40000000`.
- **Conflict filtering:** while Cheese owns movement (walk/follow/held controls) or while a synthetic teleport sync is pending, the proxy runs a local-play packet filter before forwarding:
  - `teleport_confirm` packets for Cheese's synthetic teleport IDs are dropped; confirmations for real server teleports pass through.
  - Client `position`, `position_look`, `look`, and `flying` packets that do not match Cheese's authoritative position/rotation (within small tolerance) are dropped.
  - Matching client movement packets are allowed through and clear the pending sync lock.
  - When no Cheese action owns movement, normal client movement updates the authoritative state and passes through. A synthetic sync leaves a short pending-sync lock if the client has not echoed yet; a matching echo clears it.
- **State tracking:** `SessionController` tracks authoritative position/yaw/pitch/onGround, server teleports (including relative flags), player rotation packets, window state IDs, controls, navigation, pending synthetic teleports, item-use timers, sequences, and pending digs.

`SessionRenderService` owns the observer and controller for the active proxied session and exposes shared action and inspection methods. `ActiveSessionService` dispatches MCP requests to either `BotService` or `SessionRenderService`, and coordinates the shared `SessionPacketMonitor` used by `wait_for_packet`/`get_session_packets`. `RenderService` owns the shared renderer, version resolution, render metadata, and asset installation.

## Protocol/version notes

- Packet field names vary across Minecraft versions; `SessionController` reads packet field metadata from the bundled protocol data and handles legacy `onGround` vs modern `flags` movement packets, legacy vs modern clientbound position fields (`flags` teleport masking vs relative movement flags), and legacy `actionIdUsed`/`stateIdUsed` window clicks.
- The proxied session observer/controller requires a Mineflayer-supported Java version; launching a bot also uses Mineflayer's tested versions. `get_render_info` reports the supported/default bot versions.
- One Cheese window allows only one active Minecraft session: launching a bot while listening/connected is refused with `session_active`, and starting the proxy while a bot is active is refused with `session_active`.

## Limitations

- Proxied-session actions act on the live server and require the session observer to be ready (in world, play state).
- Filtering targets client movement/look conflicts and synthetic teleport confirmations; other client actions (chat, inventory clicks, close-window) continue to relay normally.
- Slot clicks send the authoritative click upstream; the real Minecraft client's inventory window updates from the server's normal `window_items` / `set_slot` responses.
- Walk/follow movement is tick-driven by Cheese rather than the vanilla client's local physics; pathfinding quality depends on the observer's loaded chunks/entities.
- Rendering is synchronous software rasterization intended for snapshots and panoramas, not video.
- The live packet journal keeps the most recent 2,000 packets per monitor (and clears the old source's events on each new session/bot launch); chat history keeps up to 100 messages. For long histories use the proxy capture and its search/export tools.
- All session inspection, wait, render, and action tools — including `get_position`, `get_window`, `get_inventory`, `get_scoreboard`, `get_chat`, `get_tab_list`, `get_entities`, `get_entity`, `get_block`, `find_blocks`, `wait_for_*`, `use_item`, `interact_block`, `place_block`, `break_block`, `attack_entity`, `interact_entity`, `respawn`, `get_syntax_packet`, `send_packet`, `send_unsafe_packet`, `click_slot`, `select_slot`, and `close_window` — are shared; only `launch_bot` and `disconnect_bot` are bot-only.
- `break_block` on a proxied session uses local dig-time estimation; very high-latency servers or custom dig-speed plugins may reject the finish packet, so use `wait_for_block` to confirm the result.
- `click_slot` mode 5 sends a single raw drag click, not a full vanilla drag start/add/end sequence.
