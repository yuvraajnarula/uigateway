# Plan: Figma-like Layers Integration Stage

## Overview
Add a "Layers" processing stage to the pipeline that extends the wireframe system with Figma-like capabilities:
- Hierarchical layer system with grouping/ungrouping
- Locked/unlocked state for layers
- Component references for skill composition
- Visual tree operations (reorder, nest, flatten)

## Current Pipeline Position
```
Handoff → Profile Detection → Design MD Compile → Satisfiability → KB Build → Intent Matching → Verification → Result
                    ↑
              NEW: Layer Processing Stage
```

The layer stage runs after profile detection and before satisfiability, enriching the wireframe with layer metadata that flows through to intent matching and skill execution.

## Implementation Status: ✅ COMPLETED (All 5 Phases)

| Phase | Description | Status |
|-------|-------------|--------|
| 1 | Schema & Types | ✅ Done |
| 2 | Layer Processor | ✅ Done |
| 3 | Pipeline Integration | ✅ Done |
| 4 | Skill Integration | ✅ Done |
| 5 | CLI & Testing | ✅ Done |

## Schema Extensions (packages/protocol/src/schemas.ts)

### Extended WireframeNode
```typescript
// New properties added to WireframeNodeSchema
interface WireframeNode {
  // ...existing fields
  id: string;
  kind: "page" | "section" | "region" | "element" | "component";
  label?: string;
  role?: string;
  text?: string;
  children?: WireframeNode[];
  
  // NEW: Layer properties
  locked?: boolean;                    // Prevents modification
  visible?: boolean;                   // Visibility toggle
  componentRef?: string;               // Reference to KB component_id (e.g., "shadcn/button")
  componentInstanceId?: string;        // Unique instance ID for duplicate components
  groupId?: string;                    // Group membership for grouping/ungrouping
  zIndex?: number;                     // Explicit z-order within parent
  constraints?: LayerConstraints;      // Layout constraints (Figma-like)
  pluginData?: Record<string, unknown>; // Extensible metadata for skills
}

interface LayerConstraints {
  horizontal?: "left" | "center" | "right" | "scale" | "left-right";
  vertical?: "top" | "center" | "bottom" | "scale" | "top-bottom";
  minWidth?: number;
  minHeight?: number;
  maxWidth?: number;
  maxHeight?: number;
}
```

### Layer Operations (new types)
```typescript
// Layer tree operations
type LayerOperation = 
  | { type: "group"; nodeIds: string[]; groupId: string; parentId?: string }
  | { type: "ungroup"; groupId: string }
  | { type: "lock"; nodeIds: string[]; locked: boolean }
  | { type: "visibility"; nodeIds: string[]; visible: boolean }
  | { type: "reorder"; nodeId: string; newIndex: number; newParentId?: string }
  | { type: "setComponentRef"; nodeId: string; componentRef: string; instanceId: string }
  | { type: "setConstraints"; nodeId: string; constraints: LayerConstraints };

// Layer processing result
interface LayerProcessingResult {
  wireframe: Wireframe;           // Enhanced wireframe with layer metadata
  layerTree: LayerTree;           // Flattened layer list with hierarchy info
  operations: LayerOperation[];   // Operations applied
  componentInstances: ComponentInstance[]; // Resolved component references
}

interface LayerTree {
  nodes: LayerNode[];
  groups: Record<string, LayerGroup>; // Changed from Map to Record for Zod compatibility
  rootId: string;
}

interface LayerNode {
  id: string;
  parentId: string | null;
  depth: number;
  order: number;
  locked: boolean;
  visible: boolean;
  componentRef?: string;
  componentInstanceId?: string;
  groupId?: string;
  constraints?: LayerConstraints;
  kind: WireframeKind;
  label?: string;
}

interface LayerGroup {
  id: string;
  name: string;
  memberIds: string[];
  locked: boolean;
  expanded: boolean;
}

interface ComponentInstance {
  instanceId: string;
  nodeId: string;
  componentRef: string;
  kbEntry?: ComponentEntry;  // Resolved from KB
  props: Record<string, unknown>; // Merged from KB defaults + wireframe overrides
}
```

## Pipeline Integration (packages/gateway/src/gateway.ts)

### New Stage: `processLayers`
```typescript
private async processLayers(
  handoff: Handoff,
  design: CompiledDesign,
  kb: KnowledgeBase,
): Promise<LayerProcessingResult> {
  // 1. Parse wireframe into layer tree
  const layerTree = buildLayerTree(handoff.wireframe.root);
  
  // 2. Apply any layer operations from handoff.metadata.layers
  const operations = handoff.metadata?.layers as LayerOperation[] ?? [];
  const processedTree = applyLayerOperations(layerTree, operations);
  
  // 3. Resolve component references against KB
  const componentInstances = resolveComponentRefs(processedTree, kb);
  
  // 4. Merge component props with wireframe data
  const enrichedWireframe = enrichWireframeWithLayers(handoff.wireframe, processedTree, componentInstances);
  
  return { wireframe: enrichedWireframe, layerTree: processedTree, operations, componentInstances };
}
```

