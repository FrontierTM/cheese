import { validateOfflineUsername } from "@shared/validation/validation";
import { LogIn, Save, UserRound } from "lucide-react";
import { type KeyboardEvent, type SubmitEvent, useRef, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Field } from "@/renderer/components/ui/forms/Field";
import { Input } from "@/renderer/components/ui/forms/Input";
import { Modal } from "@/renderer/components/ui/overlays/Modal";
import { ModalHeader } from "@/renderer/components/ui/overlays/ModalHeader";
import { action } from "@/renderer/lib/platform/rpc";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";
import { MicrosoftAuthPanel } from "./MicrosoftAuthPanel";
import { useMicrosoftAuthFlow } from "./useMicrosoftAuthFlow";

type AccountTab = "offline" | "microsoft";

export function AddAccountModal() {
  const open = useAppStore((state) => state.addAccountOpen);
  return open ? <AddAccountDialog /> : null;
}

function AddAccountDialog() {
  const accounts = useAppStore((state) => state.accounts);
  const applyAccountAdded = useAppStore((state) => state.applyAccountAdded);
  const pushToast = useAppStore((state) => state.pushToast);
  const setAddAccountOpen = useAppStore((state) => state.setAddAccountOpen);

  const [tab, setTab] = useState<AccountTab>("offline");
  const [username, setUsername] = useState("");
  const [usernameError, setUsernameError] = useState<string | undefined>();
  const [offlineBanner, setOfflineBanner] = useState<string | null>(null);
  const [savingOffline, setSavingOffline] = useState(false);

  const usernameRef = useRef<HTMLInputElement | null>(null);
  const offlineTabRef = useRef<HTMLButtonElement | null>(null);
  const microsoftTabRef = useRef<HTMLButtonElement | null>(null);

  const close = () => setAddAccountOpen(false);
  const msFlow = useMicrosoftAuthFlow(close);

  // Every dismissal path cancels an unresolved Microsoft sign-in first.
  const requestClose = () => {
    if (msFlow.phase === "saving") return;
    msFlow.cancel();
    close();
  };

  const selectTab = (next: AccountTab, focus = false) => {
    setTab(next);
    if (focus) {
      const target = next === "offline" ? offlineTabRef.current : microsoftTabRef.current;
      target?.focus();
    }
  };

  const handleTabListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    selectTab(tab === "offline" ? "microsoft" : "offline", true);
  };

  const handleOfflineSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (savingOffline) return;

    const validationError = validateOfflineUsername(username, accounts);
    setUsernameError(validationError);
    setOfflineBanner(null);
    if (validationError) {
      usernameRef.current?.focus();
      return;
    }

    setSavingOffline(true);
    const result = await action("addOfflineAccount", { username: username.trim() });
    setSavingOffline(false);

    if (!result.ok) {
      if (result.error.code === "duplicate_account" || result.error.code === "invalid_username") {
        setUsernameError(result.error.message);
        usernameRef.current?.focus();
      } else {
        setOfflineBanner(result.error.message);
      }
      return;
    }

    applyAccountAdded(result.data.account, result.data.settings);
    pushToast({
      kind: "success",
      title: "Offline account added",
      description: result.data.account.username,
    });
    close();
  };

  const tabClass = (active: boolean) =>
    cn(
      "inline-flex h-9 items-center justify-center gap-2 rounded-md text-[12.5px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cheese/60",
      active
        ? "bg-surface-4 text-cream shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
        : "text-cream-dim hover:bg-white/[0.03] hover:text-cream",
    );

  return (
    <Modal
      open
      onClose={requestClose}
      labelledBy="add-account-title"
      describedBy="add-account-description"
      initialFocusRef={usernameRef}
      layer="base"
      className="max-w-[500px]"
    >
      <div className="relative overflow-hidden">
        <ModalHeader
          eyebrow="Accounts"
          title="Add an account"
          titleId="add-account-title"
          description="Choose how Cheese should identify itself to the target server."
          descriptionId="add-account-description"
          closeLabel="Close add account dialog"
          onClose={requestClose}
        />

        <div className="px-5 pb-5 pt-4 sm:px-6 sm:pb-6">
          <div
            role="tablist"
            aria-label="Account type"
            onKeyDown={handleTabListKeyDown}
            className="grid grid-cols-2 gap-1 rounded-lg border border-line bg-surface-2 p-1"
          >
            <button
              ref={offlineTabRef}
              type="button"
              role="tab"
              id="add-account-tab-offline"
              aria-selected={tab === "offline"}
              aria-controls="add-account-panel-offline"
              tabIndex={tab === "offline" ? 0 : -1}
              onClick={() => selectTab("offline")}
              className={tabClass(tab === "offline")}
            >
              <UserRound
                className={cn(
                  "size-3.5",
                  tab === "offline" ? "text-cheese-soft" : "text-cream-faint",
                )}
                aria-hidden="true"
              />
              Offline Username
            </button>
            <button
              ref={microsoftTabRef}
              type="button"
              role="tab"
              id="add-account-tab-microsoft"
              aria-selected={tab === "microsoft"}
              aria-controls="add-account-panel-microsoft"
              tabIndex={tab === "microsoft" ? 0 : -1}
              onClick={() => selectTab("microsoft")}
              className={tabClass(tab === "microsoft")}
            >
              <LogIn
                className={cn(
                  "size-3.5",
                  tab === "microsoft" ? "text-sky-300" : "text-cream-faint",
                )}
                aria-hidden="true"
              />
              Microsoft Account
            </button>
          </div>

          <div
            role="tabpanel"
            id="add-account-panel-offline"
            aria-labelledby="add-account-tab-offline"
            hidden={tab !== "offline"}
            className="mt-4"
          >
            <form onSubmit={handleOfflineSubmit} noValidate>
              <Field
                id="offline-username"
                label="Username"
                error={usernameError}
                hint="3–30 characters using letters, numbers or underscores."
              >
                <Input
                  ref={usernameRef}
                  id="offline-username"
                  name="username"
                  type="text"
                  value={username}
                  onValueChange={(value) => {
                    setUsername(value);
                    if (usernameError) setUsernameError(undefined);
                    if (offlineBanner) setOfflineBanner(null);
                  }}
                  autoComplete="off"
                  spellCheck={false}
                  autoCapitalize="off"
                  placeholder="e.g. Steve_Builds"
                  aria-invalid={usernameError ? true : undefined}
                  aria-describedby={
                    usernameError ? "offline-username-error" : "offline-username-hint"
                  }
                  className="font-mono"
                />
              </Field>

              {offlineBanner ? (
                <div
                  role="alert"
                  className="mt-3 rounded-md border border-rose-500/30 bg-rose-500/[0.08] px-3 py-2.5 text-[12.5px] leading-relaxed text-rose-200"
                >
                  {offlineBanner}
                </div>
              ) : null}

              <div className="mt-5 flex items-center justify-end gap-2">
                <Button variant="outline" onClick={requestClose}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  loading={savingOffline}
                  icon={<Save className="size-4" aria-hidden="true" />}
                  className="min-w-[138px]"
                >
                  {savingOffline ? "Saving…" : "Save Account"}
                </Button>
              </div>
            </form>
          </div>

          <div
            role="tabpanel"
            id="add-account-panel-microsoft"
            aria-labelledby="add-account-tab-microsoft"
            hidden={tab !== "microsoft"}
            className="mt-4"
          >
            <MicrosoftAuthPanel flow={msFlow} onRequestClose={requestClose} />
          </div>
        </div>
      </div>
    </Modal>
  );
}
