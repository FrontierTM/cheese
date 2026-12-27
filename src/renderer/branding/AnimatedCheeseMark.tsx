import { motion, useReducedMotion } from "motion/react";
import { useId } from "react";
import { CheeseMark } from "./CheeseMark";
import {
  CHEESE_COLORS,
  CHEESE_CYCLE_SECONDS,
  CHEESE_DIM_OPACITY,
  CHEESE_HOLES,
  CHEESE_PAD,
  CHEESE_TRACE_PATH,
  CHEESE_TRACE_WIDTH,
  CHEESE_VIEWBOX,
  CHEESE_WEDGE_PATH,
  CHEESE_TIMELINE as T,
} from "./geometry";

export interface AnimatedCheeseMarkProps {
  /** Rendered width and height in pixels. Defaults to 64. */
  size?: number;
  /** Extra classes for the root `<svg>` (colour, margin, layout). */
  className?: string;
  /**
   * Accessible name. When provided the mark is exposed as `role="img"` with a
   * `<title>`; when omitted it is treated as decoration (`aria-hidden`).
   */
  title?: string;
  /**
   * Whether the loop plays. Pass `false` to hold the static rest state.
   * Defaults to `true`. Users who prefer reduced motion always get the static
   * mark, regardless of this prop.
   */
  playing?: boolean;
}

/** Shared loop settings; the keyframe `times` carry the choreography. */
const LOOP = {
  duration: CHEESE_CYCLE_SECONDS,
  ease: "linear",
  repeat: Infinity,
} as const;

/** SVG transforms on circles/rects pivot around the element's own centre. */
const NODE_STYLE = {
  transformBox: "fill-box",
  transformOrigin: "center",
} as const;

/**
 * Pad/hole choreography: full at rest, dim while the trace rewinds, pop as the
 * signal arrives, settle back to rest.
 */
function nodeAnimation(
  node: { dimEnd: number; peak: number; settle: number },
  dimScale: number,
  peakScale: number,
  dimOpacity: number = CHEESE_DIM_OPACITY,
) {
  return {
    animate: {
      opacity: [1, 1, dimOpacity, dimOpacity, 1, 1, 1],
      scale: [1, 1, dimScale, dimScale, peakScale, 1, 1],
    },
    transition: {
      ...LOOP,
      times: [0, T.restEnd, T.rewindEnd, node.dimEnd, node.peak, node.settle, 1],
    },
  };
}

const PAD_ANIMATION = nodeAnimation(T.pad, 0.94, 1.18, 0.42);
const [HOLE_A, HOLE_B, HOLE_C] = CHEESE_HOLES;
const HOLE_ANIMATIONS = [
  { hole: HOLE_A, ...nodeAnimation(T.holeA, 0.92, 1.16) },
  { hole: HOLE_B, ...nodeAnimation(T.holeB, 0.92, 1.16) },
  { hole: HOLE_C, ...nodeAnimation(T.holeC, 0.9, 1.22) },
] as const;

/**
 * Animated Cheese mark, driven by Motion on the same 4.6s timeline as
 * cheese-mark-animated.svg:
 *
 * 1. rest, then the trace rewinds and the nodes dim
 * 2. the trace draws from the pin-1 pad through holes A -> B -> C
 * 3. each pad/hole pulses as the signal reaches it
 * 4. a scan beam sweeps across the clipped wedge
 * 5. the mark rests for the remainder of the loop
 */
export function AnimatedCheeseMark({
  size = 64,
  className,
  title,
  playing = true,
}: AnimatedCheeseMarkProps) {
  const reduceMotion = useReducedMotion();
  const clipId = `cheese-scan-${useId().replace(/:/g, "")}`;

  if (!playing || reduceMotion) {
    return <CheeseMark size={size} className={className} title={title} />;
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={CHEESE_VIEWBOX}
      width={size}
      height={size}
      className={className}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {title ? <title>{title}</title> : null}
      <defs>
        <clipPath id={clipId}>
          <path d={CHEESE_WEDGE_PATH} />
        </clipPath>
      </defs>

      <path fill={CHEESE_COLORS.orange} d={CHEESE_WEDGE_PATH} />

      {/* Scan beam, clipped to the wedge so it only lightens the orange body. */}
      <g clipPath={`url(#${clipId})`}>
        <motion.g
          animate={{ x: [-26, -26, 82, 82] }}
          transition={{ ...LOOP, times: [0, T.scanStart, T.scanEnd, 1] }}
        >
          <motion.g
            animate={{ opacity: [0, 0, 1, 1, 0, 0] }}
            transition={{
              ...LOOP,
              times: [0, T.scanStart, T.scanFadeIn, T.scanFadeOutStart, T.scanEnd, 1],
            }}
          >
            <g transform="skewX(16)">
              <rect
                x={-20}
                y={-4}
                width={20}
                height={72}
                fill={CHEESE_COLORS.cream}
                opacity={0.24}
              />
              <rect
                x={0}
                y={-4}
                width={2.4}
                height={72}
                fill={CHEESE_COLORS.cream}
                opacity={0.95}
              />
            </g>
          </motion.g>
        </motion.g>
      </g>

      {/* One continuous trace through the pad and hole centres; nodes paint over it. */}
      <motion.path
        d={CHEESE_TRACE_PATH}
        fill="none"
        stroke={CHEESE_COLORS.cream}
        strokeWidth={CHEESE_TRACE_WIDTH}
        strokeLinecap="round"
        strokeLinejoin="round"
        animate={{ pathLength: [1, 1, 0, 0, 1, 1] }}
        transition={{
          ...LOOP,
          times: [0, T.restEnd, T.rewindEnd, T.drawStart, T.drawEnd, 1],
        }}
      />

      <motion.rect
        {...CHEESE_PAD}
        fill={CHEESE_COLORS.cream}
        style={NODE_STYLE}
        {...PAD_ANIMATION}
      />

      {HOLE_ANIMATIONS.map(({ hole, ...animation }) => (
        <motion.circle
          key={`${hole.cx}:${hole.cy}`}
          {...hole}
          fill={CHEESE_COLORS.cream}
          style={NODE_STYLE}
          {...animation}
        />
      ))}
    </svg>
  );
}
