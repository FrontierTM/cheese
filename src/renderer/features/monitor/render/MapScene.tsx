import type { MapIconRender, MapRenderScene } from "@shared/minecraft";
import { useEffect, useRef } from "react";

function rgbToCss(value: number): string {
  return `#${value.toString(16).padStart(6, "0")}`;
}

function markerColor(icon: MapIconRender): string {
  const type = icon.type.toLowerCase();
  if (type === "player" || type === "player_off_map" || type === "player_off_limits") {
    return "#ffffff";
  }
  if (type === "frame") return "#b07a45";
  if (type.includes("red")) return "#ff4d4d";
  if (type.includes("blue")) return "#5b8dff";
  if (type.includes("green") || type.includes("lime")) return "#65d65f";
  if (type.includes("yellow")) return "#ffe45c";
  if (type.includes("orange")) return "#ff9d43";
  if (type.includes("magenta") || type.includes("pink")) return "#ff72c8";
  if (type.includes("purple")) return "#b46cff";
  if (type.includes("cyan") || type.includes("light_blue")) return "#5fe1e8";
  if (type.includes("brown")) return "#9c6b46";
  if (type.includes("black")) return "#2a2a2a";
  if (type.includes("gray")) return "#a0a0a0";
  if (type === "target_x" || type === "red_x") return "#ff5555";
  if (type === "target_point") return "#ffffff";
  if (type === "mansion") return "#a8794e";
  if (type === "monument") return "#4fb2b8";
  return "#f4e7bd";
}

function MapTexture({ scene }: { scene: MapRenderScene }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    canvas.width = scene.width;
    canvas.height = scene.height;
    context.imageSmoothingEnabled = false;
    context.clearRect(0, 0, scene.width, scene.height);
    const image = context.createImageData(scene.width, scene.height);
    image.data.set(scene.pixels);
    context.putImageData(image, 0, 0);
  }, [scene]);

  return (
    <canvas
      ref={canvasRef}
      width={scene.width}
      height={scene.height}
      className="block h-full w-full"
      style={{
        imageRendering: "pixelated",
        backgroundColor: rgbToCss(scene.parchmentColor),
      }}
    />
  );
}

export function MapScene({ scene }: { scene: MapRenderScene }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-black/25 p-[4%]">
      <div className="relative flex max-h-full items-center justify-center">
        <div
          className="relative overflow-hidden rounded-[2px] border-[4px] border-[#2f2114] shadow-[0_10px_28px_-10px_rgb(0_0_0/0.85),inset_0_0_0_1px_rgb(255_255_255/0.08)]"
          style={{
            width: "min(52cqw, 330px)",
            aspectRatio: "1 / 1",
            backgroundColor: rgbToCss(scene.parchmentColor),
            backgroundImage:
              "radial-gradient(circle at 30% 25%, rgb(255 255 255 / 0.16), transparent 48%), repeating-linear-gradient(0deg, rgb(70 50 20 / 0.07) 0 1px, transparent 1px 4px), repeating-linear-gradient(90deg, rgb(70 50 20 / 0.07) 0 1px, transparent 1px 4px)",
          }}
        >
          <MapTexture scene={scene} />
          {scene.icons.map((icon) => (
            <span
              key={`${icon.type}-${icon.x}-${icon.y}-${icon.rotation}-${icon.label ?? ""}`}
              title={icon.label ? `${icon.label} (${icon.type})` : icon.type}
              className="pointer-events-none absolute block"
              style={{
                left: `${(icon.x / scene.width) * 100}%`,
                top: `${(icon.y / scene.height) * 100}%`,
                width: "clamp(7px, 1.7cqw, 13px)",
                aspectRatio: "1 / 1",
                backgroundColor: markerColor(icon),
                clipPath: "polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)",
                transform: `translate(-50%, -50%) rotate(${icon.rotation}deg)`,
                filter:
                  "drop-shadow(0 0 1px rgb(0 0 0 / 0.95)) drop-shadow(0 0 1px rgb(0 0 0 / 0.8))",
              }}
            />
          ))}
          <div className="pointer-events-none absolute inset-0 shadow-[inset_0_0_26px_rgb(24_16_4/0.35)]" />
          {!scene.hasPixelData ? (
            <div className="absolute inset-0 flex items-center justify-center bg-black/15">
              <span className="mc-preview-text rounded-sm bg-black/55 px-2 py-1 text-[clamp(8px,1.75cqw,13px)] text-white/85">
                No pixel data
              </span>
            </div>
          ) : null}
        </div>
        <div className="mc-preview-text absolute -bottom-[9%] left-1/2 -translate-x-1/2 whitespace-nowrap rounded-sm bg-black/50 px-2 py-0.5 text-[clamp(7px,1.5cqw,11px)] text-white/80">
          {scene.columns > 0 && scene.rows > 0
            ? scene.partial
              ? `${scene.columns}×${scene.rows} update @ ${scene.offsetX}, ${scene.offsetY}`
              : "128×128 map"
            : "Metadata update"}
          {scene.icons.length > 0
            ? ` · ${scene.icons.length} marker${scene.icons.length === 1 ? "" : "s"}`
            : ""}
        </div>
      </div>
    </div>
  );
}
