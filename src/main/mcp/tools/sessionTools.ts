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
  registerImageTool(
    server,
    "session_screenshot",
    {
      title: "Render the active session's current game view",
      description:
        "Render the current first-person view of the Minecraft session connected through the Cheese proxy (not a Mineflayer bot), using the same packet-derived world rasterizer and full in-game HUD as bot_screenshot: scoreboard, boss bars, chat, action bar, title/subtitle, hotbar with item sprites, hearts/armor/hunger/air/XP, tab list, potion effects, open container menus, entities, display entities, nametags, and physics poses. The camera position and rotation follow the real client's movement packets. Returns PNG or JPEG MCP image content plus JSON metadata; optionally saves to disk. No screenshot is taken from the Minecraft client. Requires an active proxied session; a bot and a session cannot share a Cheese window.",
      inputSchema: screenshotToolSchema,
      annotations: WRITE_ANNOTATIONS,
    },
    (args) => backend.getSessionRenderService().captureScreenshot(screenshotInputFromArgs(args)),
  );

  registerImageTool(
    server,
    "session_panorama",
    {
      title: "Render a horizontal panorama of the active session",
      description:
        "Render a multi-face horizontal panorama (default 4 faces across 360° starting north) from the Minecraft session connected through the Cheese proxy using the same software rasterizer as session_screenshot. Returns one wide PNG/JPEG MCP image block; HUD overlay is optional (default off). Requires an active proxied session.",
      inputSchema: panoramaToolSchema,
      annotations: WRITE_ANNOTATIONS,
    },
    (args) => backend.getSessionRenderService().capturePanorama(panoramaInputFromArgs(args)),
  );

  registerImageTool(
    server,
    "screenshot",
    {
      title: "Render the active session or bot view",
      description:
        "Render the current game view of whichever Minecraft session is active in this window: the live Mineflayer bot when one is launched, otherwise the Minecraft session connected through the Cheese proxy. Accepts the same camera, HUD, nametag, format, and save options as bot_screenshot and session_screenshot. No screenshot is taken from a Minecraft client.",
      inputSchema: screenshotToolSchema,
      annotations: WRITE_ANNOTATIONS,
    },
    (args) => {
      const input = screenshotInputFromArgs(args);
      const bots = backend.getBotService();
      if (bots.hasActiveBot()) return bots.captureScreenshot(input);
      return backend.getSessionRenderService().captureScreenshot(input);
    },
  );

  registerImageTool(
    server,
    "panorama",
    {
      title: "Render a horizontal panorama of the active session or bot",
      description:
        "Render a multi-face horizontal panorama of whichever Minecraft session is active in this window: the live Mineflayer bot when one is launched, otherwise the Minecraft session connected through the Cheese proxy. Accepts the same options as bot_panorama and session_panorama.",
      inputSchema: panoramaToolSchema,
      annotations: WRITE_ANNOTATIONS,
    },
    (args) => {
      const input = panoramaInputFromArgs(args);
      const bots = backend.getBotService();
      if (bots.hasActiveBot()) return bots.capturePanorama(input);
      return backend.getSessionRenderService().capturePanorama(input);
    },
  );

  registerJsonTool(
    server,
    "get_session_state",
    {
      title: "Get the active proxied session's render state",
      description:
        "Return the active Cheese proxy session's render observer state: username, version, endpoint, readiness, camera position, dimension, vitals, warnings, and packet-derived HUD data when the session is ready to render. Use session_screenshot to render the view as an image.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () => {
      const service = backend.getSessionRenderService();
      const snapshot = service.getSnapshot();
      return { ...snapshot, hud: service.getActiveHud()?.hud ?? null };
    },
  );

  registerJsonTool(
    server,
    "get_session_hud",
    {
      title: "Get the active proxied session's HUD state",
      description:
        "Return the structured packet-derived HUD payload for the Minecraft session connected through the Cheese proxy: health, absorption, armor, hunger, air, experience, hotbar and offhand items, boss bars, scoreboards, chat history, action bar, title/subtitle, tab list, open menu, potion effects, and world time.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => {
      try {
        return await backend.getSessionRenderService().requireActiveHud();
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );
}
