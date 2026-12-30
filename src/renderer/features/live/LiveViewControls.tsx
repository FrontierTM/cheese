import {
  LIVE_VIEW_MAX_FOV,
  LIVE_VIEW_MAX_FPS,
  LIVE_VIEW_MAX_QUALITY,
  LIVE_VIEW_MAX_VIEW_DISTANCE,
  LIVE_VIEW_MIN_FOV,
  LIVE_VIEW_MIN_FPS,
  LIVE_VIEW_MIN_QUALITY,
  LIVE_VIEW_MIN_VIEW_DISTANCE,
  LIVE_VIEW_NAMETAG_MODES,
  LIVE_VIEW_RESOLUTION_PRESETS,
  type LiveViewNametagMode,
  type LiveViewSettings,
} from "@shared/live/liveView";
import { RotateCcw, TriangleAlert } from "lucide-react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Field } from "@/renderer/components/ui/forms/Field";
import { Select } from "@/renderer/components/ui/forms/select/Select";
import {
  LiveViewControlGroup,
  LiveViewRangeControl,
  LiveViewToggleRow,
} from "./LiveViewFormControls";
import { parseResolutionKey, resolutionKey } from "./liveViewModel";

const VIEW_DISTANCE_OPTIONS = Array.from(
  { length: LIVE_VIEW_MAX_VIEW_DISTANCE - LIVE_VIEW_MIN_VIEW_DISTANCE + 1 },
  (_, index) => {
    const distance = LIVE_VIEW_MIN_VIEW_DISTANCE + index;
    return { value: String(distance), label: `${distance} chunk${distance === 1 ? "" : "s"}` };
  },
);

const NAMETAG_LABELS: Record<LiveViewNametagMode, string> = {
  vanilla: "Vanilla (players + named mobs)",
  all: "All entities",
  off: "Off",
};

const NAMETAG_OPTIONS = LIVE_VIEW_NAMETAG_MODES.map((value) => ({
  value,
  label: NAMETAG_LABELS[value],
}));

const RESOLUTION_PRESET_OPTIONS = LIVE_VIEW_RESOLUTION_PRESETS.map((preset) => ({
  value: resolutionKey(preset.width, preset.height),
  label: preset.label,
}));

export interface LiveViewControlsProps {
  settings: LiveViewSettings;
  onChange: (patch: Partial<LiveViewSettings>) => void;
  onReset: () => void;
  saveError: string | null;
  warnings: string[];
}

function resolutionOptionsFor(width: number, height: number) {
  const current = resolutionKey(width, height);
  if (RESOLUTION_PRESET_OPTIONS.some((option) => option.value === current)) {
    return { current, options: RESOLUTION_PRESET_OPTIONS };
  }
  return {
    current,
    options: [
      ...RESOLUTION_PRESET_OPTIONS,
      { value: current, label: `Custom · ${width} × ${height}` },
    ],
  };
}

