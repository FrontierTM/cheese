import type { McpServer, ToolAnnotations } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  BOT_PANORAMA_DEFAULT_FACE_HEIGHT,
  BOT_PANORAMA_DEFAULT_FACE_WIDTH,
  BOT_SCREENSHOT_DEFAULT_HEIGHT,
  BOT_SCREENSHOT_DEFAULT_WIDTH,
  BOT_SCREENSHOT_MAX_HEIGHT,
  BOT_SCREENSHOT_MAX_WIDTH,
  BOT_SCREENSHOT_MIN_HEIGHT,
  BOT_SCREENSHOT_MIN_WIDTH,
} from "@/main/bots/constants";
import { BotError } from "@/main/bots/errors";
import type {
  HudRenderOptions,
  PanoramaInput,
  PanoramaResult,
  ScreenshotInput,
  ScreenshotResult,
} from "@/main/bots/types";
import { beginTrackedCall, CheeseToolError, toolFailure } from "./toolUtils";

function appErrorFor(error: BotError) {
  return {
    code: error.code,
    title: error.title,
    message: error.message,
    ...(error.hint ? { hint: error.hint } : {}),
    ...(error.context ? { context: JSON.stringify(error.context) } : {}),
  };
}

/** Convert a BotError into the structured error shape MCP JSON tools return. */
export function toCheeseError(error: unknown): unknown {
  if (error instanceof BotError) return new CheeseToolError(appErrorFor(error));
  return error;
}

function imageToolFailure(title: string, error: unknown) {
  if (error instanceof BotError) return toolFailure(appErrorFor(error));
  return toolFailure({
    code: "tool_error",
    title: `${title} failed`,
    message: error instanceof Error ? error.message : String(error),
  });
}

export function registerImageTool<Shape extends z.ZodRawShape>(
  server: McpServer,
  name: string,
  config: {
    title: string;
    description: string;
    inputSchema: z.ZodObject<Shape>;
    annotations: ToolAnnotations;
  },
  handler: (args: z.infer<z.ZodObject<Shape>>) => Promise<ScreenshotResult | PanoramaResult>,
): void {
  server.registerTool(
    name,
    {
      title: config.title,
      description: config.description,
      inputSchema: config.inputSchema,
      annotations: config.annotations,
    },
    async (args) => {
      const call = beginTrackedCall(server, "tool", name);
      try {
        const result = await handler(args as z.infer<z.ZodObject<Shape>>);
        const { image, ...metadata } = result;
        call?.finish("ok");
        return {
          content: [
            {
              type: "image" as const,
              data: Buffer.from(image).toString("base64"),
              mimeType: result.mimeType,
            },
            {
              type: "text" as const,
              text: `${JSON.stringify(metadata, null, 2)}\n`,
            },
          ],
        };
      } catch (error) {
        call?.finish("error", error instanceof Error ? error.message : String(error));
        return imageToolFailure(config.title, error);
      }
    },
  );
}

const hudOptionsSchema = z
  .object({
    showChat: z.boolean().optional().describe("Draw chat history (default true)."),
    showScoreboard: z.boolean().optional().describe("Draw the sidebar scoreboard (default true)."),
    showBossBars: z.boolean().optional().describe("Draw boss bars (default true)."),
    showActionBar: z.boolean().optional().describe("Draw the action bar message (default true)."),
    showHotbar: z
      .boolean()
      .optional()
      .describe("Draw the hotbar, hearts, armor, hunger, air, and experience (default true)."),
    showMenu: z
      .boolean()
      .optional()
      .describe("Draw an open container/inventory menu (default true)."),
    showDialog: z
      .boolean()
      .optional()
      .describe("Draw an active 1.21.6+ dialog screen (default true)."),
    showTitle: z.boolean().optional().describe("Draw title and subtitle text (default true)."),
    showCrosshair: z.boolean().optional().describe("Draw the crosshair (default true)."),
    showEffects: z.boolean().optional().describe("Draw active potion effects (default true)."),
    showTabList: z
      .boolean()
      .optional()
      .describe("Draw the tab list overlay with header, footer, and ping (default false)."),
    showDebug: z
      .boolean()
      .optional()
      .describe("Draw a debug panel with coordinates and rotation (default false)."),
    debugLines: z
      .array(z.string().max(120))
      .max(12)
      .optional()
      .describe("Custom debug lines; only used when showDebug is true."),
  })
  .optional()
  .describe("HUD surface toggles. Omit to draw every active in-game HUD surface.");

