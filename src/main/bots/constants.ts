export const MINECRAFT_BOT_DEFAULT_MAX_HEALTH = 20;

export const MINECRAFT_BOT_MAX_ACTIVE = 4;
export const MINECRAFT_BOT_MAX_SESSIONS = 16;
export const MINECRAFT_BOT_DEFAULT_VERSION = "1.21.4";
export const BOT_RENDERER_VERSION = "1.21.4";

export const BOT_RENDER_BEDROCK_REF = "v1.21.50.7";
export const BOT_RENDER_BEDROCK_URL = "https://github.com/Mojang/bedrock-samples.git";
export const BOT_RENDER_BEDROCK_PATHS = [
  "resource_pack/entity",
  "resource_pack/materials",
  "resource_pack/models",
  "resource_pack/render_controllers",
  "resource_pack/textures/entity",
] as const;

export const BOT_DEFAULT_VIEW_DISTANCE = 4;
export const BOT_MIN_VIEW_DISTANCE = 2;
export const BOT_MAX_VIEW_DISTANCE = 8;

export const BOT_SCREENSHOT_DEFAULT_WIDTH = 640;
export const BOT_SCREENSHOT_DEFAULT_HEIGHT = 360;
export const BOT_SCREENSHOT_MIN_WIDTH = 160;
export const BOT_SCREENSHOT_MAX_WIDTH = 1920;
export const BOT_SCREENSHOT_MIN_HEIGHT = 90;
export const BOT_SCREENSHOT_MAX_HEIGHT = 1080;

export const BOT_PANORAMA_DEFAULT_FACE_WIDTH = 480;
export const BOT_PANORAMA_DEFAULT_FACE_HEIGHT = 270;
export const BOT_PANORAMA_MAX_FACES = 8;

export const BOT_CHAT_HISTORY_LIMIT = 100;
export const BOT_CONTROL_NAMES = [
  "forward",
  "back",
  "left",
  "right",
  "jump",
  "sneak",
  "sprint",
] as const;
