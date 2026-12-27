import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  AccountError,
  AccountService,
  type MicrosoftAuthFactory,
  type MicrosoftAuthSession,
  type MicrosoftAuthUpdate,
  normalizeUuid,
} from "@/main/accounts/AccountService";
import { AccountStore } from "@/main/storage/AppStorage";
import { makeTempDir, removeDir } from "../support/helpers";

const cleanups: string[] = [];

afterEach(() => {
  while (cleanups.length) {
    const dir = cleanups.pop();
    if (dir) removeDir(dir);
  }
});

function setup(factory?: MicrosoftAuthFactory) {
  const dir = makeTempDir("accounts");
  cleanups.push(dir);
  const store = new AccountStore(join(dir, "data"));
  const updates: MicrosoftAuthUpdate[] = [];
  const authRoot = join(dir, "auth");
  const service = new AccountService(
    store,
    authRoot,
    (update) => updates.push(update),
    factory ??
      (() => {
        throw new Error("Unexpected Microsoft auth call");
      }),
  );
  return { dir, store, updates, authRoot, service };
}

const PROFILE = {
  id: "069a79f444e94726a5befca90e38aaf5",
  name: "Notch",
};

describe("AccountService offline accounts", () => {
  test("adds offline accounts with derived UUIDs and blocks duplicates", () => {
    const { service } = setup();
    const account = service.addOffline("  Alex_99 ");
    expect(account.mode).toBe("offline");
    expect(account.username).toBe("Alex_99");
    expect(account.uuid).toMatch(/^[0-9a-f-]{36}$/);

    expect(() => service.addOffline("alex_99")).toThrow(AccountError);
    expect(() => service.addOffline("x")).toThrow("3–30");
    expect(service.list()).toHaveLength(1);
  });

  test("persists accounts across service instances", () => {
    const { dir, service } = setup();
    service.addOffline("Persisted");
    const reloaded = new AccountService(
      new AccountStore(join(dir, "data")),
      join(dir, "auth"),
      () => undefined,
    );
    expect(reloaded.list().map((account) => account.username)).toEqual(["Persisted"]);
  });
});

