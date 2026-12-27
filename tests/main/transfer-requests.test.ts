import { describe, expect, test } from "bun:test";
import type { TransferDecision, TransferRequest } from "@shared/contracts/models";
import { TransferRequestBroker } from "@/main/app/transfer/transferRequests";
import type { TransferAuthorizationDetails } from "@/main/proxy/ProxySession";

function details(sessionId: number): TransferAuthorizationDetails {
  return {
    sessionId,
    version: "1.20.4",
    state: "play",
    host: "next.example",
    port: 25565,
    fromHost: "play.example",
    fromPort: 25565,
    timestamp: 10,
  };
}

function setup(timeoutMs = 1_000) {
  let nextId = 0;
  const requested: TransferRequest[] = [];
  const resolved: Array<{ requestId: string; decision: TransferDecision }> = [];
  const broker = new TransferRequestBroker({
    timeoutMs,
    createId: () => `req-${++nextId}`,
    onRequested: (request) => requested.push(request),
    onResolved: (requestId, decision) => resolved.push({ requestId, decision }),
  });
  return { broker, requested, resolved };
}

describe("TransferRequestBroker", () => {
  test("allow and deny policies resolve immediately without prompts", async () => {
    const { broker, requested, resolved } = setup();
    await expect(broker.authorize(details(1), "allow")).resolves.toBe("allow");
    await expect(broker.authorize(details(1), "deny")).resolves.toBe("deny");
    expect(requested).toEqual([]);
    expect(resolved).toEqual([]);
  });

  test("ask policy emits a request and settle resolves it once", async () => {
    const { broker, requested, resolved } = setup();
    const verdict = broker.authorize(details(4), "ask");
    expect(requested).toEqual([{ id: "req-1", ...details(4) }]);
    expect(broker.has("req-1")).toBe(true);

    expect(broker.settle("req-1", "allow", "allow")).toBe(true);
    await expect(verdict).resolves.toBe("allow");
    expect(broker.has("req-1")).toBe(false);
    expect(broker.settle("req-1", "deny", "deny")).toBe(false);
    expect(resolved).toEqual([{ requestId: "req-1", decision: "allow" }]);
  });

  test("always-allow settles the selected request before the remaining pending ones", async () => {
    const { broker, requested, resolved } = setup();
    const first = broker.authorize(details(1), "ask");
    const second = broker.authorize(details(2), "ask");
    const third = broker.authorize(details(3), "ask");
    expect(requested.map((request) => request.id)).toEqual(["req-1", "req-2", "req-3"]);

    broker.settle("req-2", "allow", "always_allow");
    broker.settleAll("allow", "always_allow");

    await expect(Promise.all([first, second, third])).resolves.toEqual(["allow", "allow", "allow"]);
    expect(resolved).toEqual([
      { requestId: "req-2", decision: "always_allow" },
      { requestId: "req-1", decision: "always_allow" },
      { requestId: "req-3", decision: "always_allow" },
    ]);
  });

  test("cancelSession denies only that session while cancelAll denies everything", async () => {
    const { broker, resolved } = setup();
    const sessionOne = broker.authorize(details(1), "ask");
    const sessionTwo = broker.authorize(details(2), "ask");
    const sessionThree = broker.authorize(details(2), "ask");

    broker.cancelSession(1);
    await expect(sessionOne).resolves.toBe("deny");
    expect(broker.has("req-2")).toBe(true);
    expect(broker.has("req-3")).toBe(true);

    broker.cancelAll();
    await expect(Promise.all([sessionTwo, sessionThree])).resolves.toEqual(["deny", "deny"]);
    expect(resolved.every((entry) => entry.decision === "deny")).toBe(true);
  });

  test("unanswered requests time out with deny", async () => {
    const { broker, resolved } = setup(5);
    const verdict = broker.authorize(details(7), "ask");
    await expect(verdict).resolves.toBe("deny");
    expect(broker.has("req-1")).toBe(false);
    expect(resolved).toEqual([{ requestId: "req-1", decision: "deny" }]);
  });
});
