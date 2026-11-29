import { z } from "zod";

export const SCHEMA_VERSION = "1.0.0";
export const SUPPORTED_SCHEMA_VERSIONS: readonly string[] = [SCHEMA_VERSION];

export const HandoffIdSchema = z.string().min(1).max(128);
export const HashSchema = z.string().regex(/^[a-f0-9]{64}$/, "expected a lowercase sha256 hex digest");
export const IsoTimestampSchema = z.string().datetime();

export const FrameworkSchema = z.enum([
  "react",
  "next",
  "vite-react",
  "vue",
  "vite-vue",
  "nuxt",
  "svelte",
  "sveltekit",
  "vite-svelte",
  "angular",
  "vite-angular",
  "solid",
  "vite-solid",
  "solidstart",
  "html",
  "unknown",
]);
export const StylingSystemSchema = z.enum([
  "tailwind",
  "css-in-js",
  "css-modules",
  "scoped-css",
  "global-css",
  "utility-classes",
  "design-token",
  "plain-css",
  "sass",
  "unknown",
]);
export const IntentTypeSchema = z.enum([
  "navigation",
  "hero",
  "form",
  "data_display",
  "feedback",
  "overlay",
  "media",
  "layout",
  "action",
  "content",
  "other",
]);
export const OutcomeSchema = z.enum([
  "COMPLETED",
  "PARTIAL",
  "NEEDS_INPUT",
  "AMBIGUOUS",
  "FAILED",
  "EXPIRED",
]);
export type Outcome = z.infer<typeof OutcomeSchema>;
export const SourceSchema = z.enum(["local", "installed", "new"]);
export type Source = z.infer<typeof SourceSchema>;
export const SourceTierSchema = z.enum(["A", "B", "C", "D"]);
export type SourceTier = z.infer<typeof SourceTierSchema>;
export const VerificationLevelSchema = z.enum(["derived", "partial", "advisory"]);
export type VerificationLevel = z.infer<typeof VerificationLevelSchema>;
export type Framework = z.infer<typeof FrameworkSchema>;
export type StylingSystem = z.infer<typeof StylingSystemSchema>;
export type IntentType = z.infer<typeof IntentTypeSchema>;

