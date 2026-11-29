import { DEFAULT_KB_VERSION } from "@uigw/adapters";
import { detectProject } from "@uigw/profile";
import {
  HandoffSchema,
  PagePlanSchema,
  PolicySchema,
  SCHEMA_VERSION,
  hashDesignMd,
  newId,
  type AcceptanceCriterion,
  type Clock,
  type Handoff,
  type Intent,
  type IntentType,
  type PagePlan,
  type PageRequiredState,
  type PageResponsiveBehavior,
  type Policy,
  type ProjectContext,
  type ScaffoldMode,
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
  labels?: Record<string, string>;
}

export interface PagePlanInput {
  primary_task?: string;
  regions?: Array<{
    id?: string;
    label?: string;
    intent_ids: string[];
    required?: boolean;
  }>;
  nav_targets?: PagePlan["nav_targets"];
  responsive?: PageResponsiveBehavior[];
  required_states?: PageRequiredState[];
  /** Branded components for required states, keyed by state name (KB ids). */
  state_components?: Record<string, string>;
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
  /** Component-by-component (default) or a composed page shell. */
  scaffold_mode?: ScaffoldMode;
  /** Explicit page contract; derived from intents when omitted. */
  page_plan?: PagePlanInput;
  /** Import prefix for generated page components, e.g. "@/components/intents". */
  page_import_prefix?: string;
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
  const page_plan = buildPagePlan(input.page_plan, intents);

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
    scaffold_mode: input.scaffold_mode ?? "component",
    page_plan,
    ...(input.page_import_prefix ? { page_import_prefix: input.page_import_prefix } : {}),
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
    ...(input.labels ? { labels: input.labels } : {}),
  };
}

const DEFAULT_PAGE_STATES: PageRequiredState[] = ["loading", "empty", "error"];

function buildPagePlan(input: PagePlanInput | undefined, intents: Intent[]): PagePlan {
  const regions = input?.regions
    ? input.regions.map((region, index) => ({
        id: region.id ?? `region-${index + 1}`,
        label: region.label ?? humanize(region.id ?? `region ${index + 1}`),
        intent_ids: region.intent_ids,
        order: index,
        required: region.required ?? true,
      }))
    : intents.map((intent, index) => ({
        id: regionIdFor(intent.id),
        label: `${intent.intent_type} region`,
        intent_ids: [intent.id],
        order: index,
        required: true,
      }));

  const planned = regions.flatMap((region) => region.intent_ids);
  const known = new Set(intents.map((intent) => intent.id));
  const missing = intents.filter((intent) => !planned.includes(intent.id)).map((intent) => intent.id);
  const unknown = planned.filter((id) => !known.has(id));
  const duplicated = planned.filter((id, index) => planned.indexOf(id) !== index);
  const problems = [
    ...(missing.length > 0 ? [`intents not assigned to a region: ${missing.join(", ")}`] : []),
    ...(unknown.length > 0 ? [`unknown intent ids: ${[...new Set(unknown)].join(", ")}`] : []),
    ...(duplicated.length > 0 ? [`intents assigned more than once: ${[...new Set(duplicated)].join(", ")}`] : []),
  ];
  if (problems.length > 0) {
    throw new Error(`invalid page_plan: ${problems.join("; ")}`);
  }

  const plan = {
    primary_task:
      input?.primary_task ??
      intents.find((intent) => intent.description)?.description ??
      `Compose ${intents.length} intent(s) into one page.`,
    regions,
    nav_targets:
      input?.nav_targets ??
      intents
        .filter((intent) => intent.intent_type === "navigation" && intent.target)
        .map((intent) => ({
          label: navLabel(intent),
          target: `#${regionIdFor(intent.id)}`,
          intent_id: intent.id,
        })),
    responsive:
      input?.responsive ??
      (regions.length > 1
        ? [
            {
              strategy: "stack" as const,
              breakpoint: "md" as const,
              detail: "Stack regions vertically below the md breakpoint and keep the primary task first.",
            },
          ]
        : []),
    required_states: input?.required_states ?? DEFAULT_PAGE_STATES,
    state_components: input?.state_components ?? {},
  };

  return PagePlanSchema.parse(plan);
}

function regionIdFor(intentId: string): string {
  return `region-${intentId.replace(/[^a-zA-Z0-9-_]/g, "-")}`;
}

function navLabel(intent: Intent): string {
  const element = intent.elements[0];
  return (element && intent.labels?.[element]) || (element ? humanize(element) : intent.id);
}

function humanize(value: string): string {
  return value
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^./, (char) => char.toUpperCase());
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
