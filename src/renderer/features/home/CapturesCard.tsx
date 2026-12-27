import { Archive, FolderOpen, Upload } from "lucide-react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Card } from "@/renderer/components/ui/layout/Card";
import { IconTile } from "@/renderer/components/ui/layout/IconTile";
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
    <Card className="px-4 py-3 sm:px-5">
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2.5">
        <IconTile icon={Archive} tone="neutral" size="sm" />

        <div className="min-w-0 flex-1 basis-[260px]">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[13.5px] font-semibold leading-tight tracking-[-0.01em] text-cream">
              Captures
            </h2>
            <span className="rounded-full border border-line bg-surface-2/60 px-2 py-0.5 font-mono text-[10px] tabular-nums leading-none text-cream-dim">
              {hasPackets
                ? `${formatCount(packets.length)} ${packets.length === 1 ? "packet" : "packets"} · ${sessionCount} ${sessionCount === 1 ? "session" : "sessions"} in memory`
                : "No capture in memory"}
            </span>
          </div>
          <p className="mt-1 text-[11.5px] leading-snug text-cream-faint">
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