export const ErrorCodeSchema = z.enum([
  "INVALID_HANDOFF",
  "INTEGRITY_MISMATCH",
  "CONFLICT",
  "UNSATISFIABLE_CONSTRAINTS",
  "NO_MATCH",
  "KB_STALE",
  "LEASE_EXPIRED",
  "LEASE_CONFLICT",
  "UNSUPPORTED",
  "INTERNAL",
  "RESULT_REJECTED",
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ErrorPayloadSchema = z.object({
  code: ErrorCodeSchema,
  message: z.string(),
  retryable: z.boolean(),
  intent_id: z.string().optional(),
  details: z.record(z.string(), z.unknown()).optional(),
});
export type ErrorPayload = z.infer<typeof ErrorPayloadSchema>;

// ---------------------------------------------------------------------------
// Wireframe
// ---------------------------------------------------------------------------

export const WireframeKindSchema = z.enum(["page", "section", "region", "element", "component"]);
export type WireframeKind = z.infer<typeof WireframeKindSchema>;

export const LayerConstraintsSchema = z.object({
  horizontal: z.enum(["left", "center", "right", "scale", "left-right"]).optional(),
  vertical: z.enum(["top", "center", "bottom", "scale", "top-bottom"]).optional(),
  minWidth: z.number().positive().optional(),
  minHeight: z.number().positive().optional(),
  maxWidth: z.number().positive().optional(),
  maxHeight: z.number().positive().optional(),
});
export type LayerConstraints = z.infer<typeof LayerConstraintsSchema>;

export interface WireframeNode {
  id: string;
  kind: WireframeKind;
  label?: string;
  role?: string;
  text?: string;
  children?: WireframeNode[];
  // Layer properties (Figma-like)
  locked?: boolean;
  visible?: boolean;
  componentRef?: string;          // e.g., "shadcn/button"
  componentInstanceId?: string;   // unique instance ID for duplicate components
  groupId?: string;               // group membership for grouping/ungrouping
  zIndex?: number;                // explicit z-order within parent
  constraints?: LayerConstraints; // layout constraints
  pluginData?: Record<string, unknown>; // extensible metadata for skills
}

export const WireframeNodeSchema: z.ZodType<WireframeNode, z.ZodTypeDef, unknown> = z.lazy(() =>
  z.object({
    id: z.string().min(1).max(128),
    kind: WireframeKindSchema,
    label: z.string().max(200).optional(),
    role: z.string().max(100).optional(),
    text: z.string().max(2000).optional(),
    children: z.array(WireframeNodeSchema).max(200).optional(),
    // Layer properties
    locked: z.boolean().optional(),
    visible: z.boolean().optional(),
    componentRef: z.string().regex(/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/).optional(),
    componentInstanceId: z.string().min(1).max(128).optional(),
    groupId: z.string().min(1).max(128).optional(),
    zIndex: z.number().int().optional(),
    constraints: LayerConstraintsSchema.optional(),
    pluginData: z.record(z.string(), z.unknown()).optional(),
  }),
);

export const WireframeSchema = z.object({
  root: WireframeNodeSchema,
  /** Free text. Untrusted data; must never sit in an instruction position. */
  notes: z.array(z.string().max(2000)).max(50).optional(),
});
export type Wireframe = z.infer<typeof WireframeSchema>;

// ---------------------------------------------------------------------------
// Layer operations (Figma-like)
// ---------------------------------------------------------------------------

export const LayerOperationSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("group"), nodeIds: z.array(z.string()).min(2), groupId: z.string().min(1), parentId: z.string().optional() }),
  z.object({ type: z.literal("ungroup"), groupId: z.string().min(1) }),
  z.object({ type: z.literal("lock"), nodeIds: z.array(z.string()).min(1), locked: z.boolean() }),
  z.object({ type: z.literal("visibility"), nodeIds: z.array(z.string()).min(1), visible: z.boolean() }),
  z.object({ type: z.literal("reorder"), nodeId: z.string().min(1), newIndex: z.number().int().min(0), newParentId: z.string().optional() }),
  z.object({ type: z.literal("setComponentRef"), nodeId: z.string().min(1), componentRef: z.string().regex(/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/), instanceId: z.string().min(1).max(128) }),
  z.object({ type: z.literal("setConstraints"), nodeId: z.string().min(1), constraints: LayerConstraintsSchema }),
]);
export type LayerOperation = z.infer<typeof LayerOperationSchema>;

export const LayerNodeSchema = z.object({
  id: z.string().min(1).max(128),
  parentId: z.string().nullable(),
  depth: z.number().int().min(0),
  order: z.number().int().min(0),
  locked: z.boolean(),
  visible: z.boolean(),
  componentRef: z.string().regex(/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/).optional(),
  componentInstanceId: z.string().min(1).max(128).optional(),
  groupId: z.string().min(1).max(128).optional(),
  constraints: LayerConstraintsSchema.optional(),
  kind: WireframeKindSchema,
  label: z.string().max(200).optional(),
});
export type LayerNode = z.infer<typeof LayerNodeSchema>;

export const LayerGroupSchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().max(200),
  memberIds: z.array(z.string()).max(500),
  locked: z.boolean(),
  expanded: z.boolean(),
});
export type LayerGroup = z.infer<typeof LayerGroupSchema>;

export const LayerTreeSchema = z.object({
  nodes: z.array(LayerNodeSchema).max(500),
  groups: z.record(z.string(), LayerGroupSchema),
  rootId: z.string().min(1).max(128),
});
export type LayerTree = z.infer<typeof LayerTreeSchema>;

