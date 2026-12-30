# Bots, proxied sessions, rendering, and session control

Cheese can render packet-derived game views and drive actions for two mutually exclusive session sources in one Cheese window:

- a **Mineflayer bot** launched by Cheese (`launch_bot`), and
- a **real Minecraft client session** connected through the Cheese proxy.

The shared tools in `src/main/mcp/tools/` and services in `src/main/bots/` pick whichever session is active. Only `launch_bot` and `disconnect_bot` are bot-only.

## Shared MCP tool surface

| Capability | Tools | Works with |
| --- | --- | --- |
| Launch/disconnect a bot | `launch_bot`, `disconnect_bot` | Mineflayer bot only |
| Inspect state | `get_state`, `get_hud` | Bot or proxied session |
| Render images | `screenshot`, `panorama` | Bot or proxied session |
| Renderer metadata/assets | `get_render_info`, `install_render_assets` | Bot or proxied session (no active session required) |
| Drive the player | `bot_chat`, `bot_look`, `bot_control`, `bot_walk_to`, `bot_follow`, `bot_stop`, `bot_click_slot`, `bot_close_window` | Bot or proxied session |

`get_state` returns a `source` field:

- `"bot"` for a launched Mineflayer bot, with `active`, `ready`, `bot`, `hud`, `nearbyEntities`, `controls`, `navigation`, and `render`.
- `"session"` for a proxied client session, with `active`, `ready`, `username`, endpoint info, position, dimension, vitals, warnings, `hud`, `controls`, `navigation`, `nearbyEntities`, and `render`.
- `null` when nothing is active, with `active: false`, `hud: null`, and renderer status.

`get_hud` returns `{ hud }` for either source. Action tools return the same result shapes for both sources, adding `username`/`position` where applicable.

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
  - `bot_chat`: `chat_message` / `chat_command` (signed through `ChatSigner` when chat signing is active; whisper uses `/tell <player> <message>`).
  - `bot_look`: serverbound `look` packet with absolute or look-at rotation.
  - `bot_control`: held movement controls driven at 20 Hz with `position_look` packets; sprint/sneak use `entity_action` or version-gated `player_input`.
  - `bot_walk_to` / `bot_follow`: `mineflayer-pathfinder` computes an A* route against the packet-fed session world; Cheese advances along the path and sends `position_look` updates. `wait: false`, arrival, timeout, stop, and replacement navigation work like the bot navigator.
  - `bot_click_slot`: tracks `window_items` / `set_slot` state IDs and sends `window_click` with the same `changedSlots`/`cursorItem` (or legacy `action`/`item`) fields Mineflayer uses.
  - `bot_close_window`: sends serverbound `close_window` and a synthetic clientbound close to the local client.
- **Client synchronization:** after Cheese changes position or rotation, it sends a synthetic clientbound `position` packet to the real Minecraft client with the authoritative position, yaw, and pitch. Synthetic teleports use tracked IDs starting at `0x40000000`.
- **Conflict filtering:** while Cheese owns movement (walk/follow/held controls) or while a synthetic teleport sync is pending, the proxy runs a local-play packet filter before forwarding:
  - `teleport_confirm` packets for Cheese's synthetic teleport IDs are dropped; confirmations for real server teleports pass through.
  - Client `position`, `position_look`, `look`, and `flying` packets that do not match Cheese's authoritative position/rotation (within small tolerance) are dropped.
  - Matching client movement packets are allowed through and clear the pending sync lock.
  - When no Cheese action owns movement, normal client movement updates the authoritative state and passes through. A synthetic sync leaves a short pending-sync lock if the client has not echoed yet; a matching echo clears it.
- **State tracking:** `SessionController` tracks authoritative position/yaw/pitch/onGround, server teleports (including relative flags), player rotation packets, window state IDs, controls, navigation, and pending synthetic teleports.

`SessionRenderService` owns the observer and controller for the active proxied session and exposes shared action methods. `ActiveSessionService` dispatches MCP requests to either `BotService` or `SessionRenderService`. `RenderService` owns the shared renderer, version resolution, render metadata, and asset installation.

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
