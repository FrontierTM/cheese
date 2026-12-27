/**
 * Cheese brand tokens and mark geometry.
 *
 * Single source of truth for the inline SVG components. The values mirror
 * assets/branding/cheese-mark.svg and cheese-mark-animated.svg on a 64-unit
 * grid: a 45-degree wedge, three shrinking holes linked by 45/90-degree circuit
 * traces, and a square pin-1 pad.
 */

export const CHEESE_COLORS = {
  /** Primary wedge fill. */
  orange: "#FF8A1F",
  /** App tile, dark surfaces, type on light backgrounds. */
  ink: "#090B0D",
  /** Traces, pads, holes and wordmark. */
  cream: "#FFF4E6",
  /** Tagline and signal accents. */
  amber: "#FFB454",
  /** Raised dark panels. */
  surface: "#11151A",
} as const;

export type CheeseColor = (typeof CHEESE_COLORS)[keyof typeof CHEESE_COLORS];

export const CHEESE_VIEWBOX = "0 0 64 64" as const;

/** Rounded 45-degree cheese wedge: corners 8 / 8 / 3, 45-degree tip at bottom right. */
export const CHEESE_WEDGE_PATH =
  "M19.66 17.66A8 8 0 0 0 6 23.31V52A8 8 0 0 0 14 60H54.76A3 3 0 0 0 56.88 54.88Z";

export const CHEESE_TRACE_WIDTH = 3.6;

/** Trace segments as drawn in the static mark (pad -> hole A -> hole B -> hole C). */
export const CHEESE_TRACE_SEGMENTS = [
  "M13.5 22V30L22 38.5",
  "M22 38.5L30 46.5H35.5L37.5 48.5",
  "M37.5 48.5L43 54H46.6",
] as const;

/**
 * One continuous trace through the centre of each pad and hole. Used by the
 * animated mark so the signal draws on in a single pass; pads and holes are
 * painted on top of it exactly like they are on top of the static segments.
 */
export const CHEESE_TRACE_PATH = "M13.5 22V30L22 38.5L30 46.5H35.5L37.5 48.5L43 54H46.6";

/** Square pin-1 input pad that starts the trace. */
export const CHEESE_PAD = {
  x: 10.5,
  y: 19,
  width: 6,
  height: 6,
  rx: 1.5,
} as const;

/** Cheese holes, which double as circuit pads / nodes. */
export const CHEESE_HOLES = [
  { cx: 22, cy: 38.5, r: 8 },
  { cx: 37.5, cy: 48.5, r: 5 },
  { cx: 46.6, cy: 54, r: 2.7 },
] as const;

/** Duration of one full trace -> nodes -> scan -> rest loop, in seconds. */
export const CHEESE_CYCLE_SECONDS = 4.6;

/**
 * Normalised (0-1 of the loop) keyframe times shared by the Motion component
 * and cheese-mark-animated.svg. Callers normally do not need these.
 */
export const CHEESE_TIMELINE = {
  restEnd: 0.02,
  rewindEnd: 0.08,
  drawStart: 0.11,
  drawEnd: 0.228,
  scanStart: 0.27,
  scanEnd: 0.38,
  pad: { dimEnd: 0.106, peak: 0.119, settle: 0.136 },
  holeA: { dimEnd: 0.14, peak: 0.162, settle: 0.186 },
  holeB: { dimEnd: 0.191, peak: 0.21, settle: 0.232 },
  holeC: { dimEnd: 0.219, peak: 0.236, settle: 0.26 },
  scanFadeIn: 0.276,
  scanFadeOutStart: 0.374,
} as const;

/** Opacity the pads/holes dim to while the trace is rewound. */
export const CHEESE_DIM_OPACITY = 0.38;
