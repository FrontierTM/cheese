import type { EntityRenderScene } from "@shared/minecraft";
import { Box, Crosshair, Skull } from "lucide-react";
import { EntityIcon } from "@/renderer/components/ui/identity/EntityIcon";
import { PlayerFullSkin } from "@/renderer/components/ui/identity/PlayerFullSkin";
import { cn } from "@/renderer/lib/ui/cn";
import { MinecraftText } from "./MinecraftText";

const ACTION_TONE: Record<EntityRenderScene["action"], string> = {
  spawn: "border-emerald-300/35 bg-emerald-950/70 text-emerald-100",
  update: "border-sky-300/35 bg-sky-950/70 text-sky-100",
  remove: "border-rose-300/35 bg-rose-950/70 text-rose-100",
};

function formatDegrees(value: number | null): string | null {
  if (value === null) return null;
  return `${Number.isInteger(value) ? value : value.toFixed(1)}°`;
}

function EntityFigure({ scene }: { scene: EntityRenderScene }) {
  if (scene.action === "remove") {
    return (
      <div className="relative flex h-[clamp(76px,18cqw,128px)] w-[clamp(76px,18cqw,128px)] items-center justify-center">
        <div className="mc-preview-slot-dark absolute inset-0 rounded-sm opacity-70" />
        <Skull className="relative size-[46%] text-rose-200/80" aria-hidden="true" />
        <Crosshair className="absolute size-[70%] text-rose-400/40" aria-hidden="true" />
      </div>
    );
  }
  if (scene.entityType === "player" && scene.skinUrl) {
    return (
      <div className="flex h-[clamp(90px,21cqw,150px)] items-center justify-center">
        <PlayerFullSkin
          skin={{
            uuid: scene.uuid ?? "preview-player",
            name: scene.playerName ?? scene.entityName,
            skinUrl: scene.skinUrl,
            slim: scene.slim,
          }}
          scale={3}
          className="max-h-full w-auto"
        />
      </div>
    );
  }
  if (scene.entityType) {
    return (
      <div className="flex h-[clamp(90px,21cqw,150px)] items-center justify-center">
        <EntityIcon
          type={scene.entityType}
          size={128}
          className="rounded-sm border border-black/50 shadow-[0_10px_20px_-10px_rgb(0_0_0/0.9)]"
        />
      </div>
    );
  }
  return (
    <div className="flex h-[clamp(90px,21cqw,150px)] w-[clamp(90px,21cqw,150px)] items-center justify-center rounded-sm border border-black/50 bg-surface-3 text-cream-dim shadow-[0_10px_20px_-10px_rgb(0_0_0/0.9)]">
      <Box className="size-1/2" aria-hidden="true" />
    </div>
  );
}

