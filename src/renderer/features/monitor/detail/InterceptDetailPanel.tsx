import type { InterceptQueueItem } from "@shared/intercept";
import { ArrowLeft, Play, Trash2 } from "lucide-react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { DirectionChip, DirectionIcon, StateChip } from "@/renderer/components/ui/feedback/Badges";
import { InlineError } from "@/renderer/components/ui/feedback/InlineError";
import { Spinner } from "@/renderer/components/ui/feedback/Spinner";
import { Checkbox } from "@/renderer/components/ui/forms/Checkbox";
import { CodeEditor } from "@/renderer/components/ui/viewers/code/CodeEditor";
import { DIRECTION_META } from "@/renderer/lib/packets/protocol";
import {
  formatBytes,
  formatClock,
  formatDateTime,
  formatPacketId,
} from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";
import { DetailEmpty } from "./PacketDetailParts";
import { useInterceptPacketEditor } from "./useInterceptPacketEditor";

interface InterceptDetailHeaderProps {
  item: InterceptQueueItem;
  paused: boolean;
  edited: boolean;
  queuePosition: number;
  stacked: boolean;
  onBack: () => void;
}

function InterceptDetailHeader({
  item,
  paused,
  edited,
  queuePosition,
  stacked,
  onBack,
}: InterceptDetailHeaderProps) {
  const direction = DIRECTION_META[item.direction];

  return (
    <div className="flex shrink-0 items-start gap-3 border-b border-line px-4 py-3.5 sm:px-5">
      {stacked ? (
        <button
          type="button"
          onClick={onBack}
          className="mt-0.5 inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-line bg-surface-2 px-2 text-caption font-medium text-cream-dim outline-none transition-colors hover:border-line-strong hover:text-cream focus-visible:ring-2 focus-visible:ring-cheese/50"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          Packets
        </button>
      ) : null}

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <DirectionIcon
            direction={item.direction}
            className={cn("size-4 shrink-0", direction.text)}
          />
          <h2 className="min-w-0 truncate text-heading font-semibold text-cream" title={item.name}>
            {item.name}
          </h2>
          <span className="font-mono text-caption text-cream-faint">
            {formatPacketId(item.packetId)}
          </span>
          <span
            className={cn(
              "inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 text-micro font-medium leading-none",
              paused
                ? "border-amber-400/40 bg-amber-400/15 text-amber-100"
                : "border-line-strong bg-surface-3 text-cream-faint",
            )}
          >
            {paused ? "Paused" : "Queued"}
          </span>
          {edited ? (
            <span className="inline-flex shrink-0 items-center rounded border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-micro font-medium leading-none text-amber-200">
              Edited
            </span>
          ) : null}
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <DirectionChip direction={item.direction} />
          <StateChip state={item.state} />
          <span className="inline-flex flex-wrap items-center gap-x-1.5 font-mono text-caption tabular-nums text-cream-faint">
            <span>Java {item.version}</span>
            <span>·</span>
            <span title="Uncompressed payload size, including the packet ID">
              {formatBytes(item.length)}
            </span>
            <span>·</span>
            <span title={formatDateTime(item.timestamp)}>{formatClock(item.timestamp)}</span>
            <span>·</span>
            <span>Queue position {queuePosition}</span>
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * Monitor detail view for a held intercept packet: edit the paused head's JSON
 * and Resume/Drop it, or see why a queued packet is still waiting.
 */
export function InterceptDetailPanel({ stacked }: { stacked: boolean }) {
  const selectedInterceptId = useAppStore((state) => state.selectedInterceptId);
  const queue = useAppStore((state) => state.intercept.queue);
  const item = useAppStore((state) =>
    state.selectedInterceptId === null
      ? null
      : (state.intercept.queue.find((entry) => entry.id === state.selectedInterceptId) ?? null),
  );
  const selectInterceptPacket = useAppStore((state) => state.selectInterceptPacket);

  const paused = item?.status === "paused";
  const editor = useInterceptPacketEditor(selectedInterceptId, paused);

  if (!selectedInterceptId || !item) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <DetailEmpty />
      </div>
    );
  }

  const queuePosition = queue.findIndex((entry) => entry.id === item.id) + 1;

  if (!paused) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <InterceptDetailHeader
          item={item}
          paused={false}
          edited={false}
          queuePosition={queuePosition}
          stacked={stacked}
          onBack={() => selectInterceptPacket(null)}
        />
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-10 text-center">
          <h3 className="text-title font-semibold text-cream">Waiting in the intercept queue</h3>
          <p className="mt-1 max-w-[440px] font-minecraft text-body leading-relaxed text-cream-dim">
            This packet is frozen behind the paused packet. It becomes editable here if it also
            matches a pause rule after the paused packet is resumed.
          </p>
        </div>
        <div className="flex shrink-0 items-center border-t border-line bg-surface-2 px-4 py-2.5 sm:px-5">
          <p className="text-caption text-cream-faint">
            Only the paused packet can be edited. Resume or drop it first.
          </p>
        </div>
      </div>
    );
  }

  const handleEditorKeyDown = (event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.key !== "Enter") return;
    event.preventDefault();
    void editor.resume();
  };

  const { detail, jsonDraft, jsonError, actionError, busy, loading, loadError } = editor;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <InterceptDetailHeader
        item={item}
        paused
        edited={editor.edited}
        queuePosition={queuePosition}
        stacked={stacked}
        onBack={() => selectInterceptPacket(null)}
      />

      {loading ? (
        <div
          role="status"
          className="flex min-h-0 flex-1 items-center justify-center gap-2.5 px-6 py-10 text-body text-cream-dim"
        >
          <Spinner className="size-4" />
          Loading paused packet…
        </div>
      ) : loadError ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-10">
          <InlineError message={loadError} className="max-w-[460px]" />
        </div>
      ) : detail ? (
        <>
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line bg-amber-400/[0.04] px-4 py-2 sm:px-5">
            <p className="font-minecraft text-caption leading-relaxed text-amber-100/90">
              Paused in the proxy queue. Edit the JSON, then Resume to forward this packet and
              release the packets behind it.
            </p>
            <span className="font-mono text-caption text-cream-faint">
              JSON · {jsonDraft.split("\n").length} lines
            </span>
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-4 sm:px-5">
            {actionError ? <InlineError message={actionError} className="shrink-0" /> : null}

            <CodeEditor
              id="intercept-json"
              language="json"
              value={jsonDraft}
              onValueChange={editor.changeJsonDraft}
              onKeyDown={handleEditorKeyDown}
              invalid={Boolean(jsonError)}
              ariaLabel="Intercepted packet JSON"
              showLineNumbers
              wrapLines
              height="100%"
              className="min-h-[200px] flex-1"
              readOnly={busy !== null}
            />

            {jsonError ? (
              <InlineError message={jsonError} className="shrink-0" />
            ) : (
              <p className="shrink-0 font-minecraft text-label leading-relaxed text-cream-faint">
                BigInt fields use{" "}
                <code className="font-mono text-cream-dim">
                  {'{ "$cheese": "bigint", "v": "…" }'}
                </code>{" "}
                and bytes use{" "}
                <code className="font-mono text-cream-dim">
                  {'{ "$cheese": "bytes", "v": "hex" }'}
                </code>
                ; plain numbers and hex strings also work in those fields. Press Ctrl+Enter to
                Resume.
              </p>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-2 px-4 py-2.5 sm:px-5">
            <p className="hidden min-w-0 flex-1 text-caption text-cream-faint md:block">
              {jsonError
                ? "Fix the JSON error to resume this packet."
                : "Resume validates edited fields against the packet schema, then forwards it and releases queued traffic."}
            </p>
            <div className="ml-auto flex items-center gap-3">
              <label
                htmlFor="intercept-unsafe"
                className="inline-flex cursor-pointer items-center gap-1.5 text-caption text-cream-dim"
                title="Skip packet syntax validation and field normalization for this edited packet"
              >
                <Checkbox
                  id="intercept-unsafe"
                  checked={editor.unsafe}
                  onChange={(event) => editor.setUnsafe(event.currentTarget.checked)}
                  aria-label="Bypass packet validation (unsafe)"
                />
                Unsafe
              </label>
              <Button
                variant="rose"
                size="sm"
                icon={<Trash2 className="size-3.5" aria-hidden="true" />}
                loading={busy === "drop"}
                disabled={busy !== null && busy !== "drop"}
                title="Drop this packet without forwarding it"
                onClick={() => void editor.drop()}
              >
                Drop
              </Button>
              <Button
                variant="primary"
                size="sm"
                icon={<Play className="size-3.5" aria-hidden="true" />}
                loading={busy === "resume"}
                disabled={editor.resumeDisabled || busy === "drop"}
                title={
                  jsonError
                    ? "Fix the JSON error before resuming"
                    : editor.unsafe
                      ? "Forward this edited packet without syntax validation (Ctrl+Enter)"
                      : "Validate and forward this packet, releasing the queued traffic behind it (Ctrl+Enter)"
                }
                onClick={() => void editor.resume()}
              >
                Resume
              </Button>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