export const ComponentInstanceSchema = z.object({
  instanceId: z.string().min(1).max(128),
  nodeId: z.string().min(1).max(128),
  componentRef: z.string().regex(/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/),
  kbEntry: z.unknown().optional(),
  props: z.record(z.string(), z.unknown()),
});
export type ComponentInstance = z.infer<typeof ComponentInstanceSchema>;

export interface LayerProcessingResult {
  wireframe: Wireframe;           // Enhanced wireframe with layer metadata
  layerTree: LayerTree;           // Flattened layer list with hierarchy info
  operations: LayerOperation[];   // Operations applied
  componentInstances: ComponentInstance[]; // Resolved component references
}

// ---------------------------------------------------------------------------
// Intents
// ---------------------------------------------------------------------------

export const IntentAttributesSchema = z
  .object({
    blocking: z.boolean().default(false),
    content_size: z.enum(["none", "small", "medium", "large"]).default("small"),
    interaction: z.enum(["none", "click", "input", "navigation", "complex"]).default("none"),
    required: z.boolean().default(true),
  })
  .default({});

export const IntentSchema = z.object({
  id: z.string().min(1).max(128),
  intent_type: IntentTypeSchema,
  description: z.string().max(4000).optional(),
  wireframe_node_id: z.string().min(1),
  elements: z.array(z.string().min(1).max(100)).max(50).default([]),
  attributes: IntentAttributesSchema,
  preferred_components: z.array(z.string().min(1)).max(20).optional(),
  // Navigation/link contract: navigation intents require a target (href/route)
  target: z.string().min(1).max(2000).optional(),
  // Element labels: separate display content from element identifiers
  labels: z.record(z.string().min(1).max(100), z.string().max(200)).optional(),
});

// ---------------------------------------------------------------------------
// Project profile
// ---------------------------------------------------------------------------

export const ProvenanceSchema = z.object({
  source: z.enum([
    "package_json",
    "lockfile",
    "components_json",
    "tailwind_config",
    "tsconfig",
    "local_components",
    "skill_file",
    "flag",
    "default",
    "none",
  ]),
  evidence: z.string().max(500).optional(),
});

export const DetectedLibrarySchema = z.object({
  id: z.string().min(1),
  version: z.string().optional(),
  styling: StylingSystemSchema.optional(),
});
export type DetectedLibrary = z.infer<typeof DetectedLibrarySchema>;

export const LocalComponentRefSchema = z.object({
  name: z.string().min(1),
  file: z.string().min(1),
  import_path: z.string().min(1),
  props: z.array(z.object({ name: z.string().min(1), optional: z.boolean().default(false) })).default([]),
  exported: z.boolean().default(true),
  wraps: z.array(z.string()).optional(),
});
export type LocalComponentRef = z.infer<typeof LocalComponentRefSchema>;

export const SkillRefSchema = z.object({
  id: z.string().min(1),
  path: z.string().min(1),
  title: z.string().optional(),
  description: z.string().optional(),
  rules: z.array(z.string().max(500)).max(50).default([]),
  // Layer awareness (for Figma-like layer operations)
  layerSelectors: z.array(z.string()).optional(),      // CSS-like selectors for target layers
  layerOperations: z.array(LayerOperationSchema).optional(), // Operations this skill applies
  requiresComponents: z.array(z.string()).optional(),  // Component refs this skill needs
});
export type SkillRef = z.infer<typeof SkillRefSchema>;

export const ProfileConflictSchema = z.object({
  kind: z.enum([
    "library_vs_design",
    "styling_systems",
    "skill_vs_design",
    "skill_vs_skill",
    "policy_vs_design",
    "multiple_libraries",
  ]),
  detail: z.string(),
  sources: z.array(z.string()),
});
export type ProfileConflict = z.infer<typeof ProfileConflictSchema>;

export const field = <T extends z.ZodTypeAny>(value: T) =>
  z.object({
    value,
    confidence: z.number().min(0).max(1),
    provenance: ProvenanceSchema,
  });

