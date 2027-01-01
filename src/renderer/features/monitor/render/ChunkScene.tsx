import type { ChunkRenderScene } from "@shared/minecraft";
import { useEffect, useRef } from "react";

const CANVAS_WIDTH = 640;
const CANVAS_HEIGHT = 420;
const TILE_WIDTH = 32;
const TILE_HEIGHT = 16;

function parseHexColor(color: string | null): [number, number, number] {
  if (!color) return [136, 136, 136];
  const hex = color.replace(/^#/, "");
  const value = Number.parseInt(hex, 16);
  if (!Number.isFinite(value)) return [136, 136, 136];
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

function shade(color: string | null, factor: number): string {
  const [red, green, blue] = parseHexColor(color);
  const clamp = (value: number) => Math.max(0, Math.min(255, Math.round(value * factor)));
  return `rgb(${clamp(red)} ${clamp(green)} ${clamp(blue)})`;
}

function lighten(color: string | null, amount: number): string {
  const [red, green, blue] = parseHexColor(color);
  const clamp = (value: number) => Math.max(0, Math.min(255, Math.round(value + 255 * amount)));
  return `rgb(${clamp(red)} ${clamp(green)} ${clamp(blue)})`;
}

function drawPolygon(
  context: CanvasRenderingContext2D,
  points: ReadonlyArray<readonly [number, number]>,
  fill: string,
  stroke?: string,
): void {
  if (points.length === 0) return;
  context.beginPath();
  context.moveTo(points[0]![0], points[0]![1]);
  for (let index = 1; index < points.length; index += 1) {
    context.lineTo(points[index]![0], points[index]![1]);
  }
  context.closePath();
  context.fillStyle = fill;
  context.fill();
  if (stroke) {
    context.strokeStyle = stroke;
    context.lineWidth = 0.7;
    context.stroke();
  }
}

function drawEmptyPlane(context: CanvasRenderingContext2D): void {
  for (let sum = 0; sum <= 30; sum += 1) {
    for (let x = 0; x < 16; x += 1) {
      const z = sum - x;
      if (z < 0 || z >= 16) continue;
      const cx = CANVAS_WIDTH / 2 + (x - z) * (TILE_WIDTH / 2);
      const cy = 250 + (x + z) * (TILE_HEIGHT / 2);
      const n: [number, number] = [cx, cy - TILE_HEIGHT / 2];
      const e: [number, number] = [cx + TILE_WIDTH / 2, cy];
      const s: [number, number] = [cx, cy + TILE_HEIGHT / 2];
      const w: [number, number] = [cx - TILE_WIDTH / 2, cy];
      drawPolygon(
        context,
        [n, e, s, w],
        (x + z) % 2 === 0 ? "#334d34" : "#3b593c",
        "rgb(0 0 0 / 0.25)",
      );
    }
  }
}

function drawChunk(context: CanvasRenderingContext2D, scene: ChunkRenderScene): void {
  context.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  const columns = scene.columns.filter(
    (column): column is typeof column & { height: number } => column.height !== null,
  );
  if (columns.length === 0) {
    drawEmptyPlane(context);
    return;
  }

  let minHeight = Number.POSITIVE_INFINITY;
  let maxHeight = Number.NEGATIVE_INFINITY;
  for (const column of columns) {
    minHeight = Math.min(minHeight, column.height);
    maxHeight = Math.max(maxHeight, column.height);
  }
  const heightRange = Math.max(1, maxHeight - minHeight + 1);
  const baseY = minHeight - 1;
  const blockHeight = Math.max(5, Math.min(13, 178 / heightRange));
  const baseDepth = 15 * (TILE_HEIGHT / 2) + TILE_HEIGHT / 2;

  let topMost = Number.POSITIVE_INFINITY;
  for (const column of columns) {
    const relativeTop =
      (column.x + column.z) * (TILE_HEIGHT / 2) -
      (column.height - baseY) * blockHeight -
      TILE_HEIGHT / 2;
    topMost = Math.min(topMost, relativeTop);
  }
  const contentHeight = baseDepth - topMost;
  const offsetY = (CANVAS_HEIGHT - contentHeight) / 2 - topMost;
  const originX = CANVAS_WIDTH / 2;

  // Soft ground shadow under the chunk slab.
  const shadowCenterY = offsetY + baseDepth - 10;
  context.save();
  context.beginPath();
  context.ellipse(originX, shadowCenterY, 245, 26, 0, 0, Math.PI * 2);
  context.fillStyle = "rgb(0 0 0 / 0.22)";
  context.fill();
  context.restore();

  const ordered = [...columns].sort(
    (left, right) => left.x + left.z - (right.x + right.z) || left.x - right.x,
  );

  for (const column of ordered) {
    const depth = (column.height - baseY) * blockHeight;
    const cx = originX + (column.x - column.z) * (TILE_WIDTH / 2);
    const cy =
      offsetY + (column.x + column.z) * (TILE_HEIGHT / 2) - (column.height - baseY) * blockHeight;
    const n: [number, number] = [cx, cy - TILE_HEIGHT / 2];
    const e: [number, number] = [cx + TILE_WIDTH / 2, cy];
    const s: [number, number] = [cx, cy + TILE_HEIGHT / 2];
    const w: [number, number] = [cx - TILE_WIDTH / 2, cy];
    const down = (point: [number, number]): [number, number] => [point[0], point[1] + depth];

    // Left and right vertical faces.
    drawPolygon(context, [w, s, down(s), down(w)], shade(column.color, 0.72), "rgb(0 0 0 / 0.16)");
    drawPolygon(context, [s, e, down(e), down(s)], shade(column.color, 0.52), "rgb(0 0 0 / 0.16)");

    // Subtle block-layer seams on the walls.
    const layers = Math.max(1, Math.round(column.height - baseY));
    if (layers > 1) {
      context.save();
      context.strokeStyle = "rgb(0 0 0 / 0.12)";
      context.lineWidth = 0.6;
      for (let layer = 1; layer < layers; layer += 1) {
        const yOffset = layer * blockHeight;
        context.beginPath();
        context.moveTo(w[0], w[1] + yOffset);
        context.lineTo(s[0], s[1] + yOffset);
        context.lineTo(e[0], e[1] + yOffset);
        context.stroke();
      }
      context.restore();
    }

    // Top face with a soft highlight.
    drawPolygon(context, [n, e, s, w], shade(column.color, 1), "rgb(0 0 0 / 0.2)");
    const inset = 0.72;
    const inner: Array<[number, number]> = [
      [cx, cy - (TILE_HEIGHT / 2) * inset],
      [cx + (TILE_WIDTH / 2) * inset, cy],
      [cx, cy + (TILE_HEIGHT / 2) * inset],
      [cx - (TILE_WIDTH / 2) * inset, cy],
    ];
    drawPolygon(context, inner, lighten(column.color, 0.07));
  }
}

function ChunkCanvas({ scene }: { scene: ChunkRenderScene }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    canvas.width = CANVAS_WIDTH;
    canvas.height = CANVAS_HEIGHT;
    drawChunk(context, scene);
  }, [scene]);

  return (
    <canvas
      ref={canvasRef}
      width={CANVAS_WIDTH}
      height={CANVAS_HEIGHT}
      className="block h-full w-full"
      style={{ objectFit: "contain" }}
    />
  );
}