describe("AccountService Microsoft device-code flow", () => {
  test("exposes device code, waits for completion, saves and resolves a session", async () => {
    let resolveToken!: (value: {
      token: string;
      profile: typeof PROFILE;
      certificates?: { profileKeys: undefined };
    }) => void;
    let resolveCalls = 0;

    const factory: MicrosoftAuthFactory = (_flowId, _cacheDir, onCode) => {
      const session: MicrosoftAuthSession = {
        getMinecraftJavaToken(options) {
          if (options.fetchCertificates) {
            resolveCalls += 1;
            return Promise.resolve({
              token: "minecraft-access-token",
              profile: PROFILE,
            });
          }
          onCode({
            userCode: "ABCD-EFGH",
            verificationUri: "https://microsoft.com/devicelogin",
            expiresInSeconds: 900,
          });
          return new Promise((resolve) => {
            resolveToken = resolve;
          });
        },
      };
      return session;
    };

    const { service, updates } = setup(factory);
    const code = await service.startMicrosoftSignIn();
    expect(code.userCode).toBe("ABCD-EFGH");
    expect(code.verificationUri).toBe("https://microsoft.com/devicelogin");
    expect(code.expiresInSeconds).toBe(900);
    expect(code.flowId).toBeTruthy();

    expect(() => service.saveMicrosoftAccount(code.flowId)).toThrow("Finish signing in");

    resolveToken({ token: "ignored-until-resolve", profile: PROFILE });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({
      flowId: code.flowId,
      state: "success",
      profile: { username: "Notch", uuid: normalizeUuid(PROFILE.id) },
    });

    const account = service.saveMicrosoftAccount(code.flowId);
    expect(account.mode).toBe("microsoft");
    expect(account.username).toBe("Notch");
    expect(account.uuid).toBe("069a79f4-44e9-4726-a5be-fca90e38aaf5");
    expect(account.authKey).toBe(code.flowId);
    expect(() => service.saveMicrosoftAccount(code.flowId)).toThrow("no longer available");

    const identity = await service.resolveSession(account);
    expect(identity.mode).toBe("microsoft");
    expect(identity.username).toBe("Notch");
    expect(identity.profileId).toBe(PROFILE.id);
    expect(identity.accessToken).toBe("minecraft-access-token");
    expect(identity.uuid).toBe(account.uuid);
    expect(resolveCalls).toBe(1);
    expect(account.authKey).toBe(code.flowId);
  });

  test("allows one offline and one Microsoft account with the same username", async () => {
    const factory: MicrosoftAuthFactory = (_flowId, _cacheDir, onCode) => ({
      getMinecraftJavaToken(options) {
        if (options.fetchCertificates) {
          return Promise.resolve({ token: "t", profile: PROFILE });
        }
        onCode({
          userCode: "CODE",
          verificationUri: "https://microsoft.com/devicelogin",
          expiresInSeconds: 900,
        });
        return Promise.resolve({ token: "t", profile: PROFILE });
      },
    });

    const { service, store } = setup(factory);
    const offline = service.addOffline("Notch");
    const flow = await service.startMicrosoftSignIn();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const microsoft = service.saveMicrosoftAccount(flow.flowId);

    expect(microsoft.mode).toBe("microsoft");
    expect(microsoft.username).toBe("Notch");
    expect(service.list().map((account) => `${account.mode}:${account.username}`)).toEqual([
      `offline:${offline.username}`,
      `microsoft:${microsoft.username}`,
    ]);
    // Duplicate usernames within the same mode are still rejected.
    expect(() => service.addOffline("notch")).toThrow("offline account");

    store.add({
      id: "offline-extra",
      mode: "offline",
      username: "SharedName",
      uuid: "33333333-4444-4555-8666-777777777777",
      createdAt: 1,
    });
    expect(() =>
      store.add({
        id: "microsoft-extra",
        mode: "microsoft",
        username: "sharedname",
        uuid: "44444444-5555-4666-8777-888888888888",
        authKey: "flow-extra",
        createdAt: 2,
      }),
    ).not.toThrow();
    expect(() =>
      store.add({
        id: "offline-extra-2",
        mode: "offline",
        username: "SHAREDNAME",
        uuid: "55555555-6666-4777-8888-999999999999",
        createdAt: 3,
      }),
    ).toThrow("offline account");
  });

  test("rejects a second Microsoft account with the same username", async () => {
    let profile = PROFILE;
    const factory: MicrosoftAuthFactory = (_flowId, _cacheDir, onCode) => ({
      getMinecraftJavaToken(options) {
        if (options.fetchCertificates) {
          return Promise.resolve({ token: "t", profile });
        }
        onCode({
          userCode: "CODE",
          verificationUri: "https://microsoft.com/devicelogin",
          expiresInSeconds: 900,
        });
        return Promise.resolve({ token: "t", profile });
      },
    });

    const { service } = setup(factory);
    const first = await service.startMicrosoftSignIn();
    await new Promise((resolve) => setTimeout(resolve, 0));
    service.saveMicrosoftAccount(first.flowId);

    profile = { id: "11111111111111111111111111111111", name: "Notch" };
    const second = await service.startMicrosoftSignIn();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(() => service.saveMicrosoftAccount(second.flowId)).toThrow(
      "Microsoft account with this username already exists",
    );
  });

  test("rejects a duplicate Microsoft profile", async () => {
    const factory: MicrosoftAuthFactory = (_flowId, _cacheDir, onCode) => ({
      getMinecraftJavaToken(options) {
        if (options.fetchCertificates) {
          return Promise.resolve({ token: "t", profile: PROFILE });
        }
        onCode({
          userCode: "CODE",
          verificationUri: "https://microsoft.com/devicelogin",
          expiresInSeconds: 900,
        });
        return Promise.resolve({ token: "t", profile: PROFILE });
      },
    });

    const { service } = setup(factory);
    const first = await service.startMicrosoftSignIn();
    await new Promise((resolve) => setTimeout(resolve, 0));
    service.saveMicrosoftAccount(first.flowId);

    const second = await service.startMicrosoftSignIn();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(() => service.saveMicrosoftAccount(second.flowId)).toThrow("already been added");
  });

  test("emits an error update when sign-in fails after the code was shown", async () => {
    const factory: MicrosoftAuthFactory = (_flowId, _cacheDir, onCode) => ({
      getMinecraftJavaToken() {
        onCode({
          userCode: "CODE",
          verificationUri: "https://microsoft.com/devicelogin",
          expiresInSeconds: 900,
        });
        return Promise.reject(new Error("authorization_declined: user cancelled"));
      },
    });

    const { service, updates } = setup(factory);
    const code = await service.startMicrosoftSignIn();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(updates[0]).toMatchObject({
      flowId: code.flowId,
      state: "error",
      error: { message: "authorization_declined: user cancelled" },
    });
    expect(() => service.saveMicrosoftAccount(code.flowId)).toThrow("authorization_declined");
  });

  test("expires sessions cleanly instead of silently starting a new device flow", async () => {
    let callbackInvoked = false;
    const factory: MicrosoftAuthFactory = (_flowId, _cacheDir, onCode) => ({
      getMinecraftJavaToken() {
        try {
          onCode({
            userCode: "CODE",
            verificationUri: "https://microsoft.com/devicelogin",
            expiresInSeconds: 900,
          });
        } catch (error) {
          callbackInvoked = true;
          return Promise.reject(error);
        }
        return Promise.resolve({ token: "t", profile: PROFILE });
      },
    });

    const { service } = setup(factory);
    const account = service.addOffline("Placeholder");
    const microsoft = { ...account, mode: "microsoft" as const, authKey: "missing" };
    await expect(service.resolveSession(microsoft)).rejects.toThrow("sign-in has expired");
    expect(callbackInvoked).toBe(true);
  });

  test("cancelling and deleting removes cached token directories", async () => {
    const factory: MicrosoftAuthFactory = (_flowId, _cacheDir, onCode) => ({
      getMinecraftJavaToken() {
        onCode({
          userCode: "CODE",
          verificationUri: "https://microsoft.com/devicelogin",
          expiresInSeconds: 900,
        });
        return new Promise(() => undefined);
      },
    });

    const { service, authRoot } = setup(factory);
    const flow = await service.startMicrosoftSignIn();
    const cacheDir = join(authRoot, flow.flowId);
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(join(cacheDir, "token.json"), "{}");
    await service.cancelMicrosoftSignIn(flow.flowId);
    expect(existsSync(cacheDir)).toBe(false);

    const microsoft = {
      id: "microsoft-1",
      mode: "microsoft" as const,
      username: "MSUser",
      uuid: "11111111-2222-4333-8444-555555555555",
      authKey: "saved-flow",
      createdAt: Date.now(),
    };
    const savedDir = join(authRoot, "saved-flow");
    mkdirSync(savedDir, { recursive: true });
    writeFileSync(join(savedDir, "token.json"), "{}");
    const internalStore = new AccountStore(join(authRoot, "..", "data"));
    internalStore.add(microsoft);
    await service.deleteAccount(microsoft.id);
    expect(existsSync(savedDir)).toBe(false);
  });

  test("cleans up cache directories when sign-in fails before or after the code is delivered", async () => {
    let createdDir = "";
    const failingStart = setup((_flowId, cacheDir) => {
      createdDir = cacheDir;
      mkdirSync(cacheDir, { recursive: true });
      writeFileSync(join(cacheDir, "token.json"), "{}");
      throw new Error("network unavailable");
    });
    await expect(failingStart.service.startMicrosoftSignIn()).rejects.toThrow(
      "network unavailable",
    );
    expect(existsSync(createdDir)).toBe(false);

    const failingAfterCode = setup((_flowId, cacheDir, onCode) => {
      createdDir = cacheDir;
      mkdirSync(cacheDir, { recursive: true });
      writeFileSync(join(cacheDir, "token.json"), "{}");
      return {
        getMinecraftJavaToken() {
          onCode({
            userCode: "CODE",
            verificationUri: "https://microsoft.com/devicelogin",
            expiresInSeconds: 900,
          });
          return Promise.reject(new Error("authorization_declined"));
        },
      };
    });
    const code = await failingAfterCode.service.startMicrosoftSignIn();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(failingAfterCode.updates.at(-1)).toMatchObject({ flowId: code.flowId, state: "error" });
    expect(existsSync(createdDir)).toBe(false);
    expect(createdDir.length).toBeGreaterThan(0);
  });
});