export const ProjectProfileSchema = z.object({
  mode: z.enum(["greenfield", "existing"]),
  mode_confidence: z.number().min(0).max(1),
  framework: field(FrameworkSchema),
  styling: field(z.array(StylingSystemSchema)),
  libraries: field(z.array(DetectedLibrarySchema)),
  local_components: field(z.array(LocalComponentRefSchema)),
  skills: field(z.array(SkillRefSchema)),
  conflicts: z.array(ProfileConflictSchema),
  scanned_at: IsoTimestampSchema,
  hash: HashSchema,
});
export type ProjectProfile = z.infer<typeof ProjectProfileSchema>;

export const PolicySchema = z
  .object({
    reuse_order: z.array(SourceSchema).min(1).default(["local", "installed", "new"]),
    new_dependencies: z.enum(["forbid", "ask", "allow"]).default("ask"),
    on_conflict: z.enum(["project", "design_md", "ask"]).default("ask"),
  })
  .default({});
export type Policy = z.infer<typeof PolicySchema>;

export const ProjectContextSchema = z.object({
  /** Optional explicit override of the detected mode. */
  mode: z.enum(["greenfield", "existing"]).optional(),
  profile: ProjectProfileSchema,
  policy: PolicySchema,
});
export type ProjectContext = z.infer<typeof ProjectContextSchema>;

// ---------------------------------------------------------------------------
// Acceptance criteria
// ---------------------------------------------------------------------------

export const AcceptanceCriterionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("all_intents_mapped") }),
  z.object({ type: z.literal("scaffolds_compile") }),
  z.object({ type: z.literal("max_new_dependencies"), value: z.number().int().min(0) }),
  z.object({ type: z.literal("no_forbidden_patterns"), patterns: z.array(z.string().min(1)).min(1) }),
]);
export type AcceptanceCriterion = z.infer<typeof AcceptanceCriterionSchema>;

// ---------------------------------------------------------------------------
// Page plan / composition
// ---------------------------------------------------------------------------

export const PageRequiredStateSchema = z.enum([
  "loading",
  "empty",
  "error",
  "success",
  "disabled",
]);
export type PageRequiredState = z.infer<typeof PageRequiredStateSchema>;

export const PagePlanRegionSchema = z.object({
  id: z.string().min(1).max(128),
  label: z.string().min(1).max(200),
  intent_ids: z.array(z.string().min(1).max(128)).min(1).max(50),
  order: z.number().int().min(0),
  required: z.boolean().default(true),
});
export type PagePlanRegion = z.infer<typeof PagePlanRegionSchema>;

export const PagePlanNavTargetSchema = z.object({
  label: z.string().min(1).max(200),
  target: z.string().min(1).max(2000),
  intent_id: z.string().min(1).max(128).optional(),
});
export type PagePlanNavTarget = z.infer<typeof PagePlanNavTargetSchema>;

export const PageResponsiveStrategySchema = z.enum([
  "stack",
  "cards",
  "scroll",
  "collapse",
  "hide",
  "reflow",
]);
export type PageResponsiveStrategy = z.infer<typeof PageResponsiveStrategySchema>;

export const PageResponsiveBehaviorSchema = z.object({
  region_id: z.string().min(1).max(128).optional(),
  breakpoint: z.enum(["sm", "md", "lg", "xl"]).optional(),
  strategy: PageResponsiveStrategySchema,
  detail: z.string().min(1).max(500),
});
export type PageResponsiveBehavior = z.infer<typeof PageResponsiveBehaviorSchema>;

export const PagePlanSchema = z.object({
  primary_task: z.string().min(1).max(500),
  regions: z.array(PagePlanRegionSchema).min(1).max(50),
  nav_targets: z.array(PagePlanNavTargetSchema).max(50).default([]),
  responsive: z.array(PageResponsiveBehaviorSchema).max(50).default([]),
  required_states: z.array(PageRequiredStateSchema).max(10).default([]),
  /**
   * Optional branded components for required states, keyed by state name. Each
   * value is a KB-declared component id (for example `mui/skeleton`); the
   * composer renders it for that state instead of the plain semantic fallback.
   * Ids that are not in the KB are ignored (never invented).
   */
  state_components: z.record(z.string()).default({}),
});
export type PagePlan = z.infer<typeof PagePlanSchema>;

