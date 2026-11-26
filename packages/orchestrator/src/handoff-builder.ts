import { DEFAULT_KB_VERSION } from "@uigw/adapters";
import { detectProject } from "@uigw/profile";
import {
  HandoffSchema,
  PolicySchema,
  SCHEMA_VERSION,
  hashDesignMd,
  newId,
  type AcceptanceCriterion,
  type Clock,
  type Handoff,
  type Intent,
  type IntentType,
  type Policy,
  type ProjectContext,
  type WireframeNode,
} from "@uigw/protocol";

export interface IntentInput {
  id: string;
  intent_type: IntentType;
  description?: string;
  elements?: string[];
  attributes?: Partial<Intent["attributes"]>;
  preferred_components?: string[];
  wireframe_node_id?: string;
  target?: string;
}

export interface ProjectInput {
  dir: string;
  policy?: Partial<Policy>;
  mode?: "greenfield" | "existing";
}

export interface HandoffInput {
  design_md: string;
  intents: IntentInput[];
  /** Either a directory to detect, or a pre-built project context. */
  project?: ProjectInput | ProjectContext;
  wireframe?: Handoff["wireframe"];
  handoff_id?: string;
  correlation_id?: string;
  parent_handoff_id?: string;
  deadline?: string;
  kb_version?: string;
  acceptance_criteria?: AcceptanceCriterion[];
  strict?: boolean;
  metadata?: Record<string, unknown>;
  clock?: Clock;
}

export const DEFAULT_ACCEPTANCE: AcceptanceCriterion[] = [
  { type: "all_intents_mapped" },
  { type: "scaffolds_compile" },
];

/**
 * Builds the handoff the way the orchestrator sends it: hashes pinned, profile
 * embedded, wireframe consistent with the intents.
 */
export function buildHandoff(input: HandoffInput): Handoff {
  const intents = input.intents.map((intent) =>
    normalizeIntent(intent, buildNodeId(intent.id)),
  );
  const wireframe = input.wireframe ?? buildWireframe(intents);

  const project_context = input.project ? resolveProject(input.project, input.clock) : undefined;

  const handoff = {
    schema_version: SCHEMA_VERSION,
    handoff_id: input.handoff_id ?? newId("handoff"),
    correlation_id: input.correlation_id ?? newId("corr"),
    ...(input.parent_handoff_id ? { parent_handoff_id: input.parent_handoff_id } : {}),
    ...(input.deadline ? { deadline: input.deadline } : {}),
    design_md: input.design_md,
    design_md_hash: hashDesignMd(input.design_md),
    kb_version: input.kb_version ?? DEFAULT_KB_VERSION,
    ...(project_context ? { project_context } : {}),
    wireframe,
    intents,
    acceptance_criteria: input.acceptance_criteria ?? DEFAULT_ACCEPTANCE,
    strict: input.strict ?? false,
    ...(input.metadata ? { metadata: input.metadata } : {}),
  };

  return HandoffSchema.parse(handoff);
}

function normalizeIntent(input: IntentInput, nodeId: string): Intent {
  return {
    id: input.id,
    intent_type: input.intent_type,
    ...(input.description ? { description: input.description } : {}),
    wireframe_node_id: input.wireframe_node_id ?? nodeId,
    elements: input.elements ?? [],
    attributes: {
      blocking: input.attributes?.blocking ?? false,
      content_size: input.attributes?.content_size ?? "small",
      interaction: input.attributes?.interaction ?? "none",
      required: input.attributes?.required ?? true,
    },
    ...(input.preferred_components ? { preferred_components: input.preferred_components } : {}),
    ...(input.target ? { target: input.target } : {}),
  };
}

function buildWireframe(intents: Intent[]): Handoff["wireframe"] {
  const root: WireframeNode = {
    id: "page-root",
    kind: "page",
    label: "Handoff wireframe",
    children: intents.map((intent) => ({
      id: intent.wireframe_node_id,
      kind: "region",
      label: `${intent.intent_type} region`,
      role: intent.intent_type,
      children: (intent.elements ?? []).map((element, index) => ({
        id: `${intent.wireframe_node_id}-el-${index + 1}`,
        kind: "element",
        label: element,
      })),
    })),
  };
  return { root, notes: [] };
}

function buildNodeId(intentId: string): string {
  return `node-${intentId.replace(/[^a-zA-Z0-9-_]/g, "-")}`;
}

function resolveProject(project: ProjectInput | ProjectContext, clock?: Clock): ProjectContext {
  if ("profile" in project) return project;
  const profile = detectProject(project.dir, {
    ...(project.mode ? { mode: project.mode } : {}),
    ...(clock ? { clock } : {}),
  });
  return {
    ...(project.mode ? { mode: project.mode } : {}),
    profile,
    policy: PolicySchema.parse(project.policy ?? {}),
  };
}
