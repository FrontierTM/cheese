import type { Point3 } from "@shared/contracts/bots";
import { isRecord } from "@shared/validation/guards";
import { z } from "zod";

export const LIVE_VIEW_MIN_FPS = 1;
export const LIVE_VIEW_MAX_FPS = 30;
export const LIVE_VIEW_DEFAULT_FPS = 8;

export const LIVE_VIEW_MIN_WIDTH = 160;
export const LIVE_VIEW_MAX_WIDTH = 1280;
export const LIVE_VIEW_MIN_HEIGHT = 90;
export const LIVE_VIEW_MAX_HEIGHT = 720;
export const LIVE_VIEW_DEFAULT_WIDTH = 640;
export const LIVE_VIEW_DEFAULT_HEIGHT = 360;

export const LIVE_VIEW_MIN_VIEW_DISTANCE = 2;
export const LIVE_VIEW_MAX_VIEW_DISTANCE = 8;
export const LIVE_VIEW_DEFAULT_VIEW_DISTANCE = 4;

export const LIVE_VIEW_MIN_FOV = 30;
export const LIVE_VIEW_MAX_FOV = 110;
export const LIVE_VIEW_DEFAULT_FOV = 70;

export const LIVE_VIEW_MIN_QUALITY = 40;
export const LIVE_VIEW_MAX_QUALITY = 100;
export const LIVE_VIEW_DEFAULT_QUALITY = 80;

export const LIVE_VIEW_NAMETAG_MODES = ["vanilla", "all", "off"] as const;
export type LiveViewNametagMode = (typeof LIVE_VIEW_NAMETAG_MODES)[number];

const OVERLAY_TOGGLES_MESSAGE = "Live view overlay toggles must be true or false.";
const NAMETAGS_MESSAGE = "Choose vanilla, all, or off for entity nametags.";
const FRAME_SIZE_MESSAGE = `Keep the frame size between ${LIVE_VIEW_MIN_WIDTH} × ${LIVE_VIEW_MIN_HEIGHT} and ${LIVE_VIEW_MAX_WIDTH} × ${LIVE_VIEW_MAX_HEIGHT}.`;

/** Stream and renderer settings for the live view window, saved in `live-view.json`. */
export interface LiveViewSettings {
  /** Requested frames per second. */
  fps: number;
  width: number;
  height: number;
  viewDistance: number;
  fov: number;
  /** JPEG quality 40–100. */
  quality: number;
  includeHud: boolean;
  showTabList: boolean;
  showDebug: boolean;
  nametags: LiveViewNametagMode;
}

export const DEFAULT_LIVE_VIEW_SETTINGS: Readonly<LiveViewSettings> = {
  fps: LIVE_VIEW_DEFAULT_FPS,
  width: LIVE_VIEW_DEFAULT_WIDTH,
  height: LIVE_VIEW_DEFAULT_HEIGHT,
  viewDistance: LIVE_VIEW_DEFAULT_VIEW_DISTANCE,
  fov: LIVE_VIEW_DEFAULT_FOV,
  quality: LIVE_VIEW_DEFAULT_QUALITY,
  includeHud: true,
  showTabList: false,
  showDebug: false,
  nametags: "vanilla",
};

export interface LiveViewResolutionPreset {
  id: string;
  label: string;
  width: number;
  height: number;
}

export const LIVE_VIEW_RESOLUTION_PRESETS: readonly LiveViewResolutionPreset[] = [
  { id: "low", label: "Low · 320 × 180", width: 320, height: 180 },
  { id: "medium", label: "Medium · 480 × 270", width: 480, height: 270 },
  { id: "standard", label: "Standard · 640 × 360", width: 640, height: 360 },
  { id: "hd", label: "HD · 854 × 480", width: 854, height: 480 },
  { id: "wide", label: "Wide HD · 960 × 540", width: 960, height: 540 },
  { id: "full", label: "Full HD · 1280 × 720", width: 1280, height: 720 },
];

export type LiveViewSource = "bot" | "session";

export type LiveViewConnectionState = "idle" | "connecting" | "ready" | "error";

/** Live connection state for whichever session source currently owns the window. */
export interface LiveViewStatus {
  source: LiveViewSource | null;
  state: LiveViewConnectionState;
  username: string | null;
  version: string | null;
  message: string | null;
  warnings: string[];
}

export interface LiveViewFrameMeta {
  source: LiveViewSource;
  username: string;
  capturedAt: number;
  width: number;
  height: number;
  bytes: number;
  /** Wall time spent producing this frame, including rasterizing and JPEG encoding. */
  renderMs: number;
  position: Point3 | null;
  yawDegrees: number;
  pitchDegrees: number;
  warnings: string[];
}

export interface LiveViewFrame {
  imageBase64: string;
  mimeType: "image/jpeg";
  meta: LiveViewFrameMeta;
}

export type LiveViewRenderResponse =
  | { status: "frame"; frame: LiveViewFrame; live: LiveViewStatus }
  | { status: "unavailable"; live: LiveViewStatus }
  | { status: "error"; live: LiveViewStatus; message: string };

export interface LiveViewState {
  settings: LiveViewSettings;
  status: LiveViewStatus;
}

export function createIdleLiveViewStatus(): LiveViewStatus {
  return {
    source: null,
    state: "idle",
    username: null,
    version: null,
    message: null,
    warnings: [],
  };
}

