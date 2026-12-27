import { describe, expect, test } from "bun:test";
import type { FilterFileSnapshot } from "@shared/contracts/models";
import { FilterConfigWatcher } from "@/main/filters/FilterConfigWatcher";

function setup(initialText: string | null = null) {
  let text = initialText;
  const reloaded: FilterFileSnapshot[] = [];
  const errors: string[] = [];
  const watcher = new FilterConfigWatcher({
    readRawText: () => text,
    allowedVersions: ["1.20.4"],
    intervalMs: 0,
    onReload: (next) => reloaded.push(next),
    onReloadError: (message) => errors.push(message),
  });
  return {
    watcher,
    reloaded,
    errors,
    write(next: string | null) {
      text = next;
    },
  };
}

describe("FilterConfigWatcher", () => {
  test("ignores null and unchanged files, reports malformed edits once, and reloads sanitized snapshots", () => {
    const harness = setup('{"filters":[]}');
    harness.watcher.syncBaseline();
    harness.watcher.poll();
    expect(harness.reloaded).toEqual([]);
    expect(harness.errors).toEqual([]);

    harness.write("{ not json");
    harness.watcher.poll();
    harness.watcher.poll();
    expect(harness.errors).toHaveLength(1);
    expect(harness.errors[0]).toContain("not valid JSON");
    expect(harness.reloaded).toEqual([]);

    harness.write('{"filters":{}}');
    harness.watcher.poll();
    expect(harness.errors).toEqual([
      expect.stringContaining("not valid JSON"),
      '"filters" must be an array.',
    ]);

    harness.write(
      JSON.stringify({
        recentSearches: [" packet:chat_message ", " "],
        detailLevels: { play: { incoming: "off" } },
      }),
    );
    harness.watcher.poll();
    expect(harness.reloaded).toHaveLength(1);
    expect(harness.reloaded[0]?.recentSearches).toEqual(["packet:chat_message"]);
    expect(harness.reloaded[0]?.detailLevels.play.incoming).toBe("off");

    harness.watcher.poll();
    expect(harness.reloaded).toHaveLength(1);

    harness.write('{"filters":[]}');
    harness.watcher.poll();
    expect(harness.reloaded).toHaveLength(2);

    harness.write("garbage");
    harness.watcher.syncBaseline();
    harness.watcher.poll();
    expect(harness.errors).toHaveLength(2);

    harness.write(null);
    harness.watcher.poll();
    expect(harness.errors).toHaveLength(2);
  });

  test("reports a recovered error when a later malformed edit has a new message", () => {
    const harness = setup('{"filters":[]}');
    harness.watcher.syncBaseline();
    harness.write('{"profiles":{}}');
    harness.watcher.poll();
    expect(harness.errors).toEqual(['"profiles" must be an array.']);
    harness.write('{"hiddenPacketTypes":[]}');
    harness.watcher.poll();
    expect(harness.errors).toEqual([
      '"profiles" must be an array.',
      '"hiddenPacketTypes" must be an object.',
    ]);
  });
});
