import type { LiveViewRequests, LiveViewRPC } from "@shared/contracts/rpc";
import { Electroview } from "electrobun/view";
import { errorMessage } from "./errors";

const DEFAULT_TIMEOUT_MS = 20_000;

type RawRequest = (
  method: keyof LiveViewRequests,
  params: unknown,
  options?: { maxRequestTime?: number },
) => Promise<unknown>;

let rawRequest: RawRequest | null = null;
let initFailure: string | null = null;

/** Create the Electroview RPC bridge for the dedicated live view window. */
export function initLiveRpc(): void {
  if (typeof window === "undefined" || !window.__electrobun) {
    initFailure =
      "Cheese's desktop bridge isn't available in this window. Open live view from Cheese Settings.";
    return;
  }

  try {
    const rpc = Electroview.defineRPC<LiveViewRPC>({
      maxRequestTime: DEFAULT_TIMEOUT_MS,
      handlers: {
        requests: {},
        messages: {},
      },
    });
    new Electroview({ rpc });
    rawRequest = rpc.request as unknown as RawRequest;
  } catch (error) {
    initFailure = errorMessage(error) || "Cheese's live view bridge failed to start.";
    rawRequest = null;
  }
}

/** Send one typed request to the live view handlers in the main process. */
export async function liveRequest<K extends keyof LiveViewRequests>(
  method: K,
  params: LiveViewRequests[K]["params"],
  options?: { timeoutMs?: number },
): Promise<LiveViewRequests[K]["response"]> {
  if (!rawRequest) {
    throw new Error(initFailure ?? "Cheese's live view bridge isn't available.");
  }
  const requestOptions =
    options?.timeoutMs !== undefined ? { maxRequestTime: options.timeoutMs } : undefined;
  try {
    return (await rawRequest(method, params, requestOptions)) as LiveViewRequests[K]["response"];
  } catch (error) {
    throw new Error(errorMessage(error) || `Live view request "${String(method)}" failed.`);
  }
}