function compactHudOptions(input: z.infer<typeof hudOptionsSchema>): HudRenderOptions | undefined {
  if (!input) return undefined;
  return {
    ...(input.showChat !== undefined ? { showChat: input.showChat } : {}),
    ...(input.showScoreboard !== undefined ? { showScoreboard: input.showScoreboard } : {}),
    ...(input.showBossBars !== undefined ? { showBossBars: input.showBossBars } : {}),
    ...(input.showActionBar !== undefined ? { showActionBar: input.showActionBar } : {}),
    ...(input.showHotbar !== undefined ? { showHotbar: input.showHotbar } : {}),
    ...(input.showMenu !== undefined ? { showMenu: input.showMenu } : {}),
    ...(input.showDialog !== undefined ? { showDialog: input.showDialog } : {}),
    ...(input.showTitle !== undefined ? { showTitle: input.showTitle } : {}),
    ...(input.showCrosshair !== undefined ? { showCrosshair: input.showCrosshair } : {}),
    ...(input.showEffects !== undefined ? { showEffects: input.showEffects } : {}),
    ...(input.showTabList !== undefined ? { showTabList: input.showTabList } : {}),
    ...(input.showDebug !== undefined ? { showDebug: input.showDebug } : {}),
    ...(input.debugLines !== undefined ? { debugLines: input.debugLines } : {}),
  };
}

function degreesToRadians(value: number | undefined): number | undefined {
  return value === undefined ? undefined : (value * Math.PI) / 180;
}

const renderFormatSchema = z
  .enum(["png", "jpeg"])
  .default("png")
  .describe("Image encoding returned in the MCP image content block (default png).");

const nametagModeSchema = z
  .enum(["vanilla", "all", "off"])
  .default("vanilla")
  .describe(
    "Entity nametag mode: vanilla (players + custom-name-visible entities), all (label every entity with its custom/display/type name), or off.",
  );

const saveFields = {
  save: z
    .boolean()
    .default(false)
    .describe("Also write the image to disk and return its path (default false)."),
  directory: z
    .string()
    .optional()
    .describe("Absolute folder for saved images; defaults to Downloads/Cheese."),
};

export const screenshotToolSchema = z.object({
  width: z
    .number()
    .int()
    .min(BOT_SCREENSHOT_MIN_WIDTH)
    .max(BOT_SCREENSHOT_MAX_WIDTH)
    .default(BOT_SCREENSHOT_DEFAULT_WIDTH)
    .describe("Image width in pixels (160–1920, default 640)."),
  height: z
    .number()
    .int()
    .min(BOT_SCREENSHOT_MIN_HEIGHT)
    .max(BOT_SCREENSHOT_MAX_HEIGHT)
    .default(BOT_SCREENSHOT_DEFAULT_HEIGHT)
    .describe("Image height in pixels (90–1080, default 360)."),
  view_distance: z
    .number()
    .int()
    .min(2)
    .max(8)
    .optional()
    .describe("Chunk render distance (2–8, default 4)."),
  yaw_degrees: z
    .number()
    .optional()
    .describe("Camera yaw override in degrees for this frame only."),
  pitch_degrees: z
    .number()
    .min(-90)
    .max(90)
    .optional()
    .describe("Camera pitch override in degrees for this frame only."),
  fov: z
    .number()
    .min(30)
    .max(110)
    .optional()
    .describe("Vertical field of view in degrees (default 70)."),
  include_hud: z
    .boolean()
    .default(true)
    .describe("Overlay the in-game HUD on the rendered world (default true)."),
  hud: hudOptionsSchema,
  nametags: nametagModeSchema,
  format: renderFormatSchema,
  quality: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("JPEG quality 1–100 (default 90; ignored for PNG)."),
  ...saveFields,
});

