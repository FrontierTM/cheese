import type { ScriptRecord } from "@shared/scripts";
import { BookOpen, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { PageHeader } from "@/renderer/components/ui/layout/PageHeader";
import { STATS_CARD } from "@/renderer/features/monitor/stats/StatsUi";
import {
  isDraftDirty,
  logsForScript,
  newScriptDraft,
  type ScriptDraft,
  scriptDraftFromRecord,
  scriptsStatsLine,
} from "@/renderer/lib/scripts/scriptsUi";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";
import { ScriptConsoleCard, type ScriptConsoleScope } from "./ScriptConsoleCard";
import { ScriptEditorCard } from "./ScriptEditorCard";
import { ScriptListCard } from "./ScriptListCard";
import { ScriptReferenceModal } from "./ScriptReferenceModal";

/**
 * Scripts page: manage event-driven JavaScript scripts, edit source with
 * save/delete/enable controls, follow the live console, and open the
 * scripting reference dialog.
 */
export function ScriptsView() {
  const scriptsSnapshot = useAppStore((state) => state.scripts);
  const saveScript = useAppStore((state) => state.saveScript);
  const deleteScript = useAppStore((state) => state.deleteScript);
  const setScriptEnabled = useAppStore((state) => state.setScriptEnabled);
  const clearScriptLogs = useAppStore((state) => state.clearScriptLogs);
  const pushToast = useAppStore((state) => state.pushToast);

  const { scripts, statuses, logs } = scriptsSnapshot;

  const [selectedId, setSelectedId] = useState<string | null>(() => scripts[0]?.id ?? null);
  const [draft, setDraft] = useState<ScriptDraft | null>(() =>
    scripts[0] ? scriptDraftFromRecord(scripts[0]) : null,
  );
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [togglingIds, setTogglingIds] = useState<ReadonlySet<string>>(new Set());
  const [consoleScope, setConsoleScope] = useState<ScriptConsoleScope>("all");
  const [clearing, setClearing] = useState(false);
  const [referenceOpen, setReferenceOpen] = useState(false);

  const selectedRecord = selectedId
    ? (scripts.find((script) => script.id === selectedId) ?? null)
    : null;

  // The selected script can disappear through another surface (MCP, another window).
  useEffect(() => {
    if (selectedId === null) return;
    if (scripts.some((script) => script.id === selectedId)) return;
    const next = scripts[0] ?? null;
    setSelectedId(next?.id ?? null);
    setDraft(next ? scriptDraftFromRecord(next) : null);
    setSaveError(null);
    setConsoleScope("all");
  }, [scripts, selectedId]);

  const dirty = draft ? (selectedRecord ? isDraftDirty(draft, selectedRecord) : true) : false;

  const selectScript = (script: ScriptRecord) => {
    setSelectedId(script.id);
    setDraft(scriptDraftFromRecord(script));
    setSaveError(null);
  };

  const startNew = () => {
    setSelectedId(null);
    setDraft(newScriptDraft(scripts));
    setSaveError(null);
    setConsoleScope("all");
  };

  const changeDraft = (patch: Partial<ScriptDraft>) => {
    setDraft((current) => (current ? { ...current, ...patch } : current));
    if (saveError) setSaveError(null);
  };

  const handleSave = async () => {
    if (!draft || saving) return;
    setSaving(true);
    setSaveError(null);
    const result = await saveScript(
      {
        name: draft.name,
        description: draft.description,
        source: draft.source,
        enabled: draft.enabled,
      },
      draft.id,
    );
    setSaving(false);
    if (!result.ok) {
      const message = result.error.context
        ? `${result.error.message} (${result.error.context})`
        : result.error.message;
      setSaveError(message);
      pushToast({
        kind: "error",
        title: result.error.title,
        description: result.error.message,
      });
      return;
    }
    setSelectedId(result.data.script.id);
    setDraft(scriptDraftFromRecord(result.data.script));
    pushToast({
      kind: "success",
      title: draft.id ? "Script saved" : "Script created",
      description: result.data.script.name,
    });
  };

  const handleDelete = async () => {
    if (!draft?.id || deleting) return;
    setDeleting(true);
    const deletedName = draft.name;
    const result = await deleteScript(draft.id);
    setDeleting(false);
    if (!result.ok) {
      pushToast({
        kind: "error",
        title: "Couldn't delete script",
        description: result.error.message,
      });
      return;
    }
    const next = result.data.snapshot.scripts[0] ?? null;
    setSelectedId(next?.id ?? null);
    setDraft(next ? scriptDraftFromRecord(next) : null);
    setSaveError(null);
    setConsoleScope("all");
    pushToast({ kind: "success", title: "Script deleted", description: deletedName });
  };

  const handleToggle = async (script: ScriptRecord, enabled: boolean) => {
    setTogglingIds((previous) => new Set(previous).add(script.id));
    const result = await setScriptEnabled(script.id, enabled);
    setTogglingIds((previous) => {
      const next = new Set(previous);
      next.delete(script.id);
      return next;
    });
    if (!result.ok) return;
    if (draft?.id === script.id) {
      setDraft((current) => (current ? { ...current, enabled } : current));
    }
    pushToast({
      kind: "success",
      title: enabled ? "Script enabled" : "Script disabled",
      description: script.name,
    });
  };

  const handleClearConsole = async () => {
    if (clearing) return;
    setClearing(true);
    const scopeId = consoleScope === "selected" && selectedId ? selectedId : null;
    await clearScriptLogs(scopeId);
    setClearing(false);
  };

  const visibleLogs =
    consoleScope === "selected" && selectedId ? logsForScript(logs, selectedId) : logs;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-3 p-3">
        <PageHeader
          sectionLabel="Scripts overview"
          title="Scripts"
          meta={scriptsStatsLine(scripts, statuses)}
          description="Run JavaScript on proxy events to inspect, drop, rewrite, or send packets."
          actions={
            <>
              <Button
                variant="outline"
                size="sm"
                icon={<BookOpen className="size-3.5" aria-hidden="true" />}
                onClick={() => setReferenceOpen(true)}
              >
                Reference
              </Button>
              <Button
                variant="primary"
                size="sm"
                icon={<Plus className="size-3.5" aria-hidden="true" />}
                onClick={startNew}
              >
                New script
              </Button>
            </>
          }
        />

        <div className="flex flex-col gap-3 xl:grid xl:grid-cols-[minmax(0,360px)_minmax(0,1fr)] xl:items-start">
          <div className="order-1 min-w-0">
            <ScriptListCard
              scripts={scripts}
              statuses={statuses}
              selectedId={selectedId}
              togglingIds={togglingIds}
              onSelect={selectScript}
              onToggle={(script, enabled) => void handleToggle(script, enabled)}
              onNew={startNew}
            />
          </div>

          <div className="order-2 flex min-w-0 flex-col gap-3">
            {draft ? (
              <ScriptEditorCard
                draft={draft}
                record={selectedRecord}
                status={selectedRecord ? statuses[selectedRecord.id] : undefined}
                dirty={dirty}
                saving={saving}
                deleting={deleting}
                saveError={saveError}
                onChange={changeDraft}
                onSave={() => void handleSave()}
                onDelete={() => void handleDelete()}
              />
            ) : (
              <section
                aria-label="Script editor"
                className={cn(
                  STATS_CARD,
                  "flex min-h-[260px] flex-col items-center justify-center px-6 py-10 text-center",
                )}
              >
                <h3 className="text-title font-semibold text-cream">Pick a script to edit</h3>
                <p className="mt-1 max-w-[400px] font-minecraft text-body leading-relaxed text-cream-dim">
                  Select a script from the list, or start a new one from the starter example. Saved
                  scripts run as soon as they are enabled.
                </p>
                <Button
                  variant="primary"
                  size="sm"
                  icon={<Plus className="size-3.5" aria-hidden="true" />}
                  onClick={startNew}
                  className="mt-4"
                >
                  New script
                </Button>
              </section>
            )}

            <ScriptConsoleCard
              logs={visibleLogs}
              totalLogs={logs.length}
              selectedScriptId={selectedId}
              selectedScriptName={selectedRecord?.name ?? ""}
              scope={consoleScope}
              clearing={clearing}
              onScopeChange={setConsoleScope}
              onClear={() => void handleClearConsole()}
            />
          </div>
        </div>
      </div>

      {referenceOpen ? <ScriptReferenceModal onClose={() => setReferenceOpen(false)} /> : null}
    </div>
  );
}
