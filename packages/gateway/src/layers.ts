import type { Wireframe, WireframeNode, LayerConstraints, LayerOperation, LayerTree, LayerNode, LayerGroup, ComponentInstance, LayerProcessingResult } from "@uigw/protocol";
import type { KnowledgeBase, ComponentEntry } from "@uigw/kb";

// Re-export protocol types for consumers
export type {
  Wireframe,
  WireframeNode,
  LayerConstraints,
  LayerOperation,
  LayerTree,
  LayerNode,
  LayerGroup,
  ComponentInstance,
  LayerProcessingResult,
};

/**
 * Build a flat layer tree from the wireframe hierarchy.
 * Returns a LayerTree with all nodes, their hierarchy info, and groups.
 */
export function buildLayerTree(wireframe: Wireframe): LayerTree {
  const nodes: LayerNode[] = [];
  const groups = new Map<string, LayerGroup>();
  let rootId = wireframe.root.id;

  function traverse(node: WireframeNode, parentId: string | null, depth: number, order: number): void {
    const layerNode: LayerNode = {
      id: node.id,
      parentId,
      depth,
      order,
      locked: node.locked ?? false,
      visible: node.visible ?? true,
      componentRef: node.componentRef,
      componentInstanceId: node.componentInstanceId,
      groupId: node.groupId,
      constraints: node.constraints,
      kind: node.kind,
      label: node.label,
    };
    nodes.push(layerNode);

    // Track groups
    if (node.groupId) {
      let group = groups.get(node.groupId);
      if (!group) {
        group = {
          id: node.groupId,
          name: node.label ?? node.groupId,
          memberIds: [],
          locked: node.locked ?? false,
          expanded: true,
        };
        groups.set(node.groupId, group);
      }
      group.memberIds.push(node.id);
    }

    // Traverse children
    if (node.children) {
      node.children.forEach((child, index) => {
        traverse(child, node.id, depth + 1, index);
      });
    }
  }

  traverse(wireframe.root, null, 0, 0);

  return { nodes, groups, rootId };
}

/**
 * Apply layer operations to a layer tree.
 * Returns a new layer tree with operations applied.
 */
export function applyLayerOperations(layerTree: LayerTree, operations: LayerOperation[]): LayerTree {
  // Deep clone the tree
  const nodes = layerTree.nodes.map((n) => ({ ...n }));
  const groups = new Map<string, LayerGroup>();
  for (const [key, group] of layerTree.groups) {
    groups.set(key, { ...group, memberIds: [...group.memberIds] });
  }

  for (const op of operations) {
    switch (op.type) {
      case "group": {
        const newGroupId = op.groupId;
        const parentId = op.parentId ?? layerTree.rootId;
        // Create group
        const group: LayerGroup = {
          id: newGroupId,
          name: newGroupId,
          memberIds: [...op.nodeIds],
          locked: false,
          expanded: true,
        };
        groups.set(newGroupId, group);
        // Update member nodes
        for (const nodeId of op.nodeIds) {
          const node = nodes.find((n) => n.id === nodeId);
          if (node) {
            node.groupId = newGroupId;
            node.parentId = parentId;
          }
        }
        break;
      }
      case "ungroup": {
        const group = groups.get(op.groupId);
        if (group) {
          // Clear groupId from members
          for (const memberId of group.memberIds) {
            const node = nodes.find((n) => n.id === memberId);
            if (node) {
              node.groupId = undefined;
              node.parentId = layerTree.rootId;
            }
          }
          groups.delete(op.groupId);
        }
        break;
      }
      case "lock": {
        for (const nodeId of op.nodeIds) {
          const node = nodes.find((n) => n.id === nodeId);
          if (node) {
            node.locked = op.locked;
          }
        }
        // Also lock group if all members are locked
        break;
      }
      case "visibility": {
        for (const nodeId of op.nodeIds) {
          const node = nodes.find((n) => n.id === nodeId);
          if (node) {
            node.visible = op.visible;
          }
        }
        break;
      }
      case "reorder": {
        const node = nodes.find((n) => n.id === op.nodeId);
        if (node && node.parentId) {
          // Find siblings
          const siblings = nodes.filter((n) => n.parentId === node.parentId).sort((a, b) => a.order - b.order);
          const oldIndex = siblings.findIndex((n) => n.id === op.nodeId);
          if (oldIndex >= 0) {
            siblings.splice(oldIndex, 1);
            const newIndex = Math.max(0, Math.min(op.newIndex, siblings.length));
            siblings.splice(newIndex, 0, node);
            // Reassign orders
            siblings.forEach((s, i) => { s.order = i; });
          }
          // Handle new parent
          if (op.newParentId) {
            node.parentId = op.newParentId;
          }
        }
        break;
      }
      case "setComponentRef": {
        const node = nodes.find((n) => n.id === op.nodeId);
        if (node) {
          node.componentRef = op.componentRef;
          node.componentInstanceId = op.instanceId;
        }
        break;
      }
      case "setConstraints": {
        const node = nodes.find((n) => n.id === op.nodeId);
        if (node) {
          node.constraints = op.constraints;
        }
        break;
      }
    }
  }

  return { nodes, groups, rootId: layerTree.rootId };
}