### Integration Point
In `process()` method, after KB build and before intent matching:
```typescript
// After KB build, before intent matching
const layerResult = await this.processLayers(handoff, design, kb);
// Use layerResult.wireframe for downstream processing
// Pass layerResult.componentInstances to intent matching for skill composition
```

### Skill Layer Operations in runIntent
```typescript
// Execute skill layer operations if profile has layer-aware skills
let currentLayerTree = layerTree;
let currentComponentInstances = componentInstances;
if (profile && layerTree && componentInstances) {
  const skillContext = createSkillLayerContext(layerTree, componentInstances);
  const allLayerOps: LayerOperation[] = [];
  for (const skill of profile.skills.value ?? []) {
    if (skill.layerOperations && skill.layerOperations.length > 0) {
      allLayerOps.push(...skill.layerOperations);
    }
  }
  if (allLayerOps.length > 0) {
    currentLayerTree = executeSkillLayerOperations(skillContext, allLayerOps);
    // Re-resolve component instances after layer operations
    currentComponentInstances = resolveComponentRefs(currentLayerTree, kb);
  }
}
```

## Skill Integration (packages/profile/src/skill-layer-context.ts)

### Extended SkillRef
```typescript
interface SkillRef {
  // ...existing
  path: string;
  name: string;
  version: string;
  // NEW: Layer awareness
  layerSelectors?: string[];           // CSS-like selectors for target layers
  layerOperations?: LayerOperation[];  // Operations this skill applies
  requiresComponents?: string[];       // Component refs this skill needs
}
```

### Skill Layer API
```typescript
// Skills receive layer context
interface SkillLayerContext {
  layerTree: LayerTree;
  componentInstances: ComponentInstance[];
  selectLayers(selector: string): LayerNode[];
  applyOperation(op: LayerOperation): LayerTree;
  getComponentInstance(instanceId: string): ComponentInstance | undefined;
  getGroupMembers(groupId: string): LayerNode[];
  getNodeGroup(nodeId: string): LayerGroup | undefined;
  isLocked(nodeId: string): boolean;
  isVisible(nodeId: string): boolean;
  getNodePath(nodeId: string): LayerNode[];
}
```

### CSS-like Selectors Supported
- `#id` - Select by node ID
- `[attr=value]` - Select by attribute (e.g., `[componentRef="shadcn/button"]`)
- `.group:name` - Select all members of a group
- `.kind:name` - Select by node kind (page, section, region, element, component)
- `.locked` - Select locked nodes
- `.visible` - Select visible nodes
- `.component` - Select nodes with componentRef
- `tag` - Select by kind or label

### Skill Execution
Skills declare `layerSelectors`, `layerOperations`, and `requiresComponents` in their frontmatter. The gateway automatically:
1. Creates a `SkillLayerContext` from the layer tree and component instances
2. Executes all `layerOperations` from all skills before intent matching
3. Re-resolves component instances after layer operations

## Component Composition (packages/kb/src/entry.ts)

### Enhanced EntryPart for Layer Mapping
```typescript
// EntryPart already has slots, props - extend with layer mapping
interface EntryPart {
  name: string;
  props: PropDefinition[];
  slots: string[];
  description?: string;
  // NEW: Layer mapping for Figma-like component composition
  layerMapping?: {
    targetKind: "section" | "region" | "element"; // What layer kind this part maps to
    slotName?: string;                            // Which slot in the parent component
    constraints?: LayerConstraints;               // Default constraints
  };
}
```

## CLI Integration (packages/transports/src/cli.ts)

### New Commands
```bash
# Layer operations
uigateway layers list <handoff.json> [--project <dir>]           # List all layers in hierarchy
uigateway layers apply <handoff.json> <operations.json> [--project <dir>]  # Apply layer operations
uigateway layers select <handoff.json> <selector> [--project <dir>]  # Select layers by CSS-like selector
```

Note: CLI commands take handoff JSON files directly (not handoff IDs), making them suitable for file-based workflows.

### Example Usage
```bash
# List layers from a handoff
uigateway layers list handoff.json --project ./my-project

# Apply layer operations from a JSON file
uigateway layers apply handoff.json operations.json --project ./my-project

# Select layers using CSS-like selector
uigateway layers select handoff.json ".component"
uigateway layers select handoff.json "#node-123"
uigateway layers select handoff.json "[componentRef=\"shadcn/button\"]"
uigateway layers select handoff.json ".group:header-group"
```

