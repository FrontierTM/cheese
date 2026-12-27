import type {
  Account,
  ActionResult,
  AppError,
  ConnectionSettings,
  VersionCatalog,
} from "@shared/contracts/models";
import { normalizeSettings, settingsFingerprint } from "@/renderer/lib/platform/settings";

const DEFAULT_PERSIST_DEBOUNCE_MS = 350;

export type SettingsSync =
  | { status: "idle" }
  | { status: "pending" }
  | { status: "saving" }
  | { status: "saved" }
  | { status: "error"; error: AppError };

export interface SettingsSyncState {
  bootStatus: "loading" | "ready" | "error";
  settings: ConnectionSettings;
  accounts: Account[];
  catalog: VersionCatalog;
  settingsSync: SettingsSync;
}

export interface SettingsSyncCoordinatorOptions {
  debounceMs?: number;
  getState: () => SettingsSyncState;
  setState: (patch: Partial<Pick<SettingsSyncState, "settings" | "settingsSync">>) => void;
  saveSettings: (
    settings: ConnectionSettings,
  ) => Promise<ActionResult<{ settings: ConnectionSettings }>>;
}

/**
 * Debounced settings-draft persistence: tracks the last saved fingerprint,
 * ignores stale responses, reconciles account changes into the draft, and
 * exposes pending/saving/saved/error feedback.
 */
export class SettingsSyncCoordinator {
  private readonly debounceMs: number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private sequence = 0;
  private lastSavedFingerprint = "";

  constructor(private readonly options: SettingsSyncCoordinatorOptions) {
    this.debounceMs = options.debounceMs ?? DEFAULT_PERSIST_DEBOUNCE_MS;
  }

  /** Mark the given settings as persisted and invalidate any in-flight save. */
  adoptSaved(settings: ConnectionSettings): void {
    this.cancel();
    this.sequence += 1;
    this.lastSavedFingerprint = settingsFingerprint(settings);
  }

  cancel(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  schedule(): void {
    this.cancel();
    this.options.setState({ settingsSync: { status: "pending" } });
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.persist();
    }, this.debounceMs);
  }

  async persist(): Promise<void> {
    const state = this.options.getState();
    if (state.bootStatus !== "ready") return;

    const snapshot = state.settings;
    const fingerprint = settingsFingerprint(snapshot);

    if (fingerprint === this.lastSavedFingerprint) {
      this.sequence += 1;
      this.options.setState({ settingsSync: { status: "saved" } });
      return;
    }

    if (!Number.isFinite(snapshot.targetPort) || !Number.isFinite(snapshot.listenPort)) {
      // Ports are mid-edit; the payload can't be serialized until they are numbers.
      this.sequence += 1;
      this.options.setState({
        settingsSync: {
          status: "error",
          error: {
            code: "draft_incomplete",
            title: "Draft not saved yet",
            message: "Enter a port number between 1 and 65535 to save your draft.",
          },
        },
      });
      return;
    }

    const sequence = ++this.sequence;
    this.options.setState({ settingsSync: { status: "saving" } });

    const result = await this.options.saveSettings(snapshot);
    if (sequence !== this.sequence) return;

    const currentFingerprint = settingsFingerprint(this.options.getState().settings);
    const draftUnchanged = currentFingerprint === fingerprint;

    if (result.ok) {
      this.lastSavedFingerprint = draftUnchanged
        ? fingerprint
        : settingsFingerprint(result.data.settings);
      this.options.setState({
        settingsSync: draftUnchanged ? { status: "saved" } : { status: "pending" },
      });
    } else if (draftUnchanged) {
      this.options.setState({ settingsSync: { status: "error", error: result.error } });
    }
  }

  /**
   * Reconcile the editable draft after accounts changed (add/remove). Local
   * draft edits are preserved. When `selection` is provided (a newly added
   * account selected by main) it becomes the selection; otherwise a selection
   * pointing at a removed account is cleared. The merged draft is then written
   * back so the main process and the form stay in sync.
   */
  reconcileAfterAccounts(selection?: { value: string | null }): void {
    this.cancel();
    this.sequence += 1;
    const state = this.options.getState();
    const base = selection
      ? { ...state.settings, selectedAccountId: selection.value }
      : state.settings;
    const merged = normalizeSettings(base, state.accounts, state.catalog);
    this.options.setState({ settings: merged });
    this.schedule();
  }
}
