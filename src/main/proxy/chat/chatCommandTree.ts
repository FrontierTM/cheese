interface CommandNodeLike {
  children?: number[];
  extraNodeData?: { name?: string; parser?: string };
}

export interface PlayerInfoLike {
  nodes?: unknown;
  rootIndex?: number;
}

export type CommandArgumentTree = Record<string, [string, number]>;

/**
 * Extract commands that accept a `minecraft:message` argument from a
 * clientbound declare_commands packet, mapping command name to
 * `[argumentName, argumentDepth]`.
 */
export function parseCommandTree(packet: PlayerInfoLike): CommandArgumentTree {
  if (!Array.isArray(packet.nodes)) return {};
  const nodes = packet.nodes as CommandNodeLike[];
  const root = nodes[Number(packet.rootIndex)];
  if (!root || !Array.isArray(root.children)) return {};
  const tree: CommandArgumentTree = {};
  const visit = (node: CommandNodeLike | undefined, commandName: string, depth: number) => {
    if (!node?.extraNodeData || depth > 32) return;
    const { name, parser } = node.extraNodeData;
    if (parser === "minecraft:message" && typeof name === "string") {
      tree[commandName] = [name, depth];
    }
    for (const childIndex of node.children ?? []) {
      visit(nodes[childIndex], commandName, depth + 1);
    }
  };
  for (const commandIndex of root.children) {
    const node = nodes[commandIndex];
    const commandName = node?.extraNodeData?.name;
    if (typeof commandName === "string") visit(node, commandName, 0);
  }
  return tree;
}

export interface CommandArgumentTarget {
  argumentName: string;
  signableText: string;
}

/** Resolve the signable argument text for a `/command ...` string. */
export function commandArgumentTarget(
  tree: Readonly<CommandArgumentTree>,
  command: string,
): CommandArgumentTarget | null {
  const parts = command.split(" ");
  const commandName = parts[0] ?? "";
  const mapping = tree[commandName];
  if (!mapping) return null;
  const [argumentName, sliceIndex] = mapping;
  const signableParts = parts.slice(sliceIndex);
  if (signableParts.length === 0) return null;
  return { argumentName, signableText: signableParts.join(" ") };
}
