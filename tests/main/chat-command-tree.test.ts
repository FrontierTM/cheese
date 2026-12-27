import { describe, expect, test } from "bun:test";
import { commandArgumentTarget, parseCommandTree } from "@/main/proxy/chat/chatCommandTree";

const NODES = [
  { children: [1, 2] },
  { extraNodeData: { name: "msg" }, children: [3] },
  { extraNodeData: { name: "help" }, children: [] },
  { extraNodeData: { name: "targets" }, children: [4] },
  { extraNodeData: { name: "message", parser: "minecraft:message" }, children: [] },
];

describe("chat command tree", () => {
  test("extracts commands with minecraft:message arguments and their depth", () => {
    expect(parseCommandTree({ nodes: NODES, rootIndex: 0 })).toEqual({
      msg: ["message", 2],
    });
  });

  test("handles missing roots, malformed nodes, and depth limits", () => {
    expect(parseCommandTree({})).toEqual({});
    expect(parseCommandTree({ nodes: "bad" })).toEqual({});
    expect(parseCommandTree({ nodes: NODES, rootIndex: 99 })).toEqual({});
    const nodes: Array<{
      children: number[];
      extraNodeData?: { name: string; parser?: string };
    }> = [{ children: [1] }, { extraNodeData: { name: "deep" }, children: [] }];
    let parent = 1;
    for (let depth = 0; depth <= 33; depth += 1) {
      const index = nodes.length;
      nodes.push({ children: [], extraNodeData: { name: `a${depth}` } });
      nodes[parent]!.children.push(index);
      parent = index;
    }
    nodes.push({
      children: [],
      extraNodeData: { name: "message", parser: "minecraft:message" },
    });
    nodes[parent]!.children.push(nodes.length - 1);
    expect(parseCommandTree({ nodes, rootIndex: 0 })).toEqual({});
  });

  test("resolves signable argument text by depth slice", () => {
    const tree = parseCommandTree({ nodes: NODES, rootIndex: 0 });
    expect(commandArgumentTarget(tree, "msg Steve hello world")).toEqual({
      argumentName: "message",
      signableText: "hello world",
    });
    expect(commandArgumentTarget(tree, "msg")).toBeNull();
    expect(commandArgumentTarget(tree, "unknown hello")).toBeNull();
  });
});
