import { describe, expect, test } from "bun:test";
import type { AppError, ProtocolState } from "@shared/contracts/models";
import {
  ProxyTransferController,
  type ProxyTransferHost,
} from "@/main/proxy/controllers/ProxyTransferController";
import type {
  RedirectEndpoint,
  TransferAuthorizationDetails,
} from "@/main/proxy/controllers/proxySessionTypes";

function setup(overrides: Partial<ProxyTransferHost> = {}) {
  const events: string[] = [];
  let localState: ProtocolState = "play";
  let active = true;
  const host: ProxyTransferHost = {
    version: "1.21",
    sessionId: 7,
    targetHost: "old.example",
    targetPort: 25565,
    localAddress: "127.0.0.1",
    authorizeTransfer: async (details: TransferAuthorizationDetails) => {
      events.push(`authorize:${details.host}:${details.port}:${details.fromHost}`);
      return "allow";
    },
    createTransferRedirect: async (hostName, port): Promise<RedirectEndpoint> => {
      events.push(`redirect:${hostName}:${port}`);
      return { host: "127.0.0.1", port: 25566 };
    },
    isActive: () => active,
    localState: () => localState,
    kickLocal: (message) => events.push(`kick:${message}`),
    reportError: (error: AppError) => events.push(`error:${error.code}`),
    forwardOriginalTransfer: (_raw, state, data) =>
      events.push(`forward:${state}:${String(data.host)}`),
    serializeLocalTransfer: (rewritten) => {
      events.push(`serialize:${String(rewritten.host)}:${String(rewritten.port)}`);
      return Buffer.from([1, 2, 3]);
    },
    deliverRewrittenTransfer: (_raw, state, rewritten) =>
      events.push(`deliver:${state}:${String(rewritten.host)}:${String(rewritten.port)}`),
    ...overrides,
  };
  return {
    controller: new ProxyTransferController(host),
    events,
    setLocalState: (state: ProtocolState) => {
      localState = state;
    },
    deactivate: () => {
      active = false;
    },
  };
}

describe("ProxyTransferController", () => {
  test("ignores versions without transfer support and invalid destinations", () => {
    const unsupported = setup({ version: "1.20.4" });
    unsupported.controller.begin("play", { host: "next.example", port: 25565 }, Buffer.from([1]));
    expect(unsupported.controller.blocking).toBe(false);
    expect(unsupported.events).toEqual([]);

    const invalid = setup();
    invalid.controller.begin("play", { host: "", port: 0 }, Buffer.from([1]));
    expect(invalid.controller.blocking).toBe(false);
    expect(invalid.events).toEqual(["kick:The server sent an invalid transfer destination."]);
  });

  test("denies blocked transfers after authorization", async () => {
    const ctx = setup({ authorizeTransfer: async () => "deny" });
    ctx.controller.begin("configuration", { host: "next.example", port: 25565 }, Buffer.from([1]));
    expect(ctx.controller.inFlight).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ctx.events).toEqual(["kick:Cheese blocked the transfer to next.example:25565."]);
    expect(ctx.controller.blocking).toBe(true);
  });

  test("rewrites and delivers after the local client enters the target state", async () => {
    const ctx = setup();
    ctx.setLocalState("configuration");
    ctx.controller.begin("play", { host: "next.example", port: 25565 }, Buffer.from([1]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ctx.events).toEqual([
      "authorize:next.example:25565:old.example",
      "redirect:next.example:25565",
    ]);

    ctx.setLocalState("play");
    ctx.controller.deliverPending();
    expect(ctx.events.slice(2)).toEqual([
      "serialize:127.0.0.1:25566",
      "deliver:play:127.0.0.1:25566",
    ]);
    expect(ctx.controller.forwarded).toBe(true);
  });

  test("forwards the original destination when the redirect listener fails", async () => {
    const ctx = setup({ createTransferRedirect: async () => null });
    ctx.controller.begin("play", { host: "next.example", port: 25565 }, Buffer.from([1]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ctx.events).toContain("error:transfer_redirect_failed");
    expect(ctx.events.at(-1)).toBe("forward:play:next.example");
    expect(ctx.controller.forwarded).toBe(true);
  });

  test("ignores late responses after the session becomes inactive", async () => {
    const ctx = setup({
      authorizeTransfer: async () => {
        ctx.deactivate();
        return "allow";
      },
    });
    ctx.controller.begin("play", { host: "next.example", port: 25565 }, Buffer.from([1]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ctx.events).toEqual([]);
  });
});