export const ScaffoldModeSchema = z.enum(["component", "page"]);
export type ScaffoldMode = z.infer<typeof ScaffoldModeSchema>;

// ---------------------------------------------------------------------------
// Warnings
// ---------------------------------------------------------------------------

export const WarningCodeSchema = z.enum(["PREFERRED_COMPONENT_NOT_RETRIEVED"]);
export type WarningCode = z.infer<typeof WarningCodeSchema>;

export const WarningPayloadSchema = z.object({
  code: WarningCodeSchema,
  message: z.string().min(1),
  reason: z.string().min(1),
  suggested_fix: z.string().min(1),
  intent_id: z.string().min(1).max(128).optional(),
  details: z.record(z.string(), z.unknown()).optional(),
});
export type WarningPayload = z.infer<typeof WarningPayloadSchema>;

// ---------------------------------------------------------------------------
// Handoff
// ---------------------------------------------------------------------------

export const HandoffSchema = z.object({
  schema_version: z.string().min(1),
  handoff_id: HandoffIdSchema,
  correlation_id: z.string().min(1).max(128),
  parent_handoff_id: HandoffIdSchema.optional(),
  deadline: IsoTimestampSchema.optional(),
  design_md: z.string().min(1),
  design_md_hash: HashSchema,
  kb_version: z.string().min(1),
  project_context: ProjectContextSchema.optional(),
  wireframe: WireframeSchema,
  intents: z.array(IntentSchema).min(1).max(50),
  acceptance_criteria: z.array(AcceptanceCriterionSchema).min(1),
  strict: z.boolean().default(false),
  scaffold_mode: ScaffoldModeSchema.optional(),
  page_plan: PagePlanSchema.optional(),
  page_import_prefix: z.string().trim().min(1).max(256).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});
export type Handoff = z.infer<typeof HandoffSchema>;
export type Intent = z.infer<typeof IntentSchema>;

// ---------------------------------------------------------------------------
// Result
// ---------------------------------------------------------------------------

export const ImportSpecSchema = z.object({
  module: z.string().min(1),
  names: z.array(z.string().min(1)).min(1),
});
export type ImportSpec = z.infer<typeof ImportSpecSchema>;
export const PropValueSchema = z.union([z.string(), z.number(), z.boolean()]);

export const MappingSchema = z.object({
  component_id: z.string().min(1),
  library: z.string().min(1),
  /** Library version line the selected entry was verified against. */
  library_version: z.string().min(1).optional(),
  source: SourceSchema,
  imports: z.array(ImportSpecSchema).min(1),
  props: z.array(
    z.object({
      name: z.string().min(1),
      value: PropValueSchema,
      origin: z.enum(["kb-default", "design-md", "intent", "policy"]),
    }),
  ),
  variants: z.record(z.string(), z.string()),
  verification_level: VerificationLevelSchema,
  source_tier: SourceTierSchema,
  rationale: z.object({ authoritative: z.boolean(), text: z.string() }),
});

export const AlternativeSchema = z.object({
  component_id: z.string().min(1),
  library: z.string().min(1),
  score: z.number(),
  reason: z.string(),
});

export const ConfidenceSignalsSchema = z.object({
  retrieval_score: z.number().min(0).max(1),
  margin: z.number().min(0).max(1),
  first_pass_verified: z.boolean(),
  sample_agreement: z.number().min(0).max(1).nullable(),
});
export type ConfidenceSignals = z.infer<typeof ConfidenceSignalsSchema>;

export const VerificationCheckSchema = z.object({
  name: z.string(),
  passed: z.boolean(),
  detail: z.string().optional(),
});
export type VerificationCheck = z.infer<typeof VerificationCheckSchema>;

export const VerificationReportSchema = z.object({
  level: VerificationLevelSchema,
  checks: z.array(VerificationCheckSchema),
  compiled: z.boolean().nullable(),
});

