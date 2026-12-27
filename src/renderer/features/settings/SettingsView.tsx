import type {
  AppPreferences,
  ChatSigningPolicy,
  TransferRedirectPolicy,
} from "@shared/contracts/models";
import { createDefaultLogSettings } from "@shared/settings/logging";
import { createDefaultMcpSettings } from "@shared/settings/mcp";
import {
  createDefaultUiPreferences,
  isUiScaleOption,
  UI_SCALE_OPTIONS,
} from "@shared/settings/uiPreferences";
import { Check, Info, RefreshCw, Server, Settings, SlidersHorizontal } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Spinner } from "@/renderer/components/ui/feedback/Spinner";
import { Field } from "@/renderer/components/ui/forms/Field";
import { Select } from "@/renderer/components/ui/forms/select/Select";
import { PanelHeader } from "@/renderer/components/ui/layout/Card";
import { PageHeader } from "@/renderer/components/ui/layout/PageHeader";
import { STATS_CARD } from "@/renderer/features/monitor/stats/StatsUi";
import { formatEndpoint } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";
import { LoggingSettingsCard } from "./LoggingSettingsCard";
import { McpSettingsCard } from "./McpSettingsCard";

const TRANSFER_OPTIONS: readonly {
  value: TransferRedirectPolicy;
  label: string;
  description: string;
}[] = [
  {
    value: "ask",
    label: "Ask every time",
    description: "Show a prompt before following a server transfer redirect.",
  },
  {
    value: "allow",
    label: "Always allow",
    description: "Redirect transfers through Cheese without prompting.",
  },
  {
    value: "deny",
    label: "Block",
    description: "Deny server transfer redirects and disconnect the local client.",
  },
];

const CHAT_OPTIONS: readonly {
  value: ChatSigningPolicy;
  label: string;
  description: string;
}[] = [
  {
    value: "auto",
    label: "Automatic",
    description: "Re-sign chat and commands with the selected account's profile keys.",
  },
  {
    value: "off",
    label: "Off",
    description: "Relay chat packets unchanged for troubleshooting or non-enforcing servers.",
  },
];

const UI_SCALE_SELECT_OPTIONS = UI_SCALE_OPTIONS.map((scale) => ({
  value: String(scale),
  label: `${Math.round(scale * 100)}%`,
}));

function transferPolicyLabel(policy: TransferRedirectPolicy): string {
  return TRANSFER_OPTIONS.find((option) => option.value === policy)?.label ?? policy;
}

function chatPolicyLabel(policy: ChatSigningPolicy): string {
  return CHAT_OPTIONS.find((option) => option.value === policy)?.label ?? policy;
}

/**
 * Settings page inside Monitor: app preferences (transfer redirects, secure
 * chat signing, interface scale), opt-in packet file logging, and a read-only
 * connection summary.
 */