export function LiveViewControls({
  settings,
  onChange,
  onReset,
  saveError,
  warnings,
}: LiveViewControlsProps) {
  const { current: currentResolution, options: resolutionOptions } = resolutionOptionsFor(
    settings.width,
    settings.height,
  );

  return (
    <aside
      aria-label="Live view settings"
      className="flex w-[320px] shrink-0 flex-col overflow-y-auto border-l border-line bg-surface"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-title font-semibold text-cream">Stream settings</h2>
          <p className="mt-0.5 text-caption text-cream-faint">Saved automatically</p>
        </div>
        <Button
          variant="ghost"
          size="xs"
          icon={<RotateCcw className="size-3.5" aria-hidden="true" />}
          onClick={onReset}
          title="Reset live view settings to defaults"
        >
          Reset
        </Button>
      </div>

      <LiveViewControlGroup title="Stream">
        <LiveViewRangeControl
          id="live-fps"
          label="Frame rate"
          display={`${settings.fps} fps`}
          value={settings.fps}
          min={LIVE_VIEW_MIN_FPS}
          max={LIVE_VIEW_MAX_FPS}
          step={1}
          hint="Frames requested per second. Rendering runs in Cheese's main process, so higher FPS uses more CPU."
          onChange={(fps) => onChange({ fps })}
        />
        <Field
          id="live-resolution"
          label="Resolution"
          hint="Size of each rendered frame. Smaller frames render faster and transfer faster."
        >
          <Select
            id="live-resolution"
            value={currentResolution}
            options={resolutionOptions}
            onChange={(value) => {
              const parsed = parseResolutionKey(value);
              if (parsed) onChange(parsed);
            }}
            aria-label="Frame resolution"
          />
        </Field>
        <LiveViewRangeControl
          id="live-quality"
          label="JPEG quality"
          display={`${settings.quality}%`}
          value={settings.quality}
          min={LIVE_VIEW_MIN_QUALITY}
          max={LIVE_VIEW_MAX_QUALITY}
          step={5}
          hint="Lower quality produces smaller frames and slightly faster encoding."
          onChange={(quality) => onChange({ quality })}
        />
      </LiveViewControlGroup>

      <LiveViewControlGroup title="World">
        <Field id="live-view-distance" label="View distance">
          <Select
            id="live-view-distance"
            value={String(settings.viewDistance)}
            options={VIEW_DISTANCE_OPTIONS}
            onChange={(value) => onChange({ viewDistance: Number(value) })}
            aria-label="View distance in chunks"
          />
        </Field>
        <LiveViewRangeControl
          id="live-fov"
          label="Field of view"
          display={`${settings.fov}°`}
          value={settings.fov}
          min={LIVE_VIEW_MIN_FOV}
          max={LIVE_VIEW_MAX_FOV}
          step={5}
          onChange={(fov) => onChange({ fov })}
        />
        <Field id="live-nametags" label="Entity nametags">
          <Select
            id="live-nametags"
            value={settings.nametags}
            options={NAMETAG_OPTIONS}
            onChange={(nametags) => onChange({ nametags })}
            aria-label="Entity nametag mode"
          />
        </Field>
      </LiveViewControlGroup>

      <LiveViewControlGroup title="Overlay">
        <LiveViewToggleRow
          id="live-hud"
          label="In-game HUD"
          description="Hotbar, hearts, hunger, chat, scoreboard, boss bars, titles, and open menus."
          checked={settings.includeHud}
          onChange={(includeHud) => onChange({ includeHud })}
        />
        <LiveViewToggleRow
          id="live-tab-list"
          label="Tab list"
          description="Draw the player tab list with header, footer, and ping."
          checked={settings.includeHud && settings.showTabList}
          disabled={!settings.includeHud}
          onChange={(showTabList) => onChange({ showTabList })}
        />
        <LiveViewToggleRow
          id="live-debug"
          label="Debug overlay"
          description="Draw coordinates, rotation, session, and entity details."
          checked={settings.includeHud && settings.showDebug}
          disabled={!settings.includeHud}
          onChange={(showDebug) => onChange({ showDebug })}
        />
      </LiveViewControlGroup>

      <div className="mt-auto flex flex-col gap-2 border-t border-line px-4 py-4">
        {saveError ? (
          <p role="alert" className="text-caption leading-snug text-rose-300">
            {saveError}
          </p>
        ) : null}
        {warnings.length > 0 ? (
          <ul aria-label="Renderer notes" className="flex flex-col gap-1.5">
            {warnings.map((warning) => (
              <li
                key={warning}
                className="flex items-start gap-1.5 text-caption leading-snug text-amber-200/90"
              >
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <span>{warning}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="font-minecraft text-label leading-snug text-cream-faint">
          Frames come from the same packet-derived world and HUD renderer as screenshots, refreshed
          live for whichever bot or proxied session is active.
        </p>
      </div>
    </aside>
  );
}