export const CoverageSchema = z.object({
  intent_elements: z.array(z.string()),
  scaffold_elements: z.array(z.string()),
  missing_in_scaffold: z.array(z.string()),
  extra_in_scaffold: z.array(z.string()),
});

export const InterpretationSchema = z.object({
  intent_id: z.string(),
  summary: z.string(),
  assumed: z.array(z.string()),
  missing_information: z.array(z.string()),
  elements: z.array(z.string()),
});

export const IntentResultSchema = z.object({
  intent_id: z.string(),
  status: z.enum(["mapped", "unmapped", "error"]),
  interpretation: InterpretationSchema,
  mappings: z.array(MappingSchema),
  alternatives: z.array(AlternativeSchema),
  scaffold: z.string().nullable(),
  coverage: CoverageSchema.nullable(),
  confidence: z.number().min(0).max(1),
  confidence_signals: ConfidenceSignalsSchema,
  verification: VerificationReportSchema.nullable(),
  warnings: z.array(WarningPayloadSchema).optional(),
  error: ErrorPayloadSchema.optional(),
});

export const DependencyChangeSchema = z.object({
  package: z.string().min(1),
  action: z.enum(["add", "upgrade"]),
  reason: z.string(),
  requires_approval: z.boolean(),
});
export type DependencyChange = z.infer<typeof DependencyChangeSchema>;

export const AcceptanceReportSchema = z.object({
  checks: z.array(
    z.object({
      criterion: z.string(),
      passed: z.boolean(),
      detail: z.string(),
    }),
  ),
  passed: z.boolean(),
});
export type AcceptanceReport = z.infer<typeof AcceptanceReportSchema>;

export const TokenProjectionFileSchema = z.object({
  filename: z.string().min(1),
  language: z.string().min(1),
  code: z.string().min(1),
});
export type TokenProjectionFile = z.infer<typeof TokenProjectionFileSchema>;

export const TokenProjectionMergeSchema = z.object({
  filename: z.string().min(1),
  language: z.string().min(1),
  code: z.string().min(1),
  target: z.string().min(1),
});
export type TokenProjectionMerge = z.infer<typeof TokenProjectionMergeSchema>;

export const TokenProjectionSchema = z.object({
  library: z.string().min(1),
  strategy: z.enum([
    "css-variables",
    "theme-object",
    "project-tokens",
    "css-classes",
    "design-tokens",
  ]),
  tokens: z.record(z.string(), z.string()),
  files: z.array(TokenProjectionFileSchema).min(1),
  merge: TokenProjectionMergeSchema.optional(),
  notes: z.array(z.string()).max(20).default([]),
});
export type TokenProjection = z.infer<typeof TokenProjectionSchema>;

export const PageRegionCompositionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  intent_ids: z.array(z.string().min(1)),
  order: z.number().int().min(0),
  status: z.enum(["mapped", "partial", "unmapped", "error"]),
  component_ids: z.array(z.string().min(1)),
});
export type PageRegionComposition = z.infer<typeof PageRegionCompositionSchema>;

export const PageAssetSchema = z.object({
  filename: z.string().min(1),
  language: z.enum(["css", "ts", "tsx"]),
  code: z.string().min(1),
});
export type PageAsset = z.infer<typeof PageAssetSchema>;

export const PageProviderSchema = z.object({
  library: z.enum(["shadcn", "mui", "chakra", "mantine"]),
  module: z.string().min(1),
  component: z.string().min(1),
  theme_file: z.string().min(1).optional(),
});
export type PageProvider = z.infer<typeof PageProviderSchema>;

/**
 * The single cause of a non-success outcome, in a shape an agent can act on
 * without walking nested checks. `fix` holds concrete next steps.
 */
export const BlockingSchema = z.object({
  kind: z.enum(["error", "input", "acceptance", "page_check"]),
  code: z.string().min(1),
  message: z.string().min(1),
  retryable: z.boolean(),
  fix: z.array(z.string()).default([]),
  intent_id: z.string().optional(),
});
export type Blocking = z.infer<typeof BlockingSchema>;