export function ChunkScene({ scene }: { scene: ChunkRenderScene }) {
  const legend = scene.blockCounts.slice(0, 4);
  return (
    <div className="absolute inset-0">
      <ChunkCanvas scene={scene} />
      <div className="mc-preview-text absolute left-[3%] top-[5%] rounded-sm bg-black/50 px-2 py-1 text-[clamp(7px,1.5cqw,11px)] text-white/85">
        Chunk {scene.chunkX}, {scene.chunkZ}
        {scene.hasBlockData ? ` · ${scene.nonEmptySections}/${scene.sectionCount} sections` : ""}
      </div>
      {legend.length > 0 ? (
        <div className="absolute right-[3%] top-[5%] flex min-w-[110px] flex-col gap-[2px] rounded-sm border border-white/10 bg-black/55 px-2 py-1.5">
          <span className="font-mono text-[clamp(6px,1.3cqw,9px)] uppercase tracking-wide text-white/45">
            Surface blocks
          </span>
          {legend.map((entry) => (
            <div key={entry.block} className="flex items-center gap-1.5">
              <span
                className="size-[clamp(6px,1.4cqw,10px)] shrink-0 border border-black/50"
                style={{ backgroundColor: entry.color }}
              />
              <span className="mc-preview-text min-w-0 flex-1 truncate text-[clamp(6px,1.35cqw,10px)] text-white/85">
                {entry.block.replaceAll("_", " ")}
              </span>
              <span className="font-mono text-[clamp(6px,1.3cqw,9px)] text-white/50">
                {entry.count}
              </span>
            </div>
          ))}
        </div>
      ) : null}
      {!scene.hasBlockData ? (
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="mc-preview-text max-w-[70%] rounded-sm bg-black/55 px-3 py-2 text-center text-[clamp(8px,1.75cqw,13px)] text-white/80">
            {scene.reason ?? "Chunk block data is unavailable."}
          </span>
        </div>
      ) : null}
    </div>
  );
}