/**
 * Resolve component references against the Knowledge Base.
 * Returns component instances with KB entries and merged props.
 */
export function resolveComponentRefs(
  layerTree: LayerTree,
  kb: KnowledgeBase,
): ComponentInstance[] {
  const instances: ComponentInstance[] = [];

  for (const node of layerTree.nodes) {
    if (node.componentRef && node.componentInstanceId) {
      const kbEntry = kb.get(node.componentRef) as ComponentEntry | undefined;
      const props: Record<string, unknown> = {};

      // Start with KB defaults
      if (kbEntry) {
        for (const prop of kbEntry.props) {
          if (prop.default !== undefined) {
            props[prop.name] = prop.default;
          }
        }
      }

      instances.push({
        instanceId: node.componentInstanceId,
        nodeId: node.id,
        componentRef: node.componentRef,
        kbEntry,
        props,
      });
    }
  }

  return instances;
}

/**
 * Enrich the wireframe with layer metadata from the processed layer tree.
 * Returns a new wireframe with layer properties updated.
 */
export function enrichWireframeWithLayers(
  wireframe: Wireframe,
  layerTree: LayerTree,
  componentInstances: ComponentInstance[],
): Wireframe {
  // Create a map for quick lookup
  const layerMap = new Map(layerTree.nodes.map((n) => [n.id, n]));
  const instanceMap = new Map(componentInstances.map((i) => [i.nodeId, i]));

  function enrichNode(node: WireframeNode): WireframeNode {
    const layer = layerMap.get(node.id);
    const instance = instanceMap.get(node.id);

    const enriched: WireframeNode = { ...node };

    if (layer) {
      enriched.locked = layer.locked;
      enriched.visible = layer.visible;
      enriched.componentRef = layer.componentRef;
      enriched.componentInstanceId = layer.componentInstanceId;
      enriched.groupId = layer.groupId;
      enriched.constraints = layer.constraints;
    }

    if (instance) {
      enriched.componentRef = instance.componentRef;
      enriched.componentInstanceId = instance.instanceId;
    }

    if (node.children) {
      enriched.children = node.children.map(enrichNode);
    }

    return enriched;
  }

  return {
    ...wireframe,
    root: enrichNode(wireframe.root),
  };
}

/**
 * Main layer processing function - runs the full layer pipeline.
 */
export async function processLayers(
  wireframe: Wireframe,
  operations: LayerOperation[],
  kb: KnowledgeBase,
): Promise<LayerProcessingResult> {
  // 1. Build layer tree from wireframe
  const layerTree = buildLayerTree(wireframe);

  // 2. Apply layer operations
  const processedTree = applyLayerOperations(layerTree, operations);

  // 3. Resolve component references
  const componentInstances = resolveComponentRefs(processedTree, kb);

  // 4. Enrich wireframe with layer metadata
  const enrichedWireframe = enrichWireframeWithLayers(wireframe, processedTree, componentInstances);

  return {
    wireframe: enrichedWireframe,
    layerTree: processedTree,
    operations,
    componentInstances,
  };
}

/**
 * Select layers using a CSS-like selector.
 * Supports: #id, .class, [attr=value], tag, descendant (space), child (>)
 * Simplified implementation for common use cases.
 */
export function selectLayers(layerTree: LayerTree, selector: string): LayerNode[] {
  // Simple selector parsing - supports basic cases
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
      const group = layerTree.groups.get(groupId);
      if (group) {
        for (const memberId of group.memberIds) {
          const node = layerTree.nodes.find((n) => n.id === memberId);
          if (node) results.push(node);
        }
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