describe("AccountStore corrupt entry recovery", () => {
  test("skips invalid persisted entries without wiping the remaining accounts", () => {
    const dir = makeTempDir("accounts-corrupt");
    cleanups.push(dir);
    const dataDir = join(dir, "data");
    const store = new AccountStore(dataDir);
    store.add({
      id: "valid-1",
      mode: "offline",
      username: "ValidUser",
      uuid: "11111111-2222-4333-8444-555555555555",
      createdAt: 1,
    });
    const filePath = join(dataDir, "accounts.json");
    const document = JSON.parse(readFileSync(filePath, "utf8")) as {
      accounts: Array<Record<string, unknown>>;
    };
    document.accounts.push({
      id: "broken",
      mode: "offline",
      username: "BrokenUser",
      uuid: "u",
      authKey: "",
      createdAt: 2,
    });
    writeFileSync(filePath, JSON.stringify(document, null, 2), "utf8");

    const reloaded = new AccountStore(dataDir);
    expect(reloaded.list().map((account) => account.username)).toEqual(["ValidUser"]);
    reloaded.add({
      id: "valid-2",
      mode: "offline",
      username: "SecondUser",
      uuid: "22222222-3333-4444-8555-666666666666",
      createdAt: 3,
    });
    expect(reloaded.list().map((account) => account.username)).toEqual(["ValidUser", "SecondUser"]);
    expect(readdirSync(dataDir)).toContain("accounts.json");
  });
});
