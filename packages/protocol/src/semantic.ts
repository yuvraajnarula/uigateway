import type { Handoff, Intent } from "./schemas";
import { findWireframeNode, walkWireframe } from "./wireframe";

export type SemanticIssueCode =
  | "DUPLICATE_INTENT_ID"
  | "DUPLICATE_NODE_ID"
  | "DUPLICATE_ELEMENT"
  | "UNKNOWN_NODE"
  | "IMPOSSIBLE_NESTING"
  | "CROSS_FIELD_CONTRADICTION"
  | "MISSING_INFORMATION"
  | "SHARED_NODE";

export interface SemanticIssue {
  code: SemanticIssueCode;
  severity: "error" | "warning";
  disposition: "reject_handoff" | "quarantine_intent" | "needs_input";
  message: string;
  intent_id?: string;
  node_id?: string;
}

/**
 * Semantic validation beyond the Zod schema. Shared with the producer so both
 * sides agree on what "structurally valid but meaningless" means.
 */
export function validateSemantics(handoff: Handoff): SemanticIssue[] {
  const issues: SemanticIssue[] = [];
  const seenNodes = new Set<string>();
  let nodeCount = 0;
  const root = handoff.wireframe.root;

  walkWireframe(root, (node, parent) => {
    nodeCount += 1;
    if (seenNodes.has(node.id)) {
      issues.push({
        code: "DUPLICATE_NODE_ID",
        severity: "error",
        disposition: "reject_handoff",
        message: `wireframe node id "${node.id}" appears more than once`,
        node_id: node.id,
      });
    }
    seenNodes.add(node.id);

    if (node.kind === "page" && parent) {
      issues.push({
        code: "IMPOSSIBLE_NESTING",
        severity: "error",
        disposition: "reject_handoff",
        message: `page node "${node.id}" is nested inside "${parent.id}"`,
        node_id: node.id,
      });
    }
    if (node.kind === "element" && (node.children?.length ?? 0) > 0) {
      issues.push({
        code: "IMPOSSIBLE_NESTING",
        severity: "error",
        disposition: "reject_handoff",
        message: `element node "${node.id}" cannot have children`,
        node_id: node.id,
      });
    }
  });

  if (nodeCount > 500) {
    issues.push({
      code: "IMPOSSIBLE_NESTING",
      severity: "error",
      disposition: "reject_handoff",
      message: `wireframe has ${nodeCount} nodes, which exceeds the supported tree size`,
    });
  }

  const seenIntents = new Set<string>();
  const nodeUse = new Map<string, string[]>();

  for (const intent of handoff.intents) {
    if (seenIntents.has(intent.id)) {
      issues.push({
        code: "DUPLICATE_INTENT_ID",
        severity: "error",
        disposition: "reject_handoff",
        message: `intent id "${intent.id}" appears more than once`,
        intent_id: intent.id,
      });
      continue;
    }
    seenIntents.add(intent.id);
    nodeUse.set(intent.wireframe_node_id, [...(nodeUse.get(intent.wireframe_node_id) ?? []), intent.id]);

    if (!findWireframeNode(root, intent.wireframe_node_id)) {
      issues.push({
        code: "UNKNOWN_NODE",
        severity: "error",
        disposition: "quarantine_intent",
        message: `intent "${intent.id}" references wireframe node "${intent.wireframe_node_id}", which is not in the tree`,
        intent_id: intent.id,
      });
    }

    issues.push(...validateIntent(intent));
  }

  for (const [nodeId, intentIds] of nodeUse) {
    if (intentIds.length > 1) {
      issues.push({
        code: "SHARED_NODE",
        severity: "warning",
        disposition: "quarantine_intent",
        message: `wireframe node "${nodeId}" is claimed by intents ${intentIds.join(", ")}; each intent is mapped independently`,
        node_id: nodeId,
      });
    }
  }

  return issues;
}

function validateIntent(intent: Intent): SemanticIssue[] {
  const issues: SemanticIssue[] = [];
  const elements = intent.elements ?? [];

  for (const element of elements) {
    if (!/^[A-Za-z0-9][A-Za-z0-9 _-]*$/.test(element)) {
      issues.push({
        code: "CROSS_FIELD_CONTRADICTION",
        severity: "error",
        disposition: "quarantine_intent",
        message: `intent "${intent.id}" has an element name with unsupported characters: "${element}"`,
        intent_id: intent.id,
      });
    }
  }

  if (new Set(elements).size !== elements.length) {
    issues.push({
      code: "DUPLICATE_ELEMENT",
      severity: "error",
      disposition: "quarantine_intent",
      message: `intent "${intent.id}" lists the same element more than once`,
      intent_id: intent.id,
    });
  }

  const hasDescription = Boolean(intent.description && intent.description.trim().length > 0);
  if (elements.length === 0 && !hasDescription) {
    issues.push({
      code: "MISSING_INFORMATION",
      severity: "error",
      disposition: "needs_input",
      message: `intent "${intent.id}" has neither a description nor elements; nothing can be mapped`,
      intent_id: intent.id,
    });
  }

  const interaction = intent.attributes.interaction;
  if ((intent.intent_type === "form" || intent.intent_type === "action") && interaction === "none") {
    issues.push({
      code: "CROSS_FIELD_CONTRADICTION",
      severity: "error",
      disposition: "quarantine_intent",
      message: `intent "${intent.id}" is a ${intent.intent_type} but declares interaction "none"`,
      intent_id: intent.id,
    });
  }

  // Navigation/link contract: navigation intents require a target
  if (intent.intent_type === "navigation" && !intent.target) {
    issues.push({
      code: "MISSING_INFORMATION",
      severity: "error",
      disposition: "needs_input",
      message: `intent "${intent.id}" is a navigation intent but has no target (href/route); add a "target" field`,
      intent_id: intent.id,
    });
  }

  if (intent.attributes.content_size === "none" && elements.length > 0) {
    issues.push({
      code: "CROSS_FIELD_CONTRADICTION",
      severity: "error",
      disposition: "quarantine_intent",
      message: `intent "${intent.id}" declares content_size "none" but lists ${elements.length} element(s)`,
      intent_id: intent.id,
    });
  }

  return issues;
}

export function blockingIssues(issues: SemanticIssue[]): SemanticIssue[] {
  return issues.filter(
    (issue) => issue.severity === "error" && (issue.disposition === "reject_handoff" || issue.disposition === "quarantine_intent"),
  );
}

export function issuesForIntent(issues: SemanticIssue[], intentId: string): SemanticIssue[] {
  return issues.filter((issue) => issue.intent_id === intentId);
}

export function missingInformationFor(issues: SemanticIssue[], intentId: string): string[] {
  return issues
    .filter((issue) => issue.intent_id === intentId && issue.disposition === "needs_input")
    .map((issue) => issue.message);
}
