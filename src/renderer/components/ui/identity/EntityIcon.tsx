import { entityCategory, entityDisplayName } from "@shared/entities/entityMeta";
import {
  Box,
  Bug,
  Circle,
  CloudLightning,
  Crosshair,
  Image as ImageIcon,
  type LucideIcon,
  MapPin,
  Package,
  Sparkles,
  UserRound,
} from "lucide-react";
import type { CSSProperties } from "react";
import { ENTITY_ATLAS, entityAtlasCell } from "@/renderer/lib/entities/entityAtlas";
import { cn } from "@/renderer/lib/ui/cn";

const CATEGORY_ICONS: Record<string, LucideIcon> = {
  Player: UserRound,
  Orb: Sparkles,
  Projectile: Crosshair,
  Vehicle: Package,
  Decoration: ImageIcon,
  Weather: CloudLightning,
  Item: Package,
  Block: Box,
  Static: MapPin,
  Other: Circle,
};

export interface EntityIconProps {
  type: string;
  /** Visible icon size in pixels (defaults to 24). */
  size?: number;
  className?: string;
}

/**
 * Small entity icon: uses the CC0 sprite atlas when the entity is covered and
 * falls back to a category Lucide icon for newer or non-mob entities.
 */
export function EntityIcon({ type, size = 24, className }: EntityIconProps) {
  const cell = entityAtlasCell(type);
  const label = entityDisplayName(type);
  const frameClass = cn(
    "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface-2 ring-1 ring-inset ring-line",
    className,
  );

  if (cell) {
    const style: CSSProperties = {
      width: size,
      height: size,
      backgroundImage: `url(${ENTITY_ATLAS.url})`,
      backgroundRepeat: "no-repeat",
      backgroundSize: `${size * ENTITY_ATLAS.columns}px ${size * ENTITY_ATLAS.rows}px`,
      backgroundPosition: `-${cell.column * size}px -${cell.row * size}px`,
      imageRendering: "pixelated",
    };
    return (
      <span
        role="img"
        aria-label={label}
        title={label}
        className={cn(frameClass, "bg-surface-3")}
        style={style}
      />
    );
  }

  const category = entityCategory(type);
  const FallbackIcon = CATEGORY_ICONS[category] ?? Bug;
  const iconSize = Math.max(12, Math.round(size * 0.58));
  return (
    <span
      role="img"
      aria-label={label}
      title={`${label} (${category.toLowerCase()})`}
      className={cn(frameClass, "text-cream-dim")}
      style={{ width: size, height: size }}
    >
      <FallbackIcon style={{ width: iconSize, height: iconSize }} aria-hidden="true" />
    </span>
  );
}
