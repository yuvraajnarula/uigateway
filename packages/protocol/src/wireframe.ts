import type { WireframeNode } from "./schemas";

export function walkWireframe(root: WireframeNode, visit: (node: WireframeNode, parent?: WireframeNode) => void): void {
  const stack: Array<{ node: WireframeNode; parent?: WireframeNode }> = [{ node: root }];
  while (stack.length > 0) {
    const { node, parent } = stack.pop()!;
    visit(node, parent);
    for (const child of node.children ?? []) stack.push({ node: child, parent: node });
  }
}

export function findWireframeNode(root: WireframeNode, id: string): WireframeNode | undefined {
  let found: WireframeNode | undefined;
  walkWireframe(root, (node) => {
    if (node.id === id) found = node;
  });
  return found;
}

export function wireframeNodeIds(root: WireframeNode): string[] {
  const ids: string[] = [];
  walkWireframe(root, (node) => ids.push(node.id));
  return ids;
}
