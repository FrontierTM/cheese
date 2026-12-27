import { useId } from "react";
import { cn } from "@/renderer/lib/ui/cn";

interface WordmarkLetter {
  id: string;
  /** Left offset inside the 310 × 72 viewBox. */
  x: number;
  /** 44 × 58 letter face. */
  face: string;
  cracks: readonly string[];
}

const FACE = "#c9c5bd";
const FACE_HIGHLIGHT = "#dcd8d1";
const FACE_FACET = "#d2cec7";
const FACE_SHADE = "#b4afa8";
const FACE_LOWER = "#a6a19a";
const CRACK = "#5e5a55";
const OUTLINE = "#302d2a";
const SIDE_MID = "#7e7972";
const SIDE_DARK = "#45413d";

const LETTERS: readonly WordmarkLetter[] = [
  {
    id: "c",
    x: 2,
    face: "M8 0H36L44 8V20H31V12H13V46H31V38H44V50L36 58H8L0 50V8Z",
    cracks: ["M6 5H20V9H28", "M4 22V40H9", "M18 52H33V55", "M34 42V50H39"],
  },
  {
    id: "h",
    x: 53,
    face: "M0 0H13V24H31V0H44V58H31V36H13V58H0Z",
    cracks: ["M5 6V20H9", "M36 8V19", "M18 28H27V32", "M4 40V52H9", "M35 39V50H40"],
  },
  {
    id: "e1",
    x: 104,
    face: "M0 0H44V12H13V23H36V34H13V46H44V58H0Z",
    cracks: ["M20 4H36V9", "M4 14V24H9", "M20 27H31", "M4 36V48H10", "M24 51H37V55"],
  },
  {
    id: "e2",
    x: 155,
    face: "M0 0H44V12H13V23H36V34H13V46H44V58H0Z",
    cracks: ["M6 8H18V4", "M4 18V28H9", "M22 29H34V33", "M5 40V51H11", "M28 50H39V54"],
  },
  {
    id: "s",
    x: 206,
    face: "M8 0H36L44 8V14H13V26H38L44 32V50L36 58H8L0 50V46H31V38H0V8Z",
    cracks: ["M18 4H34V10", "M4 18V25H9", "M22 29H36V34", "M4 49H22V54", "M36 40V50"],
  },
  {
    id: "e3",
    x: 257,
    face: "M0 0H44V12H13V23H36V34H13V46H44V58H0Z",
    cracks: ["M8 9H19V5", "M22 29H36", "M5 42H14V54", "M30 50H41V54"],
  },
];

export interface CheeseWordmarkProps {
  /** Rendered height in pixels; width follows the 310:72 aspect ratio. */
  height?: number;
  className?: string;
  /**
   * Accessible name. When provided the wordmark is exposed as `role="img"`;
   * when omitted it is treated as decoration (`aria-hidden`).
   */
  title?: string;
}

function LetterShape({ letter, x, y }: { letter: WordmarkLetter; x: number; y: number }) {
  return <path d={letter.face} transform={`translate(${letter.x + x} ${2 + y})`} />;
}

/**
 * Blocky stone wordmark for "CHEESE", drawn in the chunky extruded style of the
 * Minecraft logo: grey slab faces, flat facet shading, cracks, and a two-step
 * dark extrusion. Original letterforms — no game assets are bundled.
 */
export function CheeseWordmark({ height = 44, className, title }: CheeseWordmarkProps) {
  const uid = useId().replace(/:/g, "");
  const width = Math.round((height * 310) / 72);

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 310 72"
      width={width}
      height={height}
      className={cn("block shrink-0", className)}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {title ? <title>{title}</title> : null}

      <g fill={SIDE_DARK}>
        {LETTERS.map((letter) => (
          <LetterShape key={letter.id} letter={letter} x={6} y={10} />
        ))}
      </g>
      <g fill={SIDE_MID}>
        {LETTERS.map((letter) => (
          <LetterShape key={letter.id} letter={letter} x={3} y={5} />
        ))}
      </g>

      {LETTERS.map((letter) => (
        <g key={letter.id} transform={`translate(${letter.x} 2)`}>
          <clipPath id={`${uid}-${letter.id}`}>
            <path d={letter.face} />
          </clipPath>
          <path
            d={letter.face}
            fill={FACE}
            stroke={OUTLINE}
            strokeWidth={1.4}
            strokeLinejoin="miter"
          />
          <g clipPath={`url(#${uid}-${letter.id})`}>
            <rect x={0} y={0} width={44} height={6} fill={FACE_HIGHLIGHT} />
            <rect x={0} y={52} width={44} height={6} fill={FACE_LOWER} />
            <path d="M25 0H44V17L34 7Z" fill={FACE_FACET} />
            <path d="M0 33L10 43V58H0Z" fill={FACE_SHADE} />
            <g
              fill="none"
              stroke={CRACK}
              strokeWidth={1.5}
              strokeLinecap="square"
              strokeLinejoin="miter"
            >
              {letter.cracks.map((crack) => (
                <path key={crack} d={crack} />
              ))}
            </g>
          </g>
          <path
            d={letter.face}
            fill="none"
            stroke={OUTLINE}
            strokeWidth={1.4}
            strokeLinejoin="miter"
          />
        </g>
      ))}
    </svg>
  );
}
