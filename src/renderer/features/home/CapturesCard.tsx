import { Archive, FolderOpen, Upload } from "lucide-react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Card } from "@/renderer/components/ui/layout/Card";
import { IconTile } from "@/renderer/components/ui/layout/IconTile";
import { formatCount } from "@/renderer/lib/text/format";
import { useAppStore } from "@/renderer/store/appStore";

/**
 * Home entry point for saved captures. Captures stay inspectable after
 * disconnecting, and imported captures open in Monitor without listening.
 */
export function CapturesCard() {
  const packets = useAppStore((state) => state.packets);
  const openCaptureTransfer = useAppStore((state) => state.openCaptureTransfer);
  const setView = useAppStore((state) => state.setView);

  const sessionCount = new Set(packets.map((packet) => packet.sessionId)).size;

  return (
    <Card className="p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-4">
        <IconTile icon={Archive} tone="neutral" />

        <div className="min-w-0 flex-1 basis-[280px]">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[17px] font-semibold leading-tight tracking-[-0.015em] text-cream">
              Captures
            </h2>
            <span className="rounded-full border border-line bg-surface-2/60 px-2.5 py-0.5 font-mono text-[10.5px] tabular-nums text-cream-dim">
              {packets.length > 0
                ? `${formatCount(packets.length)} ${packets.length === 1 ? "packet" : "packets"} · ${sessionCount} ${sessionCount === 1 ? "session" : "sessions"} in memory`
                : "No capture in memory"}
            </span>
          </div>
          <p className="mt-1.5 max-w-[680px] text-[12.5px] leading-relaxed text-cream-dim">
            Import a saved Cheese <span className="font-mono">.cheese</span> capture or ReplayMod{" "}
            <span className="font-mono">.mcpr</span> replay to inspect it in the workbench. Whole
            captures keep both directions and every captured version; ReplayMod exports one
            session&apos;s clientbound stream.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            variant={packets.length > 0 ? "outline" : "primary"}
            size="sm"
            icon={<Upload className="size-3.5" aria-hidden="true" />}
            onClick={() => openCaptureTransfer("import")}
          >
            Import capture
          </Button>
          {packets.length > 0 ? (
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
