import {
  Check,
  CircleAlert,
  Copy,
  ExternalLink,
  LogIn,
  RefreshCw,
  Save,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Spinner } from "@/renderer/components/ui/feedback/Spinner";
import { AccountAvatar } from "@/renderer/components/ui/identity/AccountAvatar";
import { useCopyFeedback } from "@/renderer/lib/hooks/useCopyFeedback";
import { isMicrosoftVerificationUrl } from "@/renderer/lib/platform/links";
import { formatCountdown } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";
import type { MicrosoftAuthFlow } from "./useMicrosoftAuthFlow";

function verificationLabel(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "");
    return `${host}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return "microsoft.com/link";
  }
}

export function MicrosoftAuthPanel({
  flow,
  onRequestClose,
}: {
  flow: MicrosoftAuthFlow;
  onRequestClose: () => void;
}) {
  const openExternal = useAppStore((state) => state.openExternal);
  const pushToast = useAppStore((state) => state.pushToast);
  const { copyState: copied, copy, reset: resetCopy } = useCopyFeedback(2000);
  const [openError, setOpenError] = useState<string | null>(null);

  const userCode = flow.deviceCode?.userCode ?? "";

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset copy/open feedback when a new code arrives
  useEffect(() => {
    resetCopy();
    setOpenError(null);
  }, [userCode, resetCopy]);

  const handleCopyCode = async () => {
    if (!userCode) return;
    const ok = await copy(userCode);
    if (!ok) {
      pushToast({
        kind: "error",
        title: "Couldn't copy the code",
        description: "Select the code and copy it manually instead.",
      });
    }
  };

  const handleOpenSignIn = () => {
    const url = flow.deviceCode?.verificationUri ?? "";
    if (!isMicrosoftVerificationUrl(url)) {
      setOpenError(
        "Microsoft returned an unexpected sign-in address. Copy the code and open microsoft.com/link yourself.",
      );
      return;
    }
    setOpenError(null);
    void openExternal(url);
  };

  if (flow.phase === "idle" || flow.phase === "starting") {
    const starting = flow.phase === "starting";
    return (
      <div>
        <div className="rounded-xl border border-line/80 bg-surface-2/40 p-4">
          <div className="flex items-start gap-3">
            <span
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-sky-400/25 bg-sky-400/10 text-sky-300"
              aria-hidden="true"
            >
              <LogIn className="size-[18px]" />
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-cream">
                Sign in with your Microsoft account
              </p>
              <p className="mt-1 text-[12.5px] leading-relaxed text-cream-dim">
                Cheese requests a one-time device code. Enter it on Microsoft's site to link your
                Java Edition profile — your password never touches Cheese.
              </p>
            </div>
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between gap-2">
          <Button variant="outline" onClick={onRequestClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={starting}
            icon={<LogIn className="size-4" aria-hidden="true" />}
            onClick={flow.start}
          >
            {starting ? "Requesting code…" : "Sign in with Microsoft"}
          </Button>
        </div>
      </div>
    );
  }

  if (flow.phase === "error") {
    return (
      <div>
        <div role="alert" className="rounded-xl border border-rose-500/25 bg-rose-500/[0.06] p-4">
          <div className="flex items-start gap-2.5">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-rose-300" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-cream">Sign-in didn't complete</p>
              <p className="mt-1 break-words text-[12.5px] leading-relaxed text-rose-200/90">
                {flow.errorMessage ?? "Microsoft sign-in failed. Please try again."}
              </p>
            </div>
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between gap-2">
          <Button variant="outline" onClick={onRequestClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon={<RefreshCw className="size-4" aria-hidden="true" />}
            onClick={flow.retry}
          >
            Try again
          </Button>
        </div>
      </div>
    );
  }

  if (flow.phase === "waiting" && flow.deviceCode) {
    const elapsed = flow.startedAt !== null ? Math.floor((flow.now - flow.startedAt) / 1000) : 0;
    const remaining = Math.max(0, flow.deviceCode.expiresInSeconds - elapsed);
    const expired = remaining <= 0;
    const expiringSoon = remaining <= 60;

    return (
      <div className="space-y-3">
        <div className="rounded-xl border border-line/80 bg-surface-2/40 p-4">
          <p className="font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-cream-faint">
            Step 1 · Enter this code
          </p>

          <div className="mt-2.5 flex items-stretch gap-2">
            <div className="flex min-w-0 flex-1 select-all items-center justify-center rounded-xl border border-dashed border-cheese/35 bg-ink/60 px-3 py-3 font-mono text-[27px] font-semibold leading-none tracking-[0.2em] text-cream sm:text-[30px]">
              {flow.deviceCode.userCode}
            </div>
            <Button
              variant="outline"
              onClick={() => void handleCopyCode()}
              aria-label="Copy device code"
              icon={
                copied === "copied" ? (
                  <Check className="size-4 text-mint" aria-hidden="true" />
                ) : copied === "failed" ? (
                  <CircleAlert className="size-4 text-rose-300" aria-hidden="true" />
                ) : (
                  <Copy className="size-4" aria-hidden="true" />
                )
              }
              className="h-auto shrink-0 flex-col gap-1 px-3 text-[11px]"
            >
              <span aria-live="polite">
                {copied === "copied" ? "Copied" : copied === "failed" ? "Retry" : "Copy"}
              </span>
            </Button>
          </div>

          <p className="mt-3 text-[12.5px] leading-relaxed text-cream-dim">
            Open Microsoft's sign-in page, enter the code above, and finish signing in with the
            Microsoft account that owns your Minecraft profile.
          </p>

          <div className="mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-2">
            <Button
              variant="primary"
              size="sm"
              icon={<ExternalLink className="size-3.5" aria-hidden="true" />}
              onClick={handleOpenSignIn}
            >
              Open Microsoft sign-in
            </Button>
            <span className="font-mono text-[11px] text-cream-faint">
              {verificationLabel(flow.deviceCode.verificationUri)}
            </span>
          </div>
          {openError ? (
            <p role="alert" className="mt-2 text-[12px] leading-snug text-rose-300">
              {openError}
            </p>
          ) : null}
        </div>

        <div
          className="flex items-center justify-between gap-3 rounded-xl border border-line/80 bg-surface-2/35 px-3.5 py-2.5"
          aria-live="polite"
        >
          <span className="inline-flex min-w-0 items-center gap-2 text-[12.5px] text-cream-dim">
            {expired ? (
              <CircleAlert className="size-4 shrink-0 text-rose-300" aria-hidden="true" />
            ) : (
              <Spinner className="size-4 shrink-0 text-cheese-soft" />
            )}
            <span className="truncate">
              {expired
                ? "This code has expired. Cancel and try again."
                : "Waiting for you to finish signing in…"}
            </span>
          </span>
          <span
            className={cn(
              "shrink-0 font-mono text-[11.5px] tabular-nums",
              expired ? "text-rose-300" : expiringSoon ? "text-amber-300" : "text-cream-faint",
            )}
          >
            {expired ? "Expired" : `Expires in ${formatCountdown(remaining)}`}
          </span>
        </div>

        <div className="flex items-center justify-end">
          <Button variant="outline" onClick={onRequestClose}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  // phase === "success" | "saving"
  const profile = flow.profile;
  if (!profile) return null;
  const saving = flow.phase === "saving";
  const mustRestart = flow.saveError?.code === "sign_in_not_found";

  return (
    <div>
      <div className="rounded-xl border border-mint/25 bg-mint/[0.05] p-4">
        <div className="flex items-center gap-3.5">
          <AccountAvatar
            mode="microsoft"
            username={profile.username}
            uuid={profile.uuid}
            size={52}
            className="border-mint/30"
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 truncate text-[14px] font-semibold text-cream">
                Microsoft Account ({profile.username})
              </p>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-mint/30 bg-mint/10 px-1.5 py-[2px] text-[9.5px] font-semibold uppercase tracking-[0.1em] text-mint">
                <Check className="size-3" aria-hidden="true" />
                Signed in
              </span>
            </div>
            <p
              className="mt-1 truncate font-mono text-[11.5px] text-cream-faint"
              title={profile.uuid}
            >
              {profile.uuid}
            </p>
          </div>
        </div>
        <p className="mt-3 text-[12.5px] leading-relaxed text-cream-dim">
          Your Microsoft profile is verified. Save it as an account to use it with Cheese.
        </p>
      </div>

      {flow.saveError ? (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2.5 rounded-md border border-rose-500/30 bg-rose-500/[0.08] px-3 py-2.5 text-[12.5px] leading-relaxed text-rose-200"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-rose-300" aria-hidden="true" />
          <span className="min-w-0 break-words">{flow.saveError.message}</span>
        </div>
      ) : null}

      <div className="mt-4 flex items-center justify-between gap-2">
        <Button variant="outline" onClick={onRequestClose} disabled={saving}>
          Cancel
        </Button>
        <div className="flex items-center gap-2">
          {mustRestart ? (
            <Button
              variant="outline"
              icon={<RefreshCw className="size-4" aria-hidden="true" />}
              onClick={flow.retry}
            >
              Start over
            </Button>
          ) : null}
          <Button
            variant="primary"
            loading={saving}
            disabled={mustRestart}
            icon={<Save className="size-4" aria-hidden="true" />}
            onClick={flow.save}
            className="min-w-[138px]"
          >
            {saving ? "Saving…" : "Save Account"}
          </Button>
        </div>
      </div>
    </div>
  );
}
