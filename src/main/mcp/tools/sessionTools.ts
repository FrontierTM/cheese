import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AppService } from "@/main/app/AppService";
import {
  panoramaInputFromArgs,
  panoramaToolSchema,
  registerImageTool,
  screenshotInputFromArgs,
  screenshotToolSchema,
  toCheeseError,
} from "./imageToolSupport";
import { READ_ONLY_ANNOTATIONS, registerJsonTool, WRITE_ANNOTATIONS } from "./toolUtils";

export function registerSessionTools(server: McpServer, backend: AppService): void {
  registerJsonTool(
    server,
    "get_state",
    {
      title: "Get the active session state and HUD snapshot",
      description:
        "Return the state of whichever Minecraft session is active in this window: a launched Mineflayer bot or the Minecraft client session connected through the Cheese proxy. Includes source, connection info, position, readiness, packet-derived HUD data (boss bars, scoreboard, chat, action bar, title/subtitle, tab list, hotbar, inventory window/menu, effects), renderer asset status, and — for both bots and proxied sessions — navigation status, held controls, and nearby entities when available. Everything is read from the live packet stream; no Minecraft client screenshot is involved. For focused inspection use get_position, get_window, get_inventory, get_scoreboard, get_chat, get_tab_list, get_entities, get_entity, get_block, or find_blocks; for debugging use get_session_packets, clear_session_packets, search_syntax_packets, validate_packet, compare_packet_syntax, inject_client_packet, send_unsafe_packet raw_hex injection, wait_for_packet, wait_for_chat/window/scoreboard/entity/block, shared intercept tools, and the world action tools.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () => {
      try {
        return backend.getActiveSessionService().getState();
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "get_hud",
    {
      title: "Get the active session HUD state",
      description:
        "Return the structured HUD payload for the active Mineflayer bot or proxied Minecraft session: health, absorption, armor, hunger, air, experience, hotbar and offhand items, held item, boss bars, scoreboards, chat history, action bar, title/subtitle, tab list, open container/inventory menu, potion effects, and world time. Use screenshot to render the same state as an image, or the granular get_* inspection tools for individual pieces.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => {
      try {
        return await backend.getActiveSessionService().getHud();
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "get_render_info",
    {
      title: "Get renderer information",
      description:
        "Describe how bots and proxied sessions are rendered to images: software rasterizer engine, HUD feature coverage, optional entity asset pack status/path, supported Mineflayer versions, and default versions. Includes why no native canvas or Minecraft screenshot is needed.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => {
      try {
        return await backend.getActiveSessionService().getRenderInfo();
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "install_render_assets",
    {
      title: "Install entity render assets",
      description:
        "Download the optional Mojang bedrock-samples pack (tag v1.21.50.7, sparse checkout of a few MB) into Cheese's data folder so players and mobs render with models and textures in bot and proxied-session screenshots. Terrain, items, and HUD render without it. Requires git and network access to github.com; never bundles Mojang assets.",
      inputSchema: z.object({}),
      annotations: WRITE_ANNOTATIONS,
    },
    async () => {
      try {
        return await backend.getActiveSessionService().installRenderAssets();
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerImageTool(
    server,
    "screenshot",
    {
      title: "Render the active bot or session view",
      description:
        "Render the current first-person view of whichever Minecraft session is active in this window: the live Mineflayer bot when one is launched, otherwise the Minecraft session connected through the Cheese proxy. Uses the packet-derived prismarine world and overlays the full in-game HUD: scoreboard, boss bars, chat, action bar, title/subtitle, hotbar with item sprites, hearts/armor/hunger/air/XP, tab list, potion effects, and any open container/inventory menu. Renders every entity type: Bedrock mobs/players (or proxy bodies without the optional asset pack), entity nametags, block/item/text display entities, falling blocks, primed TNT, dropped items, projectiles, physics-driven poses, boats, minecarts, item frames, paintings, and more. Returns PNG or JPEG directly as MCP image content plus JSON metadata; optionally saves it to disk. No screenshot is taken from a Minecraft client.",
      inputSchema: screenshotToolSchema,
      annotations: WRITE_ANNOTATIONS,
    },
    (args) => backend.getActiveSessionService().captureScreenshot(screenshotInputFromArgs(args)),
  );

  registerImageTool(
    server,
    "panorama",
    {
      title: "Render a horizontal panorama of the active bot or session",
      description:
        "Render a multi-face horizontal panorama (default 4 faces across 360° starting north) of whichever Minecraft session is active: the live Mineflayer bot when one is launched, otherwise the Minecraft session connected through the Cheese proxy. Uses the same software rasterizer, returned as one wide PNG/JPEG MCP image block. Includes all entity types, display/falling-block entities, physics poses, and nametags on each face. Replaces native-canvas panorama plugins. HUD overlay is optional (default off); save to disk optionally.",
      inputSchema: panoramaToolSchema,
      annotations: WRITE_ANNOTATIONS,
    },
    (args) => backend.getActiveSessionService().capturePanorama(panoramaInputFromArgs(args)),
  );
}
