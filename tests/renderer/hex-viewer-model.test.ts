import { describe, expect, test } from "bun:test";
import {
  cellClassName,
  cellTitle,
  parseRawHex,
  type RowCell,
  readByte,
  rowMatchMask,
} from "@/renderer/components/ui/viewers/hex/hexViewerModel";

function cell(overrides: Partial<RowCell> = {}): RowCell {
  return {
    byteIndex: 0,
    hex: "0a",
    ascii: "\n",
    isMatch: false,
    isActive: false,
    isHovered: false,
    isHoverPeer: false,
    isLinked: false,
    isLinkedPinned: false,
    ...overrides,
  };
}

describe("hex viewer model", () => {
  test("parses raw hex states", () => {
    expect(parseRawHex("")).toEqual({ status: "empty" });
    expect(parseRawHex("abc")).toEqual({ status: "invalid" });
    expect(parseRawHex("zz")).toEqual({ status: "invalid" });
    expect(parseRawHex("0aFF")).toEqual({ status: "ready", byteLength: 2 });
  });

  test("reads bytes case-insensitively", () => {
    expect(readByte("0aFF", 0)).toBe(0x0a);
    expect(readByte("0aFF", 1)).toBe(0xff);
  });

  test("builds a row mask for sorted ranges overlapping the row", () => {
    expect(rowMatchMask(undefined, 0, 16)).toBe(0);
    expect(rowMatchMask([], 0, 0)).toBe(0);
    expect(
      rowMatchMask(
        [
          { start: 0, end: 2 },
          { start: 5, end: 7 },
          { start: 15, end: 20 },
          { start: 32, end: 34 },
        ],
        0,
        16,
      ),
    ).toBe((1 << 0) | (1 << 1) | (1 << 5) | (1 << 6) | (1 << 15));
    expect(rowMatchMask([{ start: 16, end: 20 }], 16, 16)).toBe(0b1111);
    expect(rowMatchMask([{ start: 0, end: 16 }], 16, 16)).toBe(0);
  });

  test("maps linked/active/match cells to classes and titles", () => {
    expect(cellClassName("hx-byte", cell())).toBe("hx-byte");
    expect(cellClassName("hx-byte", cell({ isMatch: true, isLinked: true, isActive: true }))).toBe(
      "hx-byte is-match is-linked is-active",
    );
    expect(cellClassName("hx-byte", cell({ isLinked: true, isLinkedPinned: true }))).toBe(
      "hx-byte is-linked is-linked-pinned",
    );
    expect(cellTitle(cell({ isMatch: true }))).toBe("Search match");
    expect(cellTitle(cell({ isMatch: true, isActive: true }))).toBe("Active search match");
    expect(cellTitle(cell())).toBeUndefined();
  });
});
