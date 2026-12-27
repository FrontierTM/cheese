import type {
  Account,
  ActionResult,
  ConnectionSettings,
  MicrosoftDeviceCode,
} from "@shared/contracts/models";
import { AccountError, type AccountService } from "@/main/accounts/AccountService";
import { fail, ok } from "@/main/actionResult";

export interface AccountActionsServiceOptions {
  accountService: AccountService;
  isListeningOrStarting: () => boolean;
  getSettings: () => ConnectionSettings;
  /** Persist and return the settings snapshot with the selected account changed. */
  selectAccount: (accountId: string | null) => ConnectionSettings;
}

/** Account-facing RPC handlers: offline add, Microsoft device-code flows, and deletion. */
export class AccountActionsService {
  constructor(private readonly options: AccountActionsServiceOptions) {}

  private proxyRunningFailure(action: "adding" | "removing"): ActionResult<never> {
    return fail(
      "proxy_running",
      "Disconnect first",
      action === "adding"
        ? "Stop listening before adding an account."
        : "Stop listening before removing an account.",
    );
  }

  addOfflineAccount(
    username: unknown,
  ): ActionResult<{ account: Account; settings: ConnectionSettings }> {
    if (this.options.isListeningOrStarting()) return this.proxyRunningFailure("adding");
    if (typeof username !== "string") {
      return fail("invalid_username", "Invalid username", "Enter a username to add.");
    }

    try {
      const account = this.options.accountService.addOffline(username);
      const saved = this.options.selectAccount(account.id);
      return ok({ account, settings: saved });
    } catch (error) {
      if (error instanceof AccountError) {
        return fail(error.code, "Could not add account", error.message);
      }
      return fail(
        "account_add_failed",
        "Could not add account",
        "The account could not be saved.",
        undefined,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  async startMicrosoftSignIn(): Promise<ActionResult<MicrosoftDeviceCode>> {
    if (this.options.isListeningOrStarting()) return this.proxyRunningFailure("adding");
    try {
      return ok(await this.options.accountService.startMicrosoftSignIn());
    } catch (error) {
      if (error instanceof AccountError) {
        return fail(
          error.code,
          "Microsoft sign-in unavailable",
          error.message,
          "Check your internet connection and try again.",
        );
      }
      return fail(
        "microsoft_sign_in_failed",
        "Microsoft sign-in unavailable",
        "Cheese could not start Microsoft sign-in.",
        "Check your internet connection and try again.",
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  microsoftAuthSave(
    flowId: unknown,
  ): ActionResult<{ account: Account; settings: ConnectionSettings }> {
    if (this.options.isListeningOrStarting()) return this.proxyRunningFailure("adding");
    if (typeof flowId !== "string" || !flowId) {
      return fail("sign_in_not_found", "Sign-in expired", "Start Microsoft sign-in again.");
    }
    try {
      const account = this.options.accountService.saveMicrosoftAccount(flowId);
      const saved = this.options.selectAccount(account.id);
      return ok({ account, settings: saved });
    } catch (error) {
      if (error instanceof AccountError) {
        return fail(error.code, "Could not save Microsoft account", error.message);
      }
      return fail(
        "account_add_failed",
        "Could not save Microsoft account",
        "The account could not be saved.",
        undefined,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  async microsoftAuthCancel(flowId: unknown): Promise<ActionResult<{ cancelled: true }>> {
    if (typeof flowId === "string" && flowId) {
      await this.options.accountService.cancelMicrosoftSignIn(flowId);
    }
    return ok({ cancelled: true });
  }

  async deleteAccount(id: unknown): Promise<ActionResult<{ settings: ConnectionSettings }>> {
    if (typeof id !== "string" || !id) {
      return fail("account_not_found", "Account not found", "That account no longer exists.");
    }
    if (this.options.isListeningOrStarting()) return this.proxyRunningFailure("removing");

    try {
      await this.options.accountService.deleteAccount(id);
      const selectedAccountId = this.options.getSettings().selectedAccountId;
      const settings =
        selectedAccountId === id ? this.options.selectAccount(null) : this.options.getSettings();
      return ok({ settings });
    } catch (error) {
      if (error instanceof AccountError) {
        return fail(error.code, "Could not remove account", error.message);
      }
      return fail(
        "account_delete_failed",
        "Could not remove account",
        "The account could not be removed.",
        undefined,
        error instanceof Error ? error.message : String(error),
      );
    }
  }
}
