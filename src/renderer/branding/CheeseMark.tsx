import {
  CHEESE_COLORS,
  CHEESE_HOLES,
  CHEESE_PAD,
  CHEESE_TRACE_SEGMENTS,
  CHEESE_TRACE_WIDTH,
  CHEESE_VIEWBOX,
  CHEESE_WEDGE_PATH,
} from "./geometry";

export interface CheeseMarkProps {
  /** Rendered width and height in pixels. Defaults to 64. */
  size?: number;
  /** Extra classes for the root `<svg>` (colour, margin, layout). */
  className?: string;
  /**
   * Accessible name. When provided the mark is exposed as `role="img"` with a
   * `<title>`; when omitted it is treated as decoration (`aria-hidden`).
   */
  title?: string;
}

/**
 * Static Cheese mark: flat orange wedge, cream circuit traces, square pin-1 pad
 * and three holes that double as nodes. Inline SVG, crisp at 16px and up.
 */
export function CheeseMark({ size = 64, className, title }: CheeseMarkProps) {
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
      <path fill={CHEESE_COLORS.orange} d={CHEESE_WEDGE_PATH} />
      <g
        fill="none"
        stroke={CHEESE_COLORS.cream}
        strokeWidth={CHEESE_TRACE_WIDTH}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {CHEESE_TRACE_SEGMENTS.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
      <rect {...CHEESE_PAD} fill={CHEESE_COLORS.cream} />
      {CHEESE_HOLES.map((hole) => (
        <circle key={`${hole.cx}:${hole.cy}`} {...hole} fill={CHEESE_COLORS.cream} />
      ))}
    </svg>
  );
}
