import { renderAvatar } from "@daidr/minecraft-skin-renderer/canvas2d";
import type { PacketPlayerSkin } from "@shared/contracts/models";
import { useEffect, useRef, useState } from "react";
import { isLegacySkin, loadSkinImage } from "@/renderer/lib/entities/skinImage";
import { cn } from "@/renderer/lib/ui/cn";
import { EntityIcon } from "./EntityIcon";

export interface PlayerHeadIconProps {
  skin: Pick<PacketPlayerSkin, "uuid" | "name" | "skinUrl">;
  /** Visible size in pixels; sizes divisible by 8 stay pixel-crisp. */
  size?: number;
  className?: string;
}

function PlayerHeadSkin({
  skin,
  size,
  className,
}: {
  skin: Pick<PacketPlayerSkin, "name" | "skinUrl">;
  size: number;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [failed, setFailed] = useState(false);
  const skinUrl = skin.skinUrl!;
  const scale = Math.max(1, Math.round(size / 8));
  const renderSize = 8 * scale;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    void loadSkinImage(skinUrl)
      .then((image) => {
        if (cancelled) return undefined;
        return renderAvatar(canvas, {
          skin: image,
          scale,
          // Old 64×32 skins have no outer layer; their unused region can be
          // opaque (for example Notch's skin), which would black out the face.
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
  }, [skinUrl, scale]);

  if (failed) {
    return <EntityIcon type="player" size={size} className={className} />;
  }

  const label = skin.name ? `${skin.name} player head` : "Player head";
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex shrink-0 overflow-hidden rounded-md bg-surface-3 ring-1 ring-inset ring-line",
        className,
      )}
      style={{ width: size, height: size }}
    >
      <canvas
        ref={canvasRef}
        width={renderSize}
        height={renderSize}
        className="block"
        style={{ width: size, height: size, imageRendering: "pixelated" }}
      />
    </span>
  );
}

/**
 * Renders a Minecraft player head from the skin texture URL received in
 * player-info / 1.7 named-entity-spawn packets using the public
 * @daidr/minecraft-skin-renderer Canvas2D renderer. Falls back to the default
 * player icon when no skin URL was captured or the texture cannot load.
 */
export function PlayerHeadIcon({ skin, size = 24, className }: PlayerHeadIconProps) {
  if (!skin.skinUrl) {
    return <EntityIcon type="player" size={size} className={className} />;
  }
  return <PlayerHeadSkin key={skin.skinUrl} skin={skin} size={size} className={className} />;
}