const nametagModeSchema = z.enum(LIVE_VIEW_NAMETAG_MODES, { message: NAMETAGS_MESSAGE });

function clampedInteger(min: number, max: number, fallback: number) {
  return z.preprocess(
    (value) =>
      typeof value === "number" && Number.isFinite(value)
        ? Math.min(max, Math.max(min, Math.round(value)))
        : fallback,
    z.number().int(),
  );
}

function validatedInteger(min: number, max: number, message: string) {
  return z.number({ message }).int(message).min(min, message).max(max, message);
}

const persistedLiveViewSettingsSchema = z.object({
  fps: clampedInteger(LIVE_VIEW_MIN_FPS, LIVE_VIEW_MAX_FPS, LIVE_VIEW_DEFAULT_FPS),
  width: clampedInteger(LIVE_VIEW_MIN_WIDTH, LIVE_VIEW_MAX_WIDTH, LIVE_VIEW_DEFAULT_WIDTH),
  height: clampedInteger(LIVE_VIEW_MIN_HEIGHT, LIVE_VIEW_MAX_HEIGHT, LIVE_VIEW_DEFAULT_HEIGHT),
  viewDistance: clampedInteger(
    LIVE_VIEW_MIN_VIEW_DISTANCE,
    LIVE_VIEW_MAX_VIEW_DISTANCE,
    LIVE_VIEW_DEFAULT_VIEW_DISTANCE,
  ),
  fov: clampedInteger(LIVE_VIEW_MIN_FOV, LIVE_VIEW_MAX_FOV, LIVE_VIEW_DEFAULT_FOV),
  quality: clampedInteger(LIVE_VIEW_MIN_QUALITY, LIVE_VIEW_MAX_QUALITY, LIVE_VIEW_DEFAULT_QUALITY),
  includeHud: z.boolean().catch(DEFAULT_LIVE_VIEW_SETTINGS.includeHud),
  showTabList: z.boolean().catch(DEFAULT_LIVE_VIEW_SETTINGS.showTabList),
  showDebug: z.boolean().catch(DEFAULT_LIVE_VIEW_SETTINGS.showDebug),
  nametags: nametagModeSchema.catch(DEFAULT_LIVE_VIEW_SETTINGS.nametags),
});

const liveViewSettingsInputSchema = z.object({
  fps: validatedInteger(
    LIVE_VIEW_MIN_FPS,
    LIVE_VIEW_MAX_FPS,
    `Keep FPS between ${LIVE_VIEW_MIN_FPS} and ${LIVE_VIEW_MAX_FPS}.`,
  ),
  width: validatedInteger(LIVE_VIEW_MIN_WIDTH, LIVE_VIEW_MAX_WIDTH, FRAME_SIZE_MESSAGE),
  height: validatedInteger(LIVE_VIEW_MIN_HEIGHT, LIVE_VIEW_MAX_HEIGHT, FRAME_SIZE_MESSAGE),
  viewDistance: validatedInteger(
    LIVE_VIEW_MIN_VIEW_DISTANCE,
    LIVE_VIEW_MAX_VIEW_DISTANCE,
    `Keep view distance between ${LIVE_VIEW_MIN_VIEW_DISTANCE} and ${LIVE_VIEW_MAX_VIEW_DISTANCE} chunks.`,
  ),
  fov: validatedInteger(
    LIVE_VIEW_MIN_FOV,
    LIVE_VIEW_MAX_FOV,
    `Keep field of view between ${LIVE_VIEW_MIN_FOV}° and ${LIVE_VIEW_MAX_FOV}°.`,
  ),
  quality: validatedInteger(
    LIVE_VIEW_MIN_QUALITY,
    LIVE_VIEW_MAX_QUALITY,
    `Keep JPEG quality between ${LIVE_VIEW_MIN_QUALITY} and ${LIVE_VIEW_MAX_QUALITY}.`,
  ),
  includeHud: z.boolean({ message: OVERLAY_TOGGLES_MESSAGE }),
  showTabList: z.boolean({ message: OVERLAY_TOGGLES_MESSAGE }),
  showDebug: z.boolean({ message: OVERLAY_TOGGLES_MESSAGE }),
  nametags: nametagModeSchema,
});

/** Coerce persisted or untrusted live-view settings into safe, supported values. */
export function sanitizeLiveViewSettings(value: unknown): LiveViewSettings {
  const parsed = persistedLiveViewSettingsSchema.safeParse(value);
  return parsed.success ? parsed.data : { ...DEFAULT_LIVE_VIEW_SETTINGS };
}

export type ReadLiveViewSettingsResult =
  { ok: true; settings: LiveViewSettings } | { ok: false; message: string };

/** Strictly validate a live-view settings payload sent over RPC. */
export function readLiveViewSettingsInput(value: unknown): ReadLiveViewSettingsResult {
  if (!isRecord(value)) {
    return { ok: false, message: "Live view settings are malformed." };
  }
  const parsed = liveViewSettingsInputSchema.safeParse(value);
  if (!parsed.success) {
    return {
      ok: false,
      message: parsed.error.issues[0]?.message ?? "Check the live view settings.",
    };
  }
  return { ok: true, settings: parsed.data };
}
