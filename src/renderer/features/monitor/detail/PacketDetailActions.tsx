import { EyeOff, Save, Send, Trash2 } from "lucide-react";
import { Button } from "@/renderer/components/ui/actions/Button";
import type { PacketActionKind, PacketActionState } from "./packetDetailModel";

export interface PacketDetailActionsProps {
  actionState: PacketActionState;
  pendingAction: PacketActionKind | null;
  onAction: (kind: PacketActionKind) => void;
}

export function PacketDetailActions({
  actionState,
  pendingAction,
  onAction,
}: PacketDetailActionsProps) {
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line/70 bg-surface-2/30 px-4 py-3 sm:px-5">
      <p className="hidden min-w-0 truncate text-[11.5px] text-cream-faint md:block">
        {actionState.hintText}
      </p>
      <div className="ml-auto flex items-center gap-2">
        <span title={actionState.hideTitle} className="inline-flex">
          <Button
            variant="ghost"
            size="sm"
            icon={<EyeOff className="size-3.5" aria-hidden="true" />}
            loading={pendingAction === "hide"}
            disabled={actionState.hideDisabled}
            title={actionState.hideTitle ?? "Hide this packet type in Monitor (view-only)"}
            onClick={() => onAction("hide")}
          >
            {pendingAction === "hide" ? "Hiding…" : "Hide type"}
          </Button>
        </span>
        <span title={actionState.deleteTitle} className="inline-flex">
          <Button
            variant="rose"
            size="sm"
            icon={<Trash2 className="size-3.5" aria-hidden="true" />}
            loading={pendingAction === "delete"}
            disabled={actionState.actionsDisabled}
            onClick={() => onAction("delete")}
          >
            {pendingAction === "delete" ? "Deleting…" : "Delete"}
          </Button>
        </span>
        <span title={actionState.saveTitle} className="inline-flex">
          <Button
            variant="outline"
            size="sm"
            icon={<Save className="size-3.5" aria-hidden="true" />}
            loading={pendingAction === "save"}
            disabled={actionState.saveDisabled}
            onClick={() => onAction("save")}
          >
            {pendingAction === "save" ? "Saving…" : "Save"}
          </Button>
        </span>
        <span title={actionState.resendTitle} className="inline-flex">
          <Button
            variant="primary"
            size="sm"
            icon={<Send className="size-3.5" aria-hidden="true" />}
            loading={pendingAction === "resend"}
            disabled={actionState.resendDisabled}
            onClick={() => onAction("resend")}
          >
            {pendingAction === "resend" ? "Resending…" : "Resend"}
          </Button>
        </span>
      </div>
    </div>
  );
}
