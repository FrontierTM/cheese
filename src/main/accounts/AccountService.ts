import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type {
  Account,
  DeviceCodeState,
  MicrosoftDeviceCode,
  MicrosoftProfileSummary,
} from "@shared/contracts/models";
import { findDuplicateUsername, isValidUsername } from "@shared/validation/validation";
import { Authflow, Titles } from "prismarine-auth";
import { offlineUuid, stripUuidDashes } from "@/main/protocol/catalog";
import type { SessionIdentity } from "@/main/proxy/ProxySession";
import type { ProfileKeys } from "@/main/proxy/upstreamEncryption";
import type { AccountStore } from "@/main/storage/AppStorage";

interface MicrosoftTokenResult {
  token: string | null;
  profile?: { id: string; name: string };
  certificates?: { profileKeys?: ProfileKeys };
}

export interface MicrosoftAuthSession {
  getMinecraftJavaToken(options: {
    fetchProfile: boolean;
    fetchCertificates: boolean;
  }): Promise<MicrosoftTokenResult>;
}

export type MicrosoftAuthFactory = (
  flowId: string,
  cacheDir: string,
  onCode: (code: DeviceCodeState) => void,
) => MicrosoftAuthSession;

export type MicrosoftAuthUpdate =
  | { flowId: string; state: "success"; profile: MicrosoftProfileSummary }
  | { flowId: string; state: "error"; error: { message: string } };

export class AccountError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AccountError";
  }
}

interface PendingFlow {
  flowId: string;
  cacheDir: string;
  cancelled: boolean;
  saved: boolean;
  codeDelivered: boolean;
  status: "starting" | "ready" | "error";
  profile?: MicrosoftProfileSummary;
  error?: string;
  resolveCode: (code: DeviceCodeState) => void;
  rejectCode: (error: Error) => void;
}

const EXPIRED_SESSION_MESSAGE =
  "Your Microsoft sign-in has expired. Add the account again to sign in.";

function createLiveAuthSession(
  flowId: string,
  cacheDir: string,
  onCode: (code: DeviceCodeState) => void,
): MicrosoftAuthSession {
  return new Authflow(
    flowId,
    cacheDir,
    {
      flow: "live",
      authTitle: Titles.MinecraftNintendoSwitch,
      deviceType: "Nintendo",
    },
    (response) => {
      onCode({
        userCode: response.user_code,
        verificationUri: response.verification_uri,
        expiresInSeconds: response.expires_in,
      });
    },
  ) as unknown as MicrosoftAuthSession;
}