export function SettingsView() {
  const preferences = useAppStore((state) => state.preferences);
  const logStatus = useAppStore((state) => state.logStatus);
  const mcpStatus = useAppStore((state) => state.mcpStatus);
  const settings = useAppStore((state) => state.settings);
  const accounts = useAppStore((state) => state.accounts);
  const proxy = useAppStore((state) => state.proxy);
  const updatePreferences = useAppStore((state) => state.updatePreferences);
  const pushToast = useAppStore((state) => state.pushToast);

  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const logging = preferences.logging;
  const listen = proxy.listen ?? { host: settings.listenHost, port: settings.listenPort };
  const target = proxy.target ?? { host: settings.targetHost, port: settings.targetPort };
  const selectedAccount = useMemo(
    () => accounts.find((account) => account.id === settings.selectedAccountId) ?? null,
    [accounts, settings.selectedAccountId],
  );
  const accountLabel = selectedAccount
    ? selectedAccount.mode === "microsoft"
      ? `Microsoft Account (${selectedAccount.username})`
      : selectedAccount.username
    : "No account selected";

  const summaryLine = [
    mcpStatus.status === "listening"
      ? "MCP listening"
      : mcpStatus.status === "error"
        ? "MCP error"
        : "MCP off",
    logging.fileEnabled ? "File logging on" : "File logging off",
    `Transfers: ${transferPolicyLabel(preferences.transferRedirects)}`,
    `Chat signing: ${chatPolicyLabel(preferences.chatSigning)}`,
    `UI: ${Math.round(preferences.ui.scale * 100)}%`,
  ].join(" · ");

  const applyPreferences = async (
    update: (current: AppPreferences) => AppPreferences,
  ): Promise<boolean> => {
    if (pending) return false;
    setPending(true);
    setSaved(false);
    setSaveError(null);
    const result = await updatePreferences(update);
    setPending(false);
    if (!result.ok) {
      setSaveError(result.error.message);
      pushToast({
        kind: "error",
        title: "Couldn't save settings",
        description: result.error.message,
      });
      return false;
    }
    setSaved(true);
    return true;
  };

  const handleResetDefaults = async () => {
    if (pending) return;
    const result = await applyPreferences(() => ({
      transferRedirects: "ask",
      chatSigning: "auto",
      logging: createDefaultLogSettings(),
      ui: createDefaultUiPreferences(),
      mcp: createDefaultMcpSettings(),
    }));
    if (result) {
      pushToast({
        kind: "success",
        title: "Settings reset to defaults",
        description:
          "MCP and file logging are off, the MCP token was rotated, and interface scale is 100%. Connection settings are unchanged.",
      });
    }
  };

  const chatHint =
    preferences.chatSigning === "off" ? (
      <span className="text-amber-200/90">
        Off relays chat packets unchanged. The local client&apos;s signature may not match the
        selected account on servers with secure profiles enforced. Applies to new sessions.
      </span>
    ) : (
      "Used for new sessions. Requires Microsoft account profile keys; offline accounts and offline-mode servers stay unsigned."
    );

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-3 p-3">
        <PageHeader
          sectionLabel="Settings overview"
          icon={Settings}
          title="Settings"
          meta={summaryLine}
          description={
            <>
              Preferences for the embedded MCP server (port and bearer auth), transfers, secure chat
              signing, interface scale, and opt-in packet logging. Saved to{" "}
              <span className="font-mono text-cream-dim">preferences.json</span> as you edit.
            </>
          }
          actions={
            <>
              <span
                aria-live="polite"
                className={cn(
                  "inline-flex items-center gap-1.5 text-[11.5px]",
                  saveError ? "text-rose-300" : saved ? "text-mint" : "text-cream-faint",
                )}
              >
                {pending ? (
                  <>
                    <Spinner className="size-3.5" />
                    Saving…
                  </>
                ) : saveError ? (
                  <span className="max-w-[280px] truncate" title={saveError}>
                    {saveError}
                  </span>
                ) : saved ? (
                  <>
                    <Check className="size-3.5" aria-hidden="true" />
                    Settings saved
                  </>
                ) : (
                  "Changes save automatically"
                )}
              </span>
              <Button
                variant="outline"
                size="sm"
                icon={<RefreshCw className="size-3.5" aria-hidden="true" />}
                disabled={pending}
                title="Reset preferences and logging settings to defaults (connection settings stay unchanged)"
                onClick={() => void handleResetDefaults()}
              >
                Reset defaults
              </Button>
            </>
          }
        />

        <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
          <div className="flex min-w-0 flex-col gap-3">
            <section
              aria-label="App preferences"
              className={cn(STATS_CARD, "flex min-w-0 flex-col")}
            >
              <PanelHeader
                icon={SlidersHorizontal}
                tone="accent"
                title="App preferences"
                description={
                  <>
                    Transfer, secure-chat, and interface scale settings persisted in{" "}
                    <span className="font-mono text-cream-dim">preferences.json</span>.
                  </>
                }
              />

              <div className="flex flex-col gap-4 p-4">
                <Field
                  id="settings-transfer-redirects"
                  label="Transfer redirects"
                  hint="Server transfer packets (Minecraft 1.20.5+) follow this policy. Changing to Allow or Block also resolves any waiting prompt."
                >
                  <Select
                    id="settings-transfer-redirects"
                    value={preferences.transferRedirects}
                    options={TRANSFER_OPTIONS}
                    onChange={(transferRedirects) => {
                      if (transferRedirects === preferences.transferRedirects) return;
                      void applyPreferences((current) => ({ ...current, transferRedirects }));
                    }}
                    disabled={pending}
                    aria-label="Transfer redirects policy"
                    className="text-[12.5px]"
                  />
                </Field>

                <Field id="settings-chat-signing" label="Secure chat signing" hint={chatHint}>
                  <Select
                    id="settings-chat-signing"
                    value={preferences.chatSigning}
                    options={CHAT_OPTIONS}
                    onChange={(chatSigning) => {
                      if (chatSigning === preferences.chatSigning) return;
                      void applyPreferences((current) => ({ ...current, chatSigning }));
                    }}
                    disabled={pending}
                    aria-label="Secure chat signing policy"
                    className="text-[12.5px]"
                  />
                </Field>

                <Field
                  id="settings-ui-scale"
                  label="Interface scale"
                  hint="Scales the entire Cheese window with browser-style zoom. 100% is the default; changes apply immediately."
                >
                  <Select
                    id="settings-ui-scale"
                    value={String(preferences.ui.scale)}
                    options={UI_SCALE_SELECT_OPTIONS}
                    onChange={(value) => {
                      const scale = Number(value);
                      if (!isUiScaleOption(scale) || scale === preferences.ui.scale) return;
                      void applyPreferences((current) => ({
                        ...current,
                        ui: { ...current.ui, scale },
                      }));
                    }}
                    disabled={pending}
                    aria-label="Interface scale"
                    className="text-[12.5px]"
                  />
                </Field>

                <p className="flex items-start gap-1.5 rounded-md border border-line/70 bg-surface-2/30 px-2.5 py-2 text-[11px] leading-snug text-cream-faint">
                  <Info className="mt-px size-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                  <span>
                    Connection settings (target, listener, version, spoofing, account) are edited on
                    Home before starting a session.
                  </span>
                </p>
              </div>
            </section>

            <section
              aria-label="Connection summary"
              className={cn(STATS_CARD, "flex min-w-0 flex-col")}
            >
              <PanelHeader
                icon={Server}
                title="Current connection"
                description="Read-only summary of the active session setup. Edit these on Home before starting; connection changes apply on the next session."
              />
              <dl className="grid gap-x-4 gap-y-2 p-4 text-[11.5px] sm:grid-cols-[110px_minmax(0,1fr)]">
                <dt className="text-cream-faint">Local listener</dt>
                <dd className="min-w-0 break-all font-mono text-cream-dim">
                  {formatEndpoint(listen.host, listen.port)}
                </dd>
                <dt className="text-cream-faint">Target server</dt>
                <dd className="min-w-0 break-all font-mono text-cream-dim">
                  {formatEndpoint(target.host, target.port)}
                </dd>
                <dt className="text-cream-faint">Version</dt>
                <dd className="min-w-0 break-all font-mono text-cream-dim">
                  Java {proxy.version ?? settings.version}
                </dd>
                <dt className="text-cream-faint">Account</dt>
                <dd className="min-w-0 break-all text-cream-dim">{accountLabel}</dd>
              </dl>
            </section>
          </div>

          <div className="flex min-w-0 flex-col gap-3">
            <McpSettingsCard
              mcp={preferences.mcp}
              mcpStatus={mcpStatus}
              pending={pending}
              applyPreferences={applyPreferences}
              pushToast={pushToast}
            />
            <LoggingSettingsCard
              logging={logging}
              logStatus={logStatus}
              pending={pending}
              applyPreferences={applyPreferences}
              pushToast={pushToast}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
