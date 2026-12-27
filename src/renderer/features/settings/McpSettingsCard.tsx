import type { AppPreferences } from "@shared/contracts/models";
import {
  buildMcpClientConfig,
  generateMcpAuthToken,
  isValidMcpPort,
  MAX_MCP_AUTH_TOKEN_LENGTH,
  MAX_MCP_PORT,
  type McpSettings,
  type McpStatus,
  MIN_MCP_AUTH_TOKEN_LENGTH,
  MIN_MCP_PORT,
  mcpEndpointUrl,
  validateMcpSettings,
} from "@shared/settings/mcp";
import { Copy, Eye, EyeOff, Plug, RefreshCw, Save, ShieldCheck, TriangleAlert } from "lucide-react";
import { type SyntheticEvent, useEffect, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { Field } from "@/renderer/components/ui/forms/Field";
import { Input } from "@/renderer/components/ui/forms/Input";
import { Switch } from "@/renderer/components/ui/forms/Switch";
import { PanelHeader } from "@/renderer/components/ui/layout/Card";
import { STATS_CARD } from "@/renderer/features/monitor/stats/StatsUi";
import { copyToClipboard } from "@/renderer/lib/platform/clipboard";
import { cn } from "@/renderer/lib/ui/cn";
import type { ToastInput } from "@/renderer/store/appStore";

const FIELD_HINT = "text-[11px] leading-snug text-cream-faint";

export interface McpSettingsCardProps {
  mcp: AppPreferences["mcp"];
  mcpStatus: McpStatus;
  pending: boolean;
  applyPreferences: (update: (current: AppPreferences) => AppPreferences) => Promise<boolean>;
  pushToast: (input: ToastInput) => void;
}

function parsePortDraft(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return Number.NaN;
  return Number(trimmed);
}

export function McpSettingsCard({
  mcp,
  mcpStatus,
  pending,
  applyPreferences,
  pushToast,
}: McpSettingsCardProps) {
  const [portDraft, setPortDraft] = useState(String(mcp.port));
  const [tokenDraft, setTokenDraft] = useState(mcp.authToken);
  const [showToken, setShowToken] = useState(false);
  const [portError, setPortError] = useState<string | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);

  useEffect(() => {
    setPortDraft(String(mcp.port));
    setPortError(null);
  }, [mcp.port]);

  useEffect(() => {
    setTokenDraft(mcp.authToken);
    setTokenError(null);
  }, [mcp.authToken]);

  const draftPort = parsePortDraft(portDraft);
  const draftToken = tokenDraft.trim();
  const endpointUrl =
    mcpStatus.url ?? mcpEndpointUrl(isValidMcpPort(draftPort) ? draftPort : mcp.port);
  const clientConfig = JSON.stringify(
    buildMcpClientConfig(endpointUrl, draftToken || "YOUR_TOKEN"),
    null,
    2,
  );
  const previewConfig = JSON.stringify(
    buildMcpClientConfig(endpointUrl, showToken && draftToken ? draftToken : "YOUR_TOKEN"),
    null,
    2,
  );
  const running = mcpStatus.status === "listening";

  const applyDraft = async (patch: Partial<McpSettings> = {}): Promise<boolean> => {
    if (pending) return false;
    const draft: McpSettings = {
      enabled: mcp.enabled,
      port: draftPort,
      authToken: draftToken,
      ...patch,
    };
    const errors = validateMcpSettings(draft);
    setPortError(errors.port ?? null);
    setTokenError(errors.authToken ?? null);
    if (errors.port || errors.authToken) return false;
    const ok = await applyPreferences((current) => ({
      ...current,
      mcp: draft,
    }));
    if (ok) {
      setPortDraft(String(draft.port));
      setTokenDraft(draft.authToken);
    }
    return ok;
  };

  const handleSubmit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const ok = await applyDraft();
    if (ok) {
      pushToast({
        kind: "success",
        title: "MCP settings saved",
        description: mcp.enabled ? `Server listening at ${endpointUrl}` : "MCP server is stopped.",
      });
    }
  };

  const handleToggle = async (enabled: boolean) => {
    if (pending) return;
    if (!enabled) {
      const ok = await applyPreferences((current) => ({
        ...current,
        mcp: { ...current.mcp, enabled: false },
      }));
      if (ok) {
        pushToast({ kind: "success", title: "MCP server stopped" });
      }
      return;
    }
    const token = draftToken || generateMcpAuthToken();
    setTokenDraft(token);
    const ok = await applyDraft({ enabled: true, authToken: token });
    if (ok) {
      pushToast({
        kind: "success",
        title: "MCP server enabled",
        description: `Listening at ${mcpEndpointUrl(isValidMcpPort(draftPort) ? draftPort : mcp.port)}`,
      });
    }
  };

  const handleRegenerate = async () => {
    if (pending) return;
    const nextToken = generateMcpAuthToken();
    setTokenDraft(nextToken);
    setShowToken(true);
    const ok = await applyDraft({ authToken: nextToken });
    if (ok) {
      pushToast({
        kind: "success",
        title: "MCP auth token regenerated",
        description: "Connected clients must be updated with the new bearer token.",
      });
    }
  };

  const handleCopyToken = async () => {
    const copied = await copyToClipboard(draftToken);
    pushToast(
      copied
        ? { kind: "success", title: "MCP auth token copied" }
        : {
            kind: "error",
            title: "Couldn't copy MCP auth token",
            description: "Cheese couldn't write to the clipboard. Try again.",
          },
    );
  };

  const handleCopyConfig = async () => {
    const copied = await copyToClipboard(`${clientConfig}\n`);
    pushToast(
      copied
        ? {
            kind: "success",
            title: "MCP client config copied",
            description: endpointUrl,
          }
        : {
            kind: "error",
            title: "Couldn't copy client config",
            description: "Cheese couldn't write to the clipboard. Try again.",
          },
    );
  };

  return (
    <section aria-label="MCP server" className={cn(STATS_CARD, "flex min-w-0 flex-col")}>
      <PanelHeader
        icon={Plug}
        tone="accent"
        title="MCP server"
        badge={
          <span
            className={cn(
              "inline-flex h-6 items-center gap-1.5 rounded-full border px-2 font-mono text-[10.5px]",
              running
                ? "border-mint/30 bg-mint/[0.08] text-mint"
                : mcpStatus.status === "error"
                  ? "border-rose-400/30 bg-rose-500/[0.08] text-rose-200"
                  : "border-line bg-surface-2 text-cream-faint",
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "size-1.5 rounded-full",
                running
                  ? "bg-mint"
                  : mcpStatus.status === "error"
                    ? "bg-rose-300"
                    : "bg-cream-faint",
              )}
            />
            {running ? "Listening" : mcpStatus.status === "error" ? "Error" : "Stopped"}
          </span>
        }
        description="Expose Cheese's search, packet inspection, filters, codecs, proxy, and exports to MCP clients over Streamable HTTP. Binds to loopback only and requires the bearer token below."
      />

      <div className="flex flex-col gap-4 p-4">
        <div className="flex items-start justify-between gap-4 rounded-lg border border-line/70 bg-surface-2/35 px-3 py-3">
          <div className="min-w-0">
            <p className="text-[12px] font-medium text-cream">Enable MCP server</p>
            <p className={cn("mt-1", FIELD_HINT)}>
              Off by default. The endpoint is <span className="font-mono text-cream-dim">/mcp</span>{" "}
              on <span className="font-mono text-cream-dim">127.0.0.1</span>; every request needs{" "}
              <span className="font-mono text-cream-dim">Authorization: Bearer &lt;token&gt;</span>.
            </p>
          </div>
          <Switch
            checked={mcp.enabled}
            disabled={pending}
            onChange={(enabled) => void handleToggle(enabled)}
            label="Enable MCP server"
            className="mt-0.5"
          />
        </div>

        <form
          onSubmit={(event) => void handleSubmit(event)}
          noValidate
          className="flex flex-col gap-3"
        >
          <div className="grid gap-3 sm:grid-cols-[minmax(0,150px)_minmax(0,1fr)]">
            <Field
              id="settings-mcp-port"
              label="MCP port"
              error={portError ?? undefined}
              hint={
                portError
                  ? undefined
                  : `Loopback port ${MIN_MCP_PORT}–${MAX_MCP_PORT}. The URL becomes http://127.0.0.1:<port>/mcp.`
              }
            >
              <Input
                id="settings-mcp-port"
                type="number"
                inputMode="numeric"
                min={MIN_MCP_PORT}
                max={MAX_MCP_PORT}
                step={1}
                value={portDraft}
                disabled={pending}
                invalid={Boolean(portError)}
                onValueChange={(value) => {
                  setPortDraft(value);
                  if (portError) setPortError(null);
                }}
                className="h-9 px-2.5 font-mono text-[12px] tabular-nums"
              />
            </Field>

            <Field
              id="settings-mcp-token"
              label="Bearer auth token"
              error={tokenError ?? undefined}
              hint={
                tokenError
                  ? undefined
                  : `${MIN_MCP_AUTH_TOKEN_LENGTH}–${MAX_MCP_AUTH_TOKEN_LENGTH} URL-safe characters. Regenerate it to revoke existing clients.`
              }
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <Input
                  id="settings-mcp-token"
                  type={showToken ? "text" : "password"}
                  value={tokenDraft}
                  maxLength={MAX_MCP_AUTH_TOKEN_LENGTH}
                  autoComplete="off"
                  spellCheck={false}
                  disabled={pending}
                  invalid={Boolean(tokenError)}
                  onValueChange={(value) => {
                    setTokenDraft(value);
                    if (tokenError) setTokenError(null);
                  }}
                  className="h-9 min-w-0 flex-1 px-2.5 font-mono text-[12px]"
                />
                <IconButton
                  label={showToken ? "Hide MCP auth token" : "Show MCP auth token"}
                  icon={
                    showToken ? (
                      <EyeOff className="size-3.5" aria-hidden="true" />
                    ) : (
                      <Eye className="size-3.5" aria-hidden="true" />
                    )
                  }
                  disabled={pending}
                  onClick={() => setShowToken((current) => !current)}
                />
                <IconButton
                  label="Copy MCP auth token"
                  icon={<Copy className="size-3.5" aria-hidden="true" />}
                  disabled={pending || !draftToken}
                  onClick={() => void handleCopyToken()}
                />
                <IconButton
                  label="Regenerate MCP auth token"
                  icon={<RefreshCw className="size-3.5" aria-hidden="true" />}
                  disabled={pending}
                  onClick={() => void handleRegenerate()}
                />
              </div>
            </Field>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className={cn("flex items-center gap-1.5", FIELD_HINT)}>
              <ShieldCheck className="size-3.5 shrink-0 text-mint" aria-hidden="true" />
              <span>
                Loopback only · Host and Origin checks · Token is stored in preferences.json
              </span>
            </p>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pending}
                icon={<Copy className="size-3.5" aria-hidden="true" />}
                title="Copy a generic Streamable HTTP MCP client configuration"
                onClick={() => void handleCopyConfig()}
              >
                Copy client config
              </Button>
              <Button
                type="submit"
                variant="outline"
                size="sm"
                disabled={pending}
                icon={<Save className="size-3.5" aria-hidden="true" />}
                title="Save the MCP port and token, restarting the listener when enabled"
              >
                Apply MCP settings
              </Button>
            </div>
          </div>
        </form>

        <fieldset
          aria-label="MCP server status"
          className="m-0 flex min-w-0 flex-col gap-2 rounded-lg border border-line/80 bg-surface-2/30 p-3 text-[11.5px]"
        >
          <div className="grid gap-1.5 sm:grid-cols-[92px_minmax(0,1fr)]">
            <span className="text-cream-faint">Endpoint</span>
            <span className="min-w-0 break-all font-mono text-[11px] text-cream-dim">
              {endpointUrl}
            </span>
            <span className="text-cream-faint">Status</span>
            <span className="text-cream-dim">
              {running
                ? `Listening on port ${mcpStatus.port ?? mcp.port}`
                : mcpStatus.status === "error"
                  ? "Stopped after a startup error"
                  : "Stopped (no requests accepted)"}
            </span>
          </div>

          {mcpStatus.lastError ? (
            <p
              role="alert"
              className="flex items-start gap-1.5 rounded-md border border-rose-400/30 bg-rose-500/[0.07] px-2.5 py-2 text-[11px] leading-snug text-rose-200"
            >
              <TriangleAlert className="mt-px size-3.5 shrink-0 text-rose-300" aria-hidden="true" />
              <span className="min-w-0 break-words">{mcpStatus.lastError}</span>
            </p>
          ) : null}

          <div className="min-w-0">
            <p className="mb-1 text-cream-faint">Client config preview</p>
            <pre className="max-h-40 overflow-auto rounded-md border border-line/70 bg-surface/70 p-2 font-mono text-[10.5px] leading-relaxed text-cream-dim">
              {previewConfig}
            </pre>
          </div>
        </fieldset>
      </div>
    </section>
  );
}