export const PageCheckIssueSchema = z.object({
  code: z.string(),
  message: z.string(),
  file: z.string().optional(),
  line: z.number().int().optional(),
});
export type PageCheckIssue = z.infer<typeof PageCheckIssueSchema>;

export const PageScaffoldSchema = z.object({
  filename: z.string().min(1),
  code: z.string().min(1),
  region_order: z.array(PageRegionCompositionSchema).min(1),
  imports: z.array(ImportSpecSchema),
  missing_intents: z.array(z.string()),
  notes: z.array(z.string()).default([]),
  files: z.array(PageAssetSchema).default([]),
  providers: z.array(PageProviderSchema).default([]),
  /** Result of running the page checks on the composed page, filled by the gateway. */
  verification: z
    .object({
      passed: z.boolean(),
      checks: z.array(VerificationCheckSchema),
      issues: z.array(PageCheckIssueSchema),
    })
    .optional(),
});
export type PageScaffold = z.infer<typeof PageScaffoldSchema>;

export const GatewayResultSchema = z.object({
  schema_version: z.string(),
  handoff_id: z.string(),
  correlation_id: z.string(),
  outcome: OutcomeSchema,
  started_at: IsoTimestampSchema,
  completed_at: IsoTimestampSchema,
  design_md_hash: HashSchema,
  profile_hash: HashSchema.optional(),
  kb_version: z.string(),
  owner: z.string(),
  intents: z.array(IntentResultSchema),
  dependency_changes: z.array(DependencyChangeSchema),
  profile_conflicts: z.array(ProfileConflictSchema),
  acceptance: AcceptanceReportSchema,
  errors: z.array(ErrorPayloadSchema),
  missing_information: z.array(z.string()).default([]),
  summary: z.object({
    mapped: z.number().int(),
    unmapped: z.number().int(),
    errored: z.number().int(),
    high_confidence: z.number().int(),
    low_confidence: z.number().int(),
  }),
  layerTree: LayerTreeSchema.optional(),
  componentInstances: z.array(ComponentInstanceSchema).optional(),
  page_plan: PagePlanSchema.optional(),
  page: PageScaffoldSchema.optional(),
  token_projection: z.array(TokenProjectionSchema).optional(),
  warnings: z.array(WarningPayloadSchema).optional(),
  /** Present for every outcome except COMPLETED. */
  blocking: BlockingSchema.optional(),
  result_hash: HashSchema,
});
export type GatewayResult = z.infer<typeof GatewayResultSchema>;
export type IntentResult = z.infer<typeof IntentResultSchema>;
export type Mapping = z.infer<typeof MappingSchema>;
export type VerificationReport = z.infer<typeof VerificationReportSchema>;
export type Coverage = z.infer<typeof CoverageSchema>;

/**
 * Outcomes that are not success. `ok` is true only for `COMPLETED`, so a caller
 * never has to read two fields to learn whether the run succeeded.
 */
export const NonSuccessOutcomeSchema = z.enum([
  "PARTIAL",
  "NEEDS_INPUT",
  "AMBIGUOUS",
  "FAILED",
  "EXPIRED",
  "REJECTED",
]);
export type NonSuccessOutcome = z.infer<typeof NonSuccessOutcomeSchema>;

export const SubmitResponseSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    outcome: z.literal("COMPLETED"),
    result: GatewayResultSchema,
    error: z.null(),
  }),
  z.object({
    ok: z.literal(false),
    outcome: NonSuccessOutcomeSchema,
    /** Present for every outcome except REJECTED, where no result exists. */
    result: GatewayResultSchema.nullable(),
    error: ErrorPayloadSchema.nullable(),
    /** The single cause, so the caller does not hunt through nested checks. */
    blocking: BlockingSchema,
  }),
]);
export type SubmitResponse = z.infer<typeof SubmitResponseSchema>;
