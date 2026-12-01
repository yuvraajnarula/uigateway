import type {
  LayerTree,
  LayerNode,
  LayerGroup,
  LayerOperation,
  Wireframe,
  WireframeNode,
} from "./schemas";

/**
 * Build a flat layer tree from the wireframe hierarchy.
 * Returns a LayerTree with all nodes, their hierarchy info, and groups.
 *
 * These two helpers are pure functions over protocol shapes, so they live here
 * rather than in the gateway. `@uigw/profile` builds skill layer contexts and
 * needs them without depending on the gateway.
 */
export function buildLayerTree(wireframe: Wireframe): LayerTree {
  const nodes: LayerNode[] = [];
  const groups: Record<string, LayerGroup> = {};
  const rootId = wireframe.root.id;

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
      let group = groups[node.groupId];
      if (!group) {
        group = {
          id: node.groupId,
          name: node.label ?? node.groupId,
          memberIds: [],
          locked: node.locked ?? false,
          expanded: true,
        };
        groups[node.groupId] = group;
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
  const groups: Record<string, LayerGroup> = {};
  for (const [key, group] of Object.entries(layerTree.groups)) {
    groups[key] = { ...group, memberIds: [...group.memberIds] };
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
        groups[newGroupId] = group;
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
        const group = groups[op.groupId];
        if (group) {
          // Clear groupId from members
          for (const memberId of group.memberIds) {
            const node = nodes.find((n) => n.id === memberId);
            if (node) {
              node.groupId = undefined;
              node.parentId = layerTree.rootId;
            }
          }
          delete groups[op.groupId];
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
            siblings.forEach((s, i) => {
              s.order = i;
            });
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
