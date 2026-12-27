import { describe, expect, test } from "bun:test";
import type {
  Account,
  ActionResult,
  AppError,
  ConnectionSettings,
  VersionCatalog,
} from "@shared/contracts/models";
import { SettingsSyncCoordinator, type SettingsSyncState } from "@/renderer/store/settingsSync";

const CATALOG: VersionCatalog = { versions: ["1.20.4"], defaultVersion: "1.20.4" };
const ACCOUNTS: Account[] = [
  {
    id: "acc-1",
    mode: "offline",
    username: "Tester",
    uuid: "00000000-0000-0000-0000-000000000001",
    createdAt: 1,
  },
];

function settings(overrides: Partial<ConnectionSettings> = {}): ConnectionSettings {
  return {
    targetHost: "play.example",
    targetPort: 25565,
    version: "1.20.4",
    listenHost: "127.0.0.1",
    listenPort: 25565,
    spoofHost: "",
    spoofUuid: "",
    forgeFml: "",
    selectedAccountId: "acc-1",
    ...overrides,
  };
}

function saved(value: ConnectionSettings): ActionResult<{ settings: ConnectionSettings }> {
  return { ok: true, data: { settings: value } };
}

function failed(message: string): ActionResult<{ settings: ConnectionSettings }> {
  return {
    ok: false,
    error: { code: "save_failed", title: "Couldn't save", message } satisfies AppError,
  };
}

function setup(debounceMs = 1) {
  let state: SettingsSyncState = {
    bootStatus: "ready",
    settings: settings(),
    accounts: ACCOUNTS,
    catalog: CATALOG,
    settingsSync: { status: "idle" },
  };
  const saveCalls: ConnectionSettings[] = [];
  let nextResult: (
    value: ConnectionSettings,
  ) => Promise<ActionResult<{ settings: ConnectionSettings }>> = async (value) => saved(value);
  const coordinator = new SettingsSyncCoordinator({
    debounceMs,
    getState: () => state,
    setState: (patch) => {
      state = { ...state, ...patch };
    },
    saveSettings: async (value) => {
      saveCalls.push(value);
      return nextResult(value);
    },
  });
  return {
    coordinator,
    saveCalls,
    getState: () => state,
    setState: (patch: Partial<SettingsSyncState>) => {
      state = { ...state, ...patch };
    },
    setNextResult: (handler: typeof nextResult) => {
      nextResult = handler;
    },
  };
}

const wait = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));

describe("SettingsSyncCoordinator", () => {
  test("debounces drafts, skips unchanged fingerprints, and saves changed settings", async () => {
    const harness = setup();
    const initial = settings();
    harness.coordinator.adoptSaved(initial);
    harness.coordinator.schedule();
    expect(harness.getState().settingsSync).toEqual({ status: "pending" });
    await wait();
    expect(harness.saveCalls).toEqual([]);
    expect(harness.getState().settingsSync).toEqual({ status: "saved" });

    const changed = settings({ targetHost: "changed.example" });
    harness.setState({ settings: changed });
    harness.coordinator.schedule();
    await wait();
    expect(harness.saveCalls).toEqual([changed]);
    expect(harness.getState().settingsSync).toEqual({ status: "saved" });

    await harness.coordinator.persist();
    expect(harness.saveCalls).toHaveLength(1);
  });

  test("reports incomplete ports without calling the save bridge", async () => {
    const harness = setup();
    harness.coordinator.adoptSaved(settings());
    harness.setState({ settings: settings({ targetPort: Number.NaN }) });
    await harness.coordinator.persist();
    expect(harness.saveCalls).toEqual([]);
    expect(harness.getState().settingsSync).toMatchObject({
      status: "error",
      error: { code: "draft_incomplete" },
    });
  });

  test("ignores superseded responses and marks edits made during a save as pending", async () => {
    const harness = setup();
    const initial = settings();
    harness.coordinator.adoptSaved(initial);
    const draft1 = settings({ targetHost: "first.example" });
    harness.setState({ settings: draft1 });
    let resolveSave!: (value: ActionResult<{ settings: ConnectionSettings }>) => void;
    harness.setNextResult(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    );

    const firstSave = harness.coordinator.persist();
    expect(harness.getState().settingsSync).toEqual({ status: "saving" });
    const draft2 = settings({ targetHost: "second.example" });
    harness.setState({ settings: draft2 });
    resolveSave(saved(draft1));
    await firstSave;
    expect(harness.getState().settingsSync).toEqual({ status: "pending" });

    harness.setNextResult(async (value) => saved(value));
    await harness.coordinator.persist();
    expect(harness.saveCalls).toEqual([draft1, draft2]);
    expect(harness.getState().settingsSync).toEqual({ status: "saved" });
  });

  test("stops stale in-flight saves after adoptSaved invalidates them", async () => {
    const harness = setup();
    harness.coordinator.adoptSaved(settings());
    harness.setState({ settings: settings({ targetHost: "stale.example" }) });
    let resolveSave!: (value: ActionResult<{ settings: ConnectionSettings }>) => void;
    harness.setNextResult(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    );
    const pendingSave = harness.coordinator.persist();
    const replacement = settings({ targetHost: "fresh.example" });
    harness.coordinator.adoptSaved(replacement);
    harness.setState({ settingsSync: { status: "idle" } });
    resolveSave(saved(replacement));
    await pendingSave;
    expect(harness.getState().settingsSync).toEqual({ status: "idle" });
  });

  test("reconciles account changes into the draft and schedules persistence", async () => {
    const harness = setup();
    harness.coordinator.adoptSaved(settings());
    harness.setState({ accounts: [] });
    harness.coordinator.reconcileAfterAccounts();
    expect(harness.getState().settings.selectedAccountId).toBeNull();
    expect(harness.getState().settingsSync).toEqual({ status: "pending" });
    await wait();
    expect(harness.saveCalls).toHaveLength(1);
    expect(harness.saveCalls[0]?.selectedAccountId).toBeNull();

    harness.setState({
      accounts: [
        ...ACCOUNTS,
        {
          id: "acc-2",
          mode: "offline",
          username: "Other",
          uuid: "00000000-0000-0000-0000-000000000002",
          createdAt: 2,
        },
      ],
    });
    harness.coordinator.reconcileAfterAccounts({ value: "acc-2" });
    expect(harness.getState().settings.selectedAccountId).toBe("acc-2");
  });

  test("surfaces save failures only while the draft still matches the snapshot", async () => {
    const harness = setup();
    harness.coordinator.adoptSaved(settings());
    harness.setState({ settings: settings({ targetHost: "error.example" }) });
    harness.setNextResult(async () => failed("disk full"));
    await harness.coordinator.persist();
    expect(harness.getState().settingsSync).toEqual({
      status: "error",
      error: { code: "save_failed", title: "Couldn't save", message: "disk full" },
    });
  });
});
