import type { AppError } from "@shared/contracts/models";
import type { BunMessages, BunRequests, CheeseRPC } from "@shared/contracts/rpc";
import { Electroview } from "electrobun/view";

const DEFAULT_TIMEOUT_MS = 20_000;

/** Transport-level failure (timeout, bridge error, or unavailable runtime). */
export class RpcTransportError extends Error {
  readonly appError: AppError;

  constructor(appError: AppError) {
    super(appError.message);
    this.name = "RpcTransportError";
    this.appError = appError;
  }
}

export interface RpcIncomingHandlers {
  packetsAdded: (payload: BunMessages["packetsAdded"]) => void;
  packetsRemoved: (payload: BunMessages["packetsRemoved"]) => void;
  proxyStateChanged: (payload: BunMessages["proxyStateChanged"]) => void;
  transferRequested: (payload: BunMessages["transferRequested"]) => void;
  transferRequestResolved: (payload: BunMessages["transferRequestResolved"]) => void;
  microsoftAuthUpdated: (payload: BunMessages["microsoftAuthUpdated"]) => void;
  errorOccurred: (payload: BunMessages["errorOccurred"]) => void;
  filterAlerts: (payload: BunMessages["filterAlerts"]) => void;
  filterIgnored: (payload: BunMessages["filterIgnored"]) => void;
  filterConfigReloaded: (payload: BunMessages["filterConfigReloaded"]) => void;
  filterConfigReloadError: (payload: BunMessages["filterConfigReloadError"]) => void;
  logError: (payload: BunMessages["logError"]) => void;
  titleBarOverlay: (payload: BunMessages["titleBarOverlay"]) => void;
  scriptsChanged: (payload: BunMessages["scriptsChanged"]) => void;
  scriptLogs: (payload: BunMessages["scriptLogs"]) => void;
  interceptChanged: (payload: BunMessages["interceptChanged"]) => void;
  mcpUsageChanged: (payload: BunMessages["mcpUsageChanged"]) => void;
  botsChanged: (payload: BunMessages["botsChanged"]) => void;
}

type RawRequest = (
  method: keyof BunRequests,
  params: unknown,
  options?: { maxRequestTime?: number },
) => Promise<unknown>;

export interface RequestOptions {
  timeoutMs?: number;
}

let rawRequest: RawRequest | null = null;
let initFailure: AppError | null = null;
let initialized = false;

function unavailableError(detail?: string): AppError {
  return {
    code: "rpc_unavailable",
    title: "Background service unavailable",
    message:
      detail ??
      "Cheese couldn't reach its local background service. The window may have been opened outside the desktop app.",
    hint: "Restart Cheese from the desktop app, then try again.",
  };
}

/**
 * Create the Electroview RPC bridge and subscribe to main-process messages.
 * Must run once, before bootstrap is requested or any state is loaded.
 */
export function initRpc(handlers: RpcIncomingHandlers): void {
  if (initialized) return;
  initialized = true;

  if (typeof window === "undefined" || !window.__electrobun) {
    initFailure = unavailableError(
      "Cheese's desktop bridge isn't available in this window. Open the app through Electrobun.",
    );
    rawRequest = null;
    return;
  }

  try {
    const rpc = Electroview.defineRPC<CheeseRPC>({
      maxRequestTime: DEFAULT_TIMEOUT_MS,
      handlers: {
        requests: {},
        messages: {
          packetsAdded: (payload) => handlers.packetsAdded(payload),
          packetsRemoved: (payload) => handlers.packetsRemoved(payload),
          proxyStateChanged: (payload) => handlers.proxyStateChanged(payload),
          transferRequested: (payload) => handlers.transferRequested(payload),
          transferRequestResolved: (payload) => handlers.transferRequestResolved(payload),
          microsoftAuthUpdated: (payload) => handlers.microsoftAuthUpdated(payload),
          errorOccurred: (payload) => handlers.errorOccurred(payload),
          filterAlerts: (payload) => handlers.filterAlerts(payload),
          filterIgnored: (payload) => handlers.filterIgnored(payload),
          filterConfigReloaded: (payload) => handlers.filterConfigReloaded(payload),
          filterConfigReloadError: (payload) => handlers.filterConfigReloadError(payload),
          logError: (payload) => handlers.logError(payload),
          titleBarOverlay: (payload) => handlers.titleBarOverlay(payload),
          scriptsChanged: (payload) => handlers.scriptsChanged(payload),
          scriptLogs: (payload) => handlers.scriptLogs(payload),
          interceptChanged: (payload) => handlers.interceptChanged(payload),
          mcpUsageChanged: (payload) => handlers.mcpUsageChanged(payload),
          botsChanged: (payload) => handlers.botsChanged(payload),
        },
      },
    });

    new Electroview({ rpc });
    // The request proxy is callable directly: (method, params, options).
    rawRequest = rpc.request as unknown as RawRequest;
  } catch (error) {
    initFailure = unavailableError(
      error instanceof Error && error.message ? error.message : undefined,
    );
    rawRequest = null;
  }
}

function normalizeRpcError(method: string, error: unknown): AppError {
  const raw = error instanceof Error ? error.message : String(error);
  const timedOut = /timed out/i.test(raw);
  return {
    code: timedOut ? "rpc_timeout" : "rpc_failed",
    title: timedOut ? "Cheese took too long to respond" : "Background service error",
    message: timedOut
      ? `The "${method}" request timed out before the background service answered.`
      : raw || `The "${method}" request failed unexpectedly.`,
    hint: timedOut
      ? "Give it a moment and try again. If it keeps happening, restart Cheese."
      : undefined,
    context: `RPC method: ${method}`,
  };
}

/** Raw typed request. Throws RpcTransportError on transport failures. */
export async function request<K extends keyof BunRequests>(
  method: K,
  params: BunRequests[K]["params"],
  options?: RequestOptions,
): Promise<BunRequests[K]["response"]> {
  if (!rawRequest) {
    throw new RpcTransportError(initFailure ?? unavailableError());
  }

  try {
    const requestOptions =
      options?.timeoutMs !== undefined ? { maxRequestTime: options.timeoutMs } : undefined;
    return (await rawRequest(method, params, requestOptions)) as BunRequests[K]["response"];
  } catch (error) {
    if (error instanceof RpcTransportError) throw error;
    throw new RpcTransportError(normalizeRpcError(String(method), error));
  }
}

type ActionMethod = {
  [K in keyof BunRequests]: [Extract<BunRequests[K]["response"], { ok: false }>] extends [never]
    ? never
    : K;
}[keyof BunRequests];

/**
 * Call a mutating request that answers with ActionResult<T>. Transport errors
 * are folded into `{ ok: false, error }` so callers only handle one shape.
 */
export async function action<K extends ActionMethod>(
  method: K,
  params: BunRequests[K]["params"],
  options?: RequestOptions,
): Promise<BunRequests[K]["response"]> {
  try {
    return await request(method, params, options);
  } catch (error) {
    const appError =
      error instanceof RpcTransportError
        ? error.appError
        : normalizeRpcError(String(method), error);
    return { ok: false, error: appError } as BunRequests[K]["response"];
  }
}