export function EntityScene({ scene }: { scene: EntityRenderScene }) {
  const rotationRows: Array<{ label: string; value: string }> = [];
  const yaw = formatDegrees(scene.rotation.yaw);
  const pitch = formatDegrees(scene.rotation.pitch);
  const headYaw = formatDegrees(scene.rotation.headYaw);
  if (yaw !== null) rotationRows.push({ label: "Yaw", value: yaw });
  if (pitch !== null) rotationRows.push({ label: "Pitch", value: pitch });
  if (headYaw !== null) rotationRows.push({ label: "Head yaw", value: headYaw });

  const detailRows = [...scene.details];
  for (const row of rotationRows) {
    if (!detailRows.some((entry) => entry.label === row.label)) detailRows.push(row);
  }
  const metadataRows = scene.metadata.slice(0, 6);
  const extraMetadata = Math.max(0, scene.metadata.length - metadataRows.length);
  const equipmentRows = scene.equipment.slice(0, 5);
  const hasPanel =
    detailRows.length > 0 ||
    metadataRows.length > 0 ||
    equipmentRows.length > 0 ||
    scene.removedIds.length > 0;

  return (
    <div className="absolute inset-0 flex items-center justify-center bg-black/30 p-[3.5%]">
      <div className="flex w-full max-w-[94%] items-stretch gap-[2.5%]">
        <div className="relative flex min-w-0 flex-1 flex-col items-center justify-center rounded-sm border border-white/10 bg-black/35 px-[3%] py-[2.5%]">
          <span
            className={cn(
              "mc-preview-text absolute left-[3%] top-[4%] rounded-sm border px-1.5 py-0.5 text-[clamp(6px,1.35cqw,10px)] uppercase tracking-wide",
              ACTION_TONE[scene.action],
            )}
          >
            {scene.action}
          </span>
          <div className="flex max-w-full flex-col items-center gap-[clamp(3px,1cqw,9px)]">
            <div className="mc-preview-text max-w-full rounded-sm bg-black/60 px-2 py-0.5 text-center text-[clamp(9px,2.1cqw,16px)] text-white">
              {scene.nameRuns ? (
                <MinecraftText runs={scene.nameRuns} className="mc-preview-text" />
              ) : (
                scene.entityName
              )}
            </div>
            <div className="relative flex flex-col items-center">
              <EntityFigure scene={scene} />
              <div
                className="mt-[-6%] h-[clamp(8px,2.2cqw,15px)] w-[clamp(72px,18cqw,132px)] rounded-[50%]"
                style={{
                  background:
                    "radial-gradient(ellipse at center, rgb(0 0 0 / 0.55), transparent 72%)",
                }}
              />
            </div>
          </div>
          <div className="mc-preview-text absolute bottom-[3%] left-1/2 max-w-[92%] -translate-x-1/2 truncate rounded-sm bg-black/45 px-1.5 py-0.5 text-center text-[clamp(6px,1.3cqw,10px)] text-white/70">
            {scene.event}
            {scene.entityId !== null ? ` · entity #${scene.entityId}` : ""}
          </div>
        </div>

        {hasPanel ? (
          <div className="flex w-[44%] shrink-0 flex-col gap-[clamp(3px,0.9cqw,7px)] overflow-hidden rounded-sm border border-white/10 bg-black/55 p-[clamp(6px,1.7cqw,13px)]">
            <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-[2%]">
              <span className="mc-preview-text truncate text-[clamp(8px,1.8cqw,13px)] text-white/90">
                {scene.entityType ? scene.entityType.replaceAll("_", " ") : scene.entityName}
              </span>
              {scene.playerName ? (
                <span className="mc-preview-text shrink-0 text-[clamp(7px,1.5cqw,11px)] text-cyan-200/85">
                  {scene.playerName}
                </span>
              ) : null}
            </div>

            {scene.removedIds.length > 0 ? (
              <div className="flex flex-wrap gap-1">
                {scene.removedIds.slice(0, 10).map((id) => (
                  <span
                    key={id}
                    className="mc-preview-text rounded-sm bg-rose-950/60 px-1.5 py-0.5 text-[clamp(7px,1.45cqw,11px)] text-rose-100/90"
                  >
                    #{id}
                  </span>
                ))}
              </div>
            ) : null}

            {detailRows.length > 0 ? (
              <div className="flex flex-col gap-[1px]">
                {detailRows.slice(0, 6).map((row) => (
                  <div
                    key={`${row.label}-${row.value}`}
                    className="flex items-baseline justify-between gap-2"
                  >
                    <span className="font-mono text-[clamp(6px,1.3cqw,9px)] uppercase tracking-wide text-white/40">
                      {row.label}
                    </span>
                    <span className="mc-preview-text min-w-0 truncate text-right text-[clamp(7px,1.55cqw,11px)] text-white/85">
                      {row.value}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}

            {metadataRows.length > 0 ? (
              <div className="flex flex-col gap-[1px] border-t border-white/10 pt-[2%]">
                <span className="font-mono text-[clamp(6px,1.25cqw,9px)] uppercase tracking-wide text-white/35">
                  Metadata
                </span>
                {metadataRows.map((row) => (
                  <div key={row.key} className="flex items-baseline justify-between gap-2">
                    <span className="shrink-0 text-[clamp(6px,1.3cqw,9px)] text-white/45">
                      {row.label}
                    </span>
                    <span className="mc-preview-text min-w-0 truncate text-right text-[clamp(7px,1.45cqw,11px)] text-white/80">
                      {row.value}
                    </span>
                  </div>
                ))}
                {extraMetadata > 0 ? (
                  <span className="font-mono text-[clamp(6px,1.2cqw,9px)] text-white/35">
                    +{extraMetadata} more metadata entr{extraMetadata === 1 ? "y" : "ies"}
                  </span>
                ) : null}
              </div>
            ) : null}

            {equipmentRows.length > 0 ? (
              <div className="flex flex-col gap-[1px] border-t border-white/10 pt-[2%]">
                <span className="font-mono text-[clamp(6px,1.25cqw,9px)] uppercase tracking-wide text-white/35">
                  Equipment
                </span>
                {equipmentRows.map((row) => (
                  <div key={row.slot} className="flex items-baseline justify-between gap-2">
                    <span className="shrink-0 text-[clamp(6px,1.3cqw,9px)] text-white/45">
                      {row.slot}
                    </span>
                    <span className="mc-preview-text min-w-0 truncate text-right text-[clamp(7px,1.45cqw,11px)] text-white/80">
                      {row.item}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
