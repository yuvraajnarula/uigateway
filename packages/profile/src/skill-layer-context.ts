import type { LayerTree, LayerNode, LayerGroup, ComponentInstance, LayerOperation } from "@uigw/protocol";

/**
 * Context provided to skills for layer-aware operations.
 * Skills receive this context when they declare layerSelectors/layerOperations.
 */
export interface SkillLayerContext {
  /** The full layer tree with all nodes and hierarchy info. */
  layerTree: LayerTree;

  /** Resolved component instances from layer processing. */
  componentInstances: ComponentInstance[];

  /** Select layers using a CSS-like selector. */
  selectLayers: (selector: string) => LayerNode[];

  /** Apply a layer operation and return the modified tree. */
  applyOperation: (op: LayerOperation) => LayerTree;

  /** Get a component instance by its instance ID. */
  getComponentInstance: (instanceId: string) => ComponentInstance | undefined;

  /** Get all nodes in a group. */
  getGroupMembers: (groupId: string) => LayerNode[];

  /** Get the group a node belongs to. */
  getNodeGroup: (nodeId: string) => LayerGroup | undefined;

  /** Check if a node is locked (directly or via group). */
  isLocked: (nodeId: string) => boolean;

  /** Check if a node is visible (directly and all ancestors). */
  isVisible: (nodeId: string) => boolean;

  /** Get the full path from root to a node. */
  getNodePath: (nodeId: string) => LayerNode[];
}

/**
 * Create a skill layer context from the layer processing result.
 */
export function createSkillLayerContext(
  layerTree: LayerTree,
  componentInstances: ComponentInstance[],
): SkillLayerContext {
  const nodeMap = new Map(layerTree.nodes.map((n) => [n.id, n]));
  const groupMap: Record<string, LayerGroup> = { ...layerTree.groups };
  const instanceMap = new Map(componentInstances.map((i) => [i.instanceId, i]));

  function selectLayers(selector: string): LayerNode[] {
    const results: LayerNode[] = [];

    if (selector.startsWith("#")) {
      // ID selector
      const id = selector.slice(1);
      const node = layerTree.nodes.find((n) => n.id === id);
      if (node) results.push(node);
    } else if (selector.startsWith("[")) {
      // Attribute selector - e.g., [componentRef="shadcn/button"]
      const attrMatch = selector.match(/\[(\w+)(?:="([^"]*)")?\]/);
      if (attrMatch) {
        const attr = attrMatch[1];
        const value = attrMatch[2];
        for (const node of layerTree.nodes) {
          const nodeValue = node[attr as keyof LayerNode];
          if (nodeValue !== undefined && (value === undefined || nodeValue === value)) {
            results.push(node);
          }
        }
      }
    } else if (selector.startsWith(".")) {
      // Class-like selector - e.g., .group:header
      const className = selector.slice(1);
      if (className.startsWith("group:")) {
        const groupId = className.slice(6);
        const group = groupMap[groupId];
        if (group) {
          for (const memberId of group.memberIds) {
            const node = layerTree.nodes.find((n) => n.id === memberId);
            if (node) results.push(node);
          }
        }
      } else if (className.startsWith("kind:")) {
        const kind = className.slice(5);
        for (const node of layerTree.nodes) {
          if (node.kind === kind) results.push(node);
        }
      } else if (className === "locked") {
        for (const node of layerTree.nodes) {
          if (node.locked) results.push(node);
        }
      } else if (className === "visible") {
        for (const node of layerTree.nodes) {
          if (node.visible) results.push(node);
        }
      } else if (className === "component") {
        for (const node of layerTree.nodes) {
          if (node.componentRef) results.push(node);
        }
      }
    } else {
      // Tag/kind selector
      for (const node of layerTree.nodes) {
        if (node.kind === selector || node.label === selector) {
          results.push(node);
        }
      }
    }

    return results;
  }

  function applyOperation(op: LayerOperation): LayerTree {
    // Import dynamically to avoid circular dependency
    const { applyLayerOperations } = require("../gateway/layers");
    return applyLayerOperations(layerTree, [op]);
  }

  function getComponentInstance(instanceId: string): ComponentInstance | undefined {
    return instanceMap.get(instanceId);
  }

  function getGroupMembers(groupId: string): LayerNode[] {
    const group = groupMap[groupId];
    if (!group) return [];
    return group.memberIds.map((id) => nodeMap.get(id)!).filter(Boolean);
  }

  function getNodeGroup(nodeId: string): LayerGroup | undefined {
    const node = nodeMap.get(nodeId);
    if (!node?.groupId) return undefined;
    return groupMap[node.groupId];
  }

  function isLocked(nodeId: string): boolean {
    const node = nodeMap.get(nodeId);
    if (!node) return false;
    if (node.locked) return true;
    // Check group lock
    if (node.groupId) {
      const group = groupMap[node.groupId];
      if (group?.locked) return true;
    }
    // Check parent lock
    let current: string | null = node.parentId;
    while (current) {
      const parent = nodeMap.get(current);
      if (parent?.locked) return true;
      current = parent?.parentId ?? null;
    }
    return false;
  }

  function isVisible(nodeId: string): boolean {
    const node = nodeMap.get(nodeId);
    if (!node) return false;
    if (!node.visible) return false;
    // Check parent visibility
    let current: string | null = node.parentId;
    while (current) {
      const parent = nodeMap.get(current);
      if (parent && !parent.visible) return false;
      current = parent?.parentId ?? null;
    }
    return true;
  }

  function getNodePath(nodeId: string): LayerNode[] {
    const path: LayerNode[] = [];
    let current: LayerNode | undefined = nodeMap.get(nodeId);
    while (current) {
      path.unshift(current);
      current = current.parentId ? nodeMap.get(current.parentId) : undefined;
    }
    return path;
  }

  return {
    layerTree,
    componentInstances,
    selectLayers,
    applyOperation,
    getComponentInstance,
    getGroupMembers,
    getNodeGroup,
    isLocked,
    isVisible,
    getNodePath,
  };
}

/**
 * Execute a skill's layer operations against the layer tree.
 * Returns the modified layer tree.
 */
export function executeSkillLayerOperations(
  context: SkillLayerContext,
  operations: LayerOperation[],
): LayerTree {
  let currentTree = context.layerTree;
  for (const op of operations) {
    currentTree = context.applyOperation(op);
  }
  return currentTree;
}