export function normalizeUuid(raw: string): string {
  const hex = stripUuidDashes(raw.trim());
  if (!/^[0-9a-f]{32}$/i.test(hex)) {
    return raw.trim();
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`.toLowerCase();
}

function humanizeAuthError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const redacted = raw.replace(/[A-Za-z0-9+/=_-]{80,}/g, "[redacted]");
  return redacted.length > 320 ? `${redacted.slice(0, 317)}...` : redacted;
}

export class AccountService {
  private readonly flows = new Map<string, PendingFlow>();

  constructor(
    private readonly store: AccountStore,
    private readonly authRoot: string,
    private readonly emitUpdate: (update: MicrosoftAuthUpdate) => void,
    private readonly authFactory: MicrosoftAuthFactory = createLiveAuthSession,
  ) {}

  list(): Account[] {
    return this.store.list();
  }

  addOffline(usernameInput: string): Account {
    const username = usernameInput.trim();
    if (!isValidUsername(username)) {
      throw new AccountError("invalid_username", "Use 3–30 letters, numbers or underscores.");
    }
    if (findDuplicateUsername(this.list(), username, "offline")) {
      throw new AccountError(
        "duplicate_account",
        "An offline account with this username already exists.",
      );
    }

    const account: Account = {
      id: randomUUID(),
      mode: "offline",
      username,
      uuid: offlineUuid(username),
      createdAt: Date.now(),
    };
    this.store.add(account);
    return account;
  }

  async startMicrosoftSignIn(): Promise<MicrosoftDeviceCode> {
    const flowId = randomUUID();
    const cacheDir = join(this.authRoot, flowId);

    let resolveCode!: (code: DeviceCodeState) => void;
    let rejectCode!: (error: Error) => void;
    const codePromise = new Promise<DeviceCodeState>((resolve, reject) => {
      resolveCode = resolve;
      rejectCode = reject;
    });

    const pending: PendingFlow = {
      flowId,
      cacheDir,
      cancelled: false,
      saved: false,
      codeDelivered: false,
      status: "starting",
      resolveCode,
      rejectCode,
    };
    this.flows.set(flowId, pending);

    let auth: MicrosoftAuthSession;
    try {
      auth = this.authFactory(flowId, cacheDir, (code) => {
        if (pending.cancelled || pending.codeDelivered) return;
        pending.codeDelivered = true;
        pending.resolveCode(code);
      });
    } catch (error) {
      this.flows.delete(flowId);
      await rm(cacheDir, { recursive: true, force: true }).catch(() => undefined);
      throw new AccountError("microsoft_sign_in_failed", humanizeAuthError(error));
    }

    void this.completeMicrosoftFlow(pending, auth);

    try {
      const code = await codePromise;
      return {
        flowId,
        userCode: code.userCode,
        verificationUri: code.verificationUri,
        expiresInSeconds: code.expiresInSeconds,
      };
    } catch (error) {
      this.flows.delete(flowId);
      await rm(cacheDir, { recursive: true, force: true }).catch(() => undefined);
      throw new AccountError(
        "microsoft_sign_in_failed",
        error instanceof Error
          ? humanizeAuthError(error)
          : "Microsoft sign-in could not be started.",
      );
    }
  }

  saveMicrosoftAccount(flowId: string): Account {
    const pending = this.flows.get(flowId);
    if (!pending) {
      throw new AccountError(
        "sign_in_not_found",
        "This Microsoft sign-in is no longer available. Start again.",
      );
    }
    if (pending.status === "error") {
      throw new AccountError(
        "microsoft_sign_in_failed",
        pending.error ?? "Microsoft sign-in failed.",
      );
    }
    if (pending.status !== "ready" || !pending.profile) {
      throw new AccountError(
        "sign_in_pending",
        "Finish signing in with Microsoft before saving the account.",
      );
    }

    const profile = pending.profile;
    const existing = this.list();
    if (
      existing.some((account) => stripUuidDashes(account.uuid) === stripUuidDashes(profile.uuid))
    ) {
      throw new AccountError("duplicate_account", "This Microsoft account has already been added.");
    }
    if (findDuplicateUsername(existing, profile.username, "microsoft")) {
      throw new AccountError(
        "duplicate_account",
        "A Microsoft account with this username already exists.",
      );
    }

    const account: Account = {
      id: randomUUID(),
      mode: "microsoft",
      username: profile.username,
      uuid: profile.uuid,
      authKey: flowId,
      createdAt: Date.now(),
    };
    this.store.add(account);
    pending.saved = true;
    this.flows.delete(flowId);
    return account;
  }

  async cancelMicrosoftSignIn(flowId: string): Promise<void> {
    const pending = this.flows.get(flowId);
    if (!pending) return;
    pending.cancelled = true;
    this.flows.delete(flowId);
    if (!pending.saved) {
      await rm(pending.cacheDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async deleteAccount(id: string): Promise<Account> {
    const existing = this.list().find((account) => account.id === id);
    if (!existing) {
      throw new AccountError("account_not_found", "That account no longer exists.");
    }
    if (existing.mode === "microsoft" && existing.authKey) {
      await rm(join(this.authRoot, existing.authKey), { recursive: true, force: true });
    }
    const removed = this.store.remove(id);
    if (!removed) {
      throw new AccountError("account_not_found", "That account no longer exists.");
    }
    return removed;
  }

  async resolveSession(account: Account): Promise<SessionIdentity> {
    if (account.mode === "offline") {
      return {
        mode: "offline",
        username: account.username,
        uuid: normalizeUuid(account.uuid),
      };
    }

    if (!account.authKey) {
      throw new AccountError("microsoft_sign_in_expired", EXPIRED_SESSION_MESSAGE);
    }

    const cacheDir = join(this.authRoot, account.authKey);
    let auth: MicrosoftAuthSession;
    try {
      auth = this.authFactory(account.authKey, cacheDir, () => {
        throw new Error(EXPIRED_SESSION_MESSAGE);
      });
    } catch (error) {
      throw new AccountError("microsoft_sign_in_failed", humanizeAuthError(error));
    }

    let result: MicrosoftTokenResult;
    try {
      result = await auth.getMinecraftJavaToken({
        fetchProfile: true,
        fetchCertificates: true,
      });
    } catch (error) {
      throw new AccountError(
        "microsoft_sign_in_expired",
        `${EXPIRED_SESSION_MESSAGE} (${humanizeAuthError(error)})`,
      );
    }

    if (!result.token || !result.profile) {
      throw new AccountError("microsoft_sign_in_expired", EXPIRED_SESSION_MESSAGE);
    }

    const profileKeys = result.certificates?.profileKeys;
    const uuid = normalizeUuid(result.profile.id);

    return {
      mode: "microsoft",
      username: result.profile.name,
      uuid,
      profileId: stripUuidDashes(result.profile.id),
      accessToken: result.token,
      profileKeys,
    };
  }

  private async completeMicrosoftFlow(
    pending: PendingFlow,
    auth: MicrosoftAuthSession,
  ): Promise<void> {
    try {
      let result: MicrosoftTokenResult | null = null;
      let tokenError: unknown;
      let tokenFailed = false;
      try {
        result = await auth.getMinecraftJavaToken({
          fetchProfile: true,
          fetchCertificates: false,
        });
      } catch (error) {
        tokenFailed = true;
        tokenError = error;
      }
      if (pending.cancelled) return;

      if (tokenFailed) {
        this.failMicrosoftFlow(pending, tokenError);
        return;
      }
      const profileData = result?.profile;
      if (!profileData?.id || !profileData.name) {
        this.failMicrosoftFlow(
          pending,
          new Error("Microsoft did not return a Minecraft profile for this account."),
        );
        return;
      }

      const profile: MicrosoftProfileSummary = {
        flowId: pending.flowId,
        username: profileData.name,
        uuid: normalizeUuid(profileData.id),
      };
      pending.profile = profile;
      pending.status = "ready";
      try {
        this.emitUpdate({ flowId: pending.flowId, state: "success", profile });
      } catch (error) {
        if (!pending.cancelled) this.failMicrosoftFlow(pending, error);
      }
    } finally {
      if (!pending.saved && (pending.cancelled || pending.status === "error")) {
        await rm(pending.cacheDir, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  }

  private failMicrosoftFlow(pending: PendingFlow, error: unknown): void {
    const message = humanizeAuthError(error);
    pending.status = "error";
    pending.error = message;
    if (!pending.codeDelivered) {
      pending.rejectCode(new Error(message));
    } else {
      this.emitUpdate({
        flowId: pending.flowId,
        state: "error",
        error: { message },
      });
    }
  }
}
