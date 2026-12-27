import { FolderOpen, Upload } from "lucide-react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Card } from "@/renderer/components/ui/layout/Card";
import { formatCount } from "@/renderer/lib/text/format";
import { useAppStore } from "@/renderer/store/appStore";

/**
 * Compact home entry point for saved captures. Captures stay inspectable
 * after disconnecting, and imported captures open in Monitor without listening.
 */
export function CapturesCard() {
  const packets = useAppStore((state) => state.packets);
  const openCaptureTransfer = useAppStore((state) => state.openCaptureTransfer);
  const setView = useAppStore((state) => state.setView);

  const sessionCount = new Set(packets.map((packet) => packet.sessionId)).size;
  const hasPackets = packets.length > 0;

  return (
    <Card className="px-4 py-3.5 sm:px-5">
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2.5">
        <div className="min-w-0 flex-1 basis-[260px]">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <h2 className="text-title font-semibold text-cream">Captures</h2>
            <span className="font-mono text-caption tabular-nums text-cream-faint">
              {hasPackets
                ? `${formatCount(packets.length)} ${packets.length === 1 ? "packet" : "packets"} · ${sessionCount} ${sessionCount === 1 ? "session" : "sessions"} in memory`
                : "No capture in memory"}
            </span>
          </div>
          <p className="mt-1 font-minecraft text-body leading-snug text-cream-faint">
            Import a saved Cheese <span className="font-mono text-cream-dim">.cheese</span> capture
            or ReplayMod <span className="font-mono text-cream-dim">.mcpr</span> replay to inspect
            it in the workbench.
          </p>
        </div>

        <div className="ml-auto flex shrink-0 flex-wrap items-center gap-2">
          <Button
            variant={hasPackets ? "outline" : "primary"}
            size="sm"
            icon={<Upload className="size-3.5" aria-hidden="true" />}
            onClick={() => openCaptureTransfer("import")}
          >
            Import capture
          </Button>
          {hasPackets ? (
            <Button
              variant="primary"
              size="sm"
              icon={<FolderOpen className="size-3.5" aria-hidden="true" />}
              onClick={() => setView("monitor")}
            >
              Open monitor
            </Button>
          ) : null}
        </div>
      </div>
    </Card>
  );
}