### Operations File Format (operations.json)
```json
[
  { "type": "group", "nodeIds": ["node-1", "node-2"], "groupId": "header-group", "parentId": "root" },
  { "type": "lock", "nodeIds": ["node-1"], "locked": true },
  { "type": "setComponentRef", "nodeId": "node-1", "componentRef": "shadcn/button", "instanceId": "btn-instance-1" }
]
```

## Testing

### Property-Based Tests (packages/verifier/src/verifier.pbt.test.ts)
Added 10 new property-based tests covering:
- `buildLayerTree` preserves all nodes and hierarchy
- `applyLayerOperations` - group/ungroup idempotency
- `applyLayerOperations` - lock/unlock toggles correctly
- `applyLayerOperations` - visibility toggles correctly
- `selectLayers` - ID selector returns correct node
- `selectLayers` - kind selector returns matching nodes
- `selectLayers` - component selector returns nodes with componentRef
- `SkillLayerContext` - isLocked returns true for locked nodes
- `SkillLayerContext` - isVisible returns false for hidden nodes
- `SkillLayerContext` - getNodePath returns correct ancestry

All 117 tests pass (107 original + 10 new).

## Example Handoff with Layers

```json
{
  "schema_version": "1.0",
  "handoff_id": "h-123",
  "wireframe": {
    "root": {
      "id": "page-1",
      "kind": "page",
      "label": "Dashboard",
      "children": [
        {
          "id": "header-group",
          "kind": "section",
          "label": "Header",
          "groupId": "header-group",
          "locked": true,
          "children": [
            { "id": "logo", "kind": "element", "label": "Logo", "componentRef": "shadcn/avatar" },
            { "id": "nav", "kind": "component", "label": "Navigation", "componentRef": "shadcn/navigation-menu" }
          ]
        },
        {
          "id": "content",
          "kind": "region",
          "label": "Main Content",
          "children": [
            { "id": "card-1", "kind": "component", "label": "Stats Card", "componentRef": "shadcn/card", "componentInstanceId": "card-1" },
            { "id": "card-2", "kind": "component", "label": "Stats Card", "componentRef": "shadcn/card", "componentInstanceId": "card-2" }
          ]
        }
      ]
    }
  },
  "metadata": {
    "layers": [
      { "type": "lock", "nodeIds": ["header-group"], "locked": true },
      { "type": "group", "nodeIds": ["card-1", "card-2"], "groupId": "stats-cards", "parentId": "content" }
    ]
  }
}
```

## Benefits

1. **Visual Consistency**: Layer hierarchy mirrors Figma, making design-to-code handoff precise
2. **Component Composition**: Skills can compose complex components from layer trees (Card → CardHeader + CardContent + CardFooter)
3. **Locked Regions**: Design system teams can lock brand/header sections from modification
4. **Skill Targeting**: Skills operate on specific layer selections (e.g., "apply dark mode to all unlocked regions")
5. **Reusability**: Component instances with instanceIds enable proper multi-instance handling
6. **Constraints**: Layout constraints flow through to scaffold generation for responsive code

## Risk Mitigation

- **Backward Compatibility**: All new fields optional; existing handoffs work unchanged
- **Performance**: Layer tree built once, reused; max 200 nodes per wireframe
- **Complexity**: Layer operations are pure functions, easily testable
- **Scope Creep**: Start with core operations (group, lock, componentRef); add constraints later

## Files Modified

| File | Description |
|------|-------------|
| `packages/protocol/src/schemas.ts` | Extended WireframeNode, LayerOperation, LayerTree, LayerNode, LayerGroup, ComponentInstance, SkillRef |
| `packages/gateway/src/layers.ts` | Layer processor: buildLayerTree, applyLayerOperations, resolveComponentRefs, enrichWireframeWithLayers, processLayers, selectLayers |
| `packages/gateway/src/gateway.ts` | Integrated processLayers, skill layer operations execution |
| `packages/profile/src/skills.ts` | Extended collectSkills to parse layerSelectors, layerOperations, requiresComponents |
| `packages/profile/src/skill-layer-context.ts` | New: SkillLayerContext API with CSS-like selectors |
| `packages/profile/src/index.ts` | Export skill-layer-context |
| `packages/kb/src/entry.ts` | Added EntryPart.layerMapping |
| `packages/transports/src/cli.ts` | Added layers list/apply/select commands |
| `packages/verifier/src/verifier.pbt.test.ts` | Added 10 property-based tests for layer operations |
| `docs/layers-plan.md` | Updated with implementation details |