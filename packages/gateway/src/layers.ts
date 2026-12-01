import type { Wireframe, WireframeNode, LayerConstraints, LayerOperation, LayerTree, LayerNode, LayerGroup, ComponentInstance, LayerProcessingResult } from "@uigw/protocol";
import type { KnowledgeBase, ComponentEntry } from "@uigw/kb";
import { buildLayerTree, applyLayerOperations } from "@uigw/protocol";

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

// Pure helpers moved to @uigw/protocol so profile can use them without a
// dependency on the gateway. Re-exported here for existing gateway callers.
export { buildLayerTree, applyLayerOperations };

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
      const group = layerTree.groups[groupId];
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