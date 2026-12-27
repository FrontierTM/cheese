import { describe, expect, test } from "bun:test";
import type { ActionResult, PacketRowPreview } from "@shared/contracts/models";
import { PacketPreviewQueue } from "@/renderer/store/packetPreviewQueue";

function success(previews: PacketRowPreview[]): ActionResult<{ previews: PacketRowPreview[] }> {
  return { ok: true, data: { previews } };
}

function createHarness(packetIds: number[]) {
  let state: {
    packets: { id: number }[];
    packetPreviews: Record<number, string>;
  } = {
    packets: packetIds.map((id) => ({ id })),
    packetPreviews: {},
  };
  const fetchCalls: number[][] = [];
  const applied: PacketRowPreview[] = [];
  const queue = new PacketPreviewQueue({
    getState: () => state,
    fetchPreviews: async (ids) => {
      fetchCalls.push([...ids]);
      return success(ids.map((id) => ({ id, dataPreview: `preview-${id}` })));
    },
    applyPreviews: (previews) => {
      applied.push(...previews);
      state = {
        ...state,
        packetPreviews: {
          ...state.packetPreviews,
          ...Object.fromEntries(previews.map((preview) => [preview.id, preview.dataPreview])),
        },
      };
    },
    batchSize: 2,
    batchDelayMs: 1,
  });
  return {
    queue,
    fetchCalls,
    applied,
    getState: () => state,
    setState: (next: typeof state) => {
      state = next;
    },
  };
}

describe("PacketPreviewQueue", () => {
  test("batches requests, skips cached/duplicate/invalid ids, and drains remaining batches", async () => {
    const harness = createHarness([1, 2, 3, 4]);
    harness.getState().packetPreviews[4] = "cached";

    harness.queue.request([1, 1, Number.NaN, 4, 2, 3]);
    await harness.queue.flush();
    expect(harness.fetchCalls).toEqual([[1, 2]]);
    expect(harness.applied).toEqual([
      { id: 1, dataPreview: "preview-1" },
      { id: 2, dataPreview: "preview-2" },
    ]);

    await harness.queue.flush();
    expect(harness.fetchCalls).toEqual([[1, 2], [3]]);
    expect(harness.applied).toContainEqual({ id: 3, dataPreview: "preview-3" });

    harness.queue.request([1, 2, 3]);
    await harness.queue.flush();
    expect(harness.fetchCalls).toHaveLength(2);
  });

  test("drops forgotten, missing, and unchanged previews and allows re-requesting forgotten ids", async () => {
    const harness = createHarness([1, 2]);
    let resolveFetch!: (value: ActionResult<{ previews: PacketRowPreview[] }>) => void;
    harness.queue = new PacketPreviewQueue({
      getState: () => harness.getState(),
      fetchPreviews: (ids) => {
        harness.fetchCalls.push([...ids]);
        return new Promise((resolve) => {
          resolveFetch = resolve;
        });
      },
      applyPreviews: (previews) => {
        harness.applied.push(...previews);
      },
      batchSize: 128,
      batchDelayMs: 1,
    });

    harness.queue.request([1, 2]);
    const pendingFlush = harness.queue.flush();
    harness.queue.forget([1]);
    harness.setState({
      packets: [{ id: 2 }],
      packetPreviews: {},
    });
    resolveFetch(
      success([
        { id: 1, dataPreview: "stale" },
        { id: 2, dataPreview: "fresh" },
        { id: 3, dataPreview: "missing" },
      ]),
    );
    await pendingFlush;
    expect(harness.applied).toEqual([{ id: 2, dataPreview: "fresh" }]);

    harness.setState({ packets: [{ id: 1 }, { id: 2 }], packetPreviews: {} });
    let nextResolve!: (value: ActionResult<{ previews: PacketRowPreview[] }>) => void;
    harness.queue = new PacketPreviewQueue({
      getState: () => harness.getState(),
      fetchPreviews: (ids) => {
        harness.fetchCalls.push([...ids]);
        return new Promise((resolve) => {
          nextResolve = resolve;
        });
      },
      applyPreviews: (previews) => {
        harness.applied.push(...previews);
      },
      batchSize: 128,
      batchDelayMs: 1,
    });
    harness.queue.request([1]);
    const retryFlush = harness.queue.flush();
    nextResolve(success([{ id: 1, dataPreview: "recovered" }]));
    await retryFlush;
    expect(harness.fetchCalls).toEqual([[1, 2], [1]]);
    expect(harness.applied).toContainEqual({ id: 1, dataPreview: "recovered" });
  });

  test("reset ignores an in-flight response and rejected batches release their ids", async () => {
    const applied: PacketRowPreview[] = [];
    let state = { packets: [{ id: 5 }], packetPreviews: {} as Record<number, string> };
    let resolveFetch!: (value: ActionResult<{ previews: PacketRowPreview[] }>) => void;
    let calls = 0;
    const queue = new PacketPreviewQueue({
      getState: () => state,
      fetchPreviews: () => {
        calls += 1;
        if (calls === 1) {
          return new Promise((resolve) => {
            resolveFetch = resolve;
          });
        }
        if (calls === 2) return Promise.reject(new Error("transport failed"));
        return Promise.resolve(success([{ id: 5, dataPreview: "fresh" }]));
      },
      applyPreviews: (previews) => {
        applied.push(...previews);
        state = {
          ...state,
          packetPreviews: { 5: previews[previews.length - 1]?.dataPreview ?? "" },
        };
      },
      batchDelayMs: 1,
    });

    queue.request([5]);
    const staleFlush = queue.flush();
    queue.reset();
    resolveFetch(success([{ id: 5, dataPreview: "stale" }]));
    await staleFlush;
    expect(applied).toEqual([]);

    queue.request([5]);
    await queue.flush();
    expect(applied).toEqual([]);

    queue.request([5]);
    await queue.flush();
    expect(applied).toEqual([{ id: 5, dataPreview: "fresh" }]);
  });
});
