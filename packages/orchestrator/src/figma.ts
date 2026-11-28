import type { IntentType } from "@uigw/protocol";
import type { IntentInput } from "./handoff-builder";

interface FigmaNode {
  id?: string;
  name?: string;
  type?: string;
  characters?: string;
  children?: FigmaNode[];
}

export interface FigmaImportResult {
  intents: IntentInput[];
  warnings: string[];
}

/**
 * Convert an exported Figma document/frame (REST JSON or plugin export) into
 * intents. This is a deterministic mapping from the layer tree, not a vision
 * guess; the agent still authors the Design MD and reviews the intent text.
 */
export function figmaToIntents(document: unknown): FigmaImportResult {
  const root = extractRoot(document);
  const warnings: string[] = [];
  const intents: IntentInput[] = [];
  if (!root) {
    return { intents, warnings: ["no Figma node with children found"] };
  }

  const walk = (node: FigmaNode, depth: number): void => {
    if (intents.length >= 50) return;
    if (depth > 0 && isLeafIntent(node)) {
      const intent = intentFor(node, intents.length + 1);
      if (intent) intents.push(intent);
      return;
    }
    for (const child of node.children ?? []) walk(child, depth + 1);
  };
  walk(root, 0);
  if (intents.length === 0) warnings.push("no text or component layers found under the root frame");
  return { intents, warnings };
}

function extractRoot(document: unknown): FigmaNode | undefined {
  if (!document || typeof document !== "object") return undefined;
  const record = document as Record<string, unknown>;
  if (record.document && typeof record.document === "object") {
    return extractRoot(record.document);
  }
  if (Array.isArray(record.children)) return record as FigmaNode;
  for (const value of Object.values(record)) {
    if (value && typeof value === "object") {
      const found = extractRoot(value);
      if (found) return found;
    }
  }
  return undefined;
}

function isLeafIntent(node: FigmaNode): boolean {
  const type = (node.type ?? "").toUpperCase();
  if (type === "TEXT") return true;
  if (["COMPONENT", "INSTANCE", "FRAME", "GROUP"].includes(type)) {
    return (node.children ?? []).length === 0 || type === "INSTANCE" || type === "COMPONENT";
  }
  return false;
}

function intentFor(node: FigmaNode, index: number): IntentInput | undefined {
  const name = (node.name ?? "").trim();
  const text = (node.characters ?? "").trim();
  const label = name || text;
  if (!label) return undefined;
  const type = classify(label);
  return {
    id: `figma-${slug(label) || `node-${index}`}`,
    intent_type: type,
    description: text ? `${label}: ${text}` : label,
    elements: [slug(label) || `element-${index}`],
    attributes: {
      interaction: type === "navigation" ? "navigation" : type === "form" ? "input" : type === "action" ? "click" : "none",
      content_size: (node.children?.length ?? 0) > 2 ? "medium" : "small",
    },
  };
}

function classify(label: string): IntentType {
  const lower = label.toLowerCase();
  if (/nav|menu|header|breadcrumb|sidebar|tab/.test(lower)) return "navigation";
  if (/form|input|field|search|textarea|select|checkbox/.test(lower)) return "form";
  if (/table|list|grid|card|chart|stat|data/.test(lower)) return "data_display";
  if (/modal|dialog|drawer|dropdown|popover|tooltip/.test(lower)) return "overlay";
  if (/button|submit|save|cancel|action|cta/.test(lower)) return "action";
  if (/toast|alert|banner|error|empty|loading|feedback/.test(lower)) return "feedback";
  if (/hero|banner|image|media|video|avatar/.test(lower)) return "media";
  if (/section|container|layout|footer/.test(lower)) return "layout";
  return "content";
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}
