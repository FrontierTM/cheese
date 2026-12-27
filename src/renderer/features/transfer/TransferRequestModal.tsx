import type { TransferDecision, TransferRequest } from "@shared/contracts/models";
import { Route, ShieldAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { Modal } from "@/renderer/components/ui/overlays/Modal";
import { formatEndpoint } from "@/renderer/lib/text/format";
import { useAppStore } from "@/renderer/store/appStore";

/**
 * Global host for server-initiated transfer redirect prompts. Requests are
 * answered one at a time in arrival order; closing or pressing Escape blocks
 * the pending transfer, while "Always allow" persists the preference.
 */
export function TransferRequestHost() {
  const requests = useAppStore((state) => state.transferRequests);
  const respondTransfer = useAppStore((state) => state.respondTransfer);
  const request = requests[0] ?? null;
  const [pending, setPending] = useState<TransferDecision | null>(null);
  const pendingRef = useRef(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset the pending decision when the active request changes
  useEffect(() => {
    pendingRef.current = false;
    setPending(null);
  }, [request?.id]);

  const handleRespond = async (decision: TransferDecision): Promise<boolean> => {
    const activeRequest = request;
    if (!activeRequest || pendingRef.current) return false;
    pendingRef.current = true;
    setPending(decision);
    const ok = await respondTransfer(activeRequest.id, decision);
    pendingRef.current = false;
    setPending(null);
    return ok;
  };

  return (
    <Modal
      open={request !== null}
      onClose={() => {
        if (request && !pendingRef.current) void handleRespond("deny");
      }}
      labelledBy="transfer-dialog-title"
      describedBy="transfer-dialog-desc"
      layer="top"
      className="max-w-[560px]"
    >
      {request ? (
        <TransferRequestDialog
          key={request.id}
          request={request}
          queueLength={requests.length - 1}
          pending={pending}
          onRespond={handleRespond}
        />
      ) : null}
    </Modal>
  );
}

function TransferRequestDialog({
  request,
  queueLength,
  pending,
  onRespond,
}: {
  request: TransferRequest;
  queueLength: number;
  pending: TransferDecision | null;
  onRespond: (decision: TransferDecision) => Promise<boolean>;
}) {
  const handleRespond = (decision: TransferDecision) => {
    if (pending) return;
    void onRespond(decision);
  };

  return (
    <div className="p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <Route className="mt-1 size-5 shrink-0 text-cheese-soft" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h2
            id="transfer-dialog-title"
            className="text-page font-semibold leading-tight text-cream"
          >
            Allow transfer to another server?
          </h2>
          <p
            id="transfer-dialog-desc"
            className="mt-1.5 font-minecraft text-body leading-relaxed text-cream-dim"
          >
            The current server wants to move your Minecraft session to another address. If you
            allow, Cheese redirects your client back through the proxy and connects to the new
            server so the session stays captured.
          </p>
        </div>
        <IconButton
          label="Block transfer and close dialog"
          icon={<X className="size-4" aria-hidden="true" />}
          onClick={() => handleRespond("deny")}
          disabled={pending !== null}
          size="md"
          className="-mr-1 -mt-1"
        />
      </div>

      <div className="mt-4 space-y-2 rounded-md border border-line bg-surface-2 p-4 text-label">
        <div className="flex items-center justify-between gap-3">
          <span className="text-caption text-cream-faint">From</span>
          <span className="truncate font-mono text-label text-cream-dim">
            {formatEndpoint(request.fromHost, request.fromPort)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-caption text-cream-faint">To</span>
          <span className="truncate font-mono text-label font-medium text-cream">
            {formatEndpoint(request.host, request.port)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-line pt-2 text-caption text-cream-faint">
          <span>
            Session #{request.sessionId} · {request.state}
          </span>
          <span className="font-mono">Java {request.version}</span>
        </div>
      </div>

      <div className="mt-3.5 flex items-start gap-2.5 rounded-md border border-amber-400/25 bg-amber-400/[0.05] px-3 py-2.5 text-label leading-relaxed text-amber-100/90">
        <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-amber-300" aria-hidden="true" />
        <span>
          Only allow transfers from servers you trust. The destination address comes from the
          current server.
        </span>
      </div>

      <p className="mt-3 font-minecraft text-label leading-relaxed text-cream-faint">
        <strong className="font-medium text-cream-dim">Always allow</strong> saves this choice as a
        preference so future transfers skip this prompt.
      </p>

      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
        <Button
          variant="rose"
          onClick={() => handleRespond("deny")}
          loading={pending === "deny"}
          disabled={pending !== null}
          className="sm:min-w-[92px]"
        >
          Block
        </Button>
        <Button
          variant="outline"
          onClick={() => handleRespond("allow")}
          loading={pending === "allow"}
          disabled={pending !== null}
          className="sm:min-w-[116px]"
        >
          Allow once
        </Button>
        <Button
          variant="primary"
          onClick={() => handleRespond("always_allow")}
          loading={pending === "always_allow"}
          disabled={pending !== null}
          className="sm:min-w-[138px]"
        >
          Always allow
        </Button>
      </div>

      {queueLength > 0 ? (
        <p className="mt-3 text-right text-caption text-cream-faint" aria-live="polite">
          {queueLength} more transfer {queueLength === 1 ? "request is" : "requests are"} waiting.
        </p>
      ) : null}
    </div>
  );
}
