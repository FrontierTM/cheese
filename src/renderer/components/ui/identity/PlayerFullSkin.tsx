import { renderSkinIsometric } from "@daidr/minecraft-skin-renderer/canvas2d";
import type { PacketPlayerSkin } from "@shared/contracts/models";
import { useEffect, useRef, useState } from "react";
import { isLegacySkin, loadSkinImage } from "@/renderer/lib/entities/skinImage";
import { cn } from "@/renderer/lib/ui/cn";
import { PlayerHeadIcon } from "./PlayerHeadIcon";

export interface PlayerFullSkinProps {
  skin: Pick<PacketPlayerSkin, "uuid" | "name" | "skinUrl" | "slim">;
  /** Canvas pixel scale (1 MC pixel = scale screen px); default 3. */
  scale?: number;
  className?: string;
}

/**
 * Full-body isometric player render for the hovered/selected player detail,
 * using the public @daidr/minecraft-skin-renderer Canvas2D backend. Falls back
 * to the head avatar when no skin is available or rendering fails.
 */
export function PlayerFullSkin({ skin, scale = 3, className }: PlayerFullSkinProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [failed, setFailed] = useState(false);
  const skinUrl = skin.skinUrl;

  useEffect(() => {
    if (!skinUrl) return;
    setFailed(false);
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    void loadSkinImage(skinUrl)
      .then((image) => {
        if (cancelled) return undefined;
        return renderSkinIsometric(canvas, {
          skin: image,
          slim: skin.slim === true,
          scale,
          showOverlay: !isLegacySkin(image),
          overlayInflated: false,
        });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [skinUrl, skin.slim, scale]);

  if (!skinUrl || failed) {
    return <PlayerHeadIcon skin={skin} size={56} className={className} />;
  }

  const label = skin.name ? `${skin.name} full skin` : "Player full skin";
  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={label}
      title={label}
      className={cn("block shrink-0", className)}
      style={{ imageRendering: "pixelated" }}
    />
  );
}
