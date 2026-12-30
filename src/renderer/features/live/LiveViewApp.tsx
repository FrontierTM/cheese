import { DEFAULT_LIVE_VIEW_SETTINGS } from "@shared/live/liveView";
import { useToggle } from "usehooks-ts";
import { Spinner } from "@/renderer/components/ui/feedback/Spinner";
import { LiveViewControls } from "./LiveViewControls";
import { LiveViewHeader } from "./LiveViewHeader";
import { LiveViewStage } from "./LiveViewStage";
import { useLiveViewSettings } from "./useLiveViewSettings";
import { useLiveViewStream } from "./useLiveViewStream";

function LiveViewLoading() {
  return (
    <div className="app-canvas flex h-full items-center justify-center gap-2 text-label text-cream-dim">
      <Spinner className="size-4" />
      Preparing live view…
    </div>
  );
}

function LiveViewLoadError({ message }: { message: string }) {
  return (
    <div className="app-canvas flex h-full items-center justify-center p-6 text-center">
      <div className="max-w-[440px]">
        <p className="font-minecraft text-title text-rose-200">Could not load live view</p>
        <p className="mt-2 font-minecraft text-label leading-relaxed text-cream-faint">{message}</p>
      </div>
    </div>
  );
}

/**
 * Dedicated live view window: renders the active bot or proxied session as a
 * stream of packet-derived JPEG frames with configurable FPS, resolution,
 * view distance, and HUD options.
 */
export function LiveViewApp() {
  const { settings, loadError, saveError, updateSettings, resetSettings } = useLiveViewSettings();
  const [paused, togglePaused] = useToggle(false);
  const [panelOpen, togglePanel] = useToggle(true);
  const stream = useLiveViewStream(settings ?? DEFAULT_LIVE_VIEW_SETTINGS, paused);

  if (loadError) return <LiveViewLoadError message={loadError} />;
  if (!settings) return <LiveViewLoading />;

  return (
    <div className="app-canvas flex h-full flex-col overflow-hidden text-cream">
      <LiveViewHeader
        settings={settings}
        status={stream.status}
        paused={paused}
        meta={stream.meta}
        hasFrame={stream.frameSrc !== null}
        stats={stream.stats}
        panelOpen={panelOpen}
        onTogglePaused={togglePaused}
        onTogglePanel={togglePanel}
      />
      <div className="flex min-h-0 flex-1">
        <LiveViewStage
          status={stream.status}
          paused={paused}
          frameSrc={stream.frameSrc}
          meta={stream.meta}
          streamError={stream.streamError}
        />
        {panelOpen ? (
          <LiveViewControls
            settings={settings}
            onChange={updateSettings}
            onReset={resetSettings}
            saveError={saveError}
            warnings={stream.status.warnings}
          />
        ) : null}
      </div>
    </div>
  );
}