export const panoramaToolSchema = z.object({
  width: z
    .number()
    .int()
    .min(BOT_SCREENSHOT_MIN_WIDTH)
    .max(BOT_SCREENSHOT_MAX_WIDTH)
    .default(BOT_PANORAMA_DEFAULT_FACE_WIDTH)
    .describe("Width of each face in pixels (default 480)."),
  height: z
    .number()
    .int()
    .min(BOT_SCREENSHOT_MIN_HEIGHT)
    .max(BOT_SCREENSHOT_MAX_HEIGHT)
    .default(BOT_PANORAMA_DEFAULT_FACE_HEIGHT)
    .describe("Height of each face in pixels (default 270)."),
  faces: z
    .number()
    .int()
    .min(2)
    .max(8)
    .default(4)
    .describe("Number of horizontal faces around the horizon (2–8, default 4)."),
  view_distance: z
    .number()
    .int()
    .min(2)
    .max(8)
    .optional()
    .describe("Chunk render distance (2–8, default 4)."),
  start_yaw_degrees: z
    .number()
    .optional()
    .describe("Yaw of the first face in degrees (default 0, north)."),
  pitch_degrees: z
    .number()
    .min(-90)
    .max(90)
    .optional()
    .describe("Camera pitch in degrees for all faces."),
  fov: z
    .number()
    .min(30)
    .max(110)
    .optional()
    .describe("Vertical field of view in degrees (default 70)."),
  include_hud: z
    .boolean()
    .default(false)
    .describe("Overlay the HUD on every face (default false)."),
  hud: hudOptionsSchema,
  nametags: nametagModeSchema,
  format: renderFormatSchema,
  quality: z.number().int().min(1).max(100).optional(),
  ...saveFields,
});

type ScreenshotToolArgs = z.infer<typeof screenshotToolSchema>;
type PanoramaToolArgs = z.infer<typeof panoramaToolSchema>;

export function screenshotInputFromArgs(args: ScreenshotToolArgs): ScreenshotInput {
  const hud = compactHudOptions(args.hud);
  return {
    width: args.width,
    height: args.height,
    ...(args.view_distance !== undefined ? { viewDistance: args.view_distance } : {}),
    ...(args.yaw_degrees !== undefined ? { yawRadians: degreesToRadians(args.yaw_degrees) } : {}),
    ...(args.pitch_degrees !== undefined
      ? { pitchRadians: degreesToRadians(args.pitch_degrees) }
      : {}),
    ...(args.fov !== undefined ? { fov: args.fov } : {}),
    includeHud: args.include_hud,
    ...(hud ? { hud } : {}),
    nametags: args.nametags,
    format: args.format,
    ...(args.quality !== undefined ? { quality: args.quality } : {}),
    save: args.save,
    ...(args.directory !== undefined ? { directory: args.directory } : {}),
  };
}

export function panoramaInputFromArgs(args: PanoramaToolArgs): PanoramaInput {
  const hud = compactHudOptions(args.hud);
  return {
    width: args.width,
    height: args.height,
    faces: args.faces,
    ...(args.view_distance !== undefined ? { viewDistance: args.view_distance } : {}),
    ...(args.start_yaw_degrees !== undefined
      ? { startYawRadians: degreesToRadians(args.start_yaw_degrees) }
      : {}),
    ...(args.pitch_degrees !== undefined
      ? { pitchRadians: degreesToRadians(args.pitch_degrees) }
      : {}),
    ...(args.fov !== undefined ? { fov: args.fov } : {}),
    includeHud: args.include_hud,
    ...(hud ? { hud } : {}),
    nametags: args.nametags,
    format: args.format,
    ...(args.quality !== undefined ? { quality: args.quality } : {}),
    save: args.save,
    ...(args.directory !== undefined ? { directory: args.directory } : {}),
  };
}
