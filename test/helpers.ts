import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createDefaultAdapters, buildKnowledgeBase, DEFAULT_KB_VERSION } from "@uigw/adapters";
import { createGateway, type Gateway, type GatewayOptions } from "@uigw/gateway";
import { buildHandoff, type HandoffInput } from "@uigw/orchestrator";
import {
  FixedClock,
  InMemoryEventLog,
  hashDesignMd,
  hashHandoff,
  newId,
  type AcceptanceCriterion,
  type Handoff,
  type Policy,
  type ProjectProfile,
} from "@uigw/protocol";
import { detectProject } from "@uigw/profile";

export const repoRoot = process.cwd();
export const fixturesDir = join(repoRoot, "evals", "fixtures");

export function fixtureText(...parts: string[]): string {
  return readFileSync(join(fixturesDir, ...parts), "utf8");
}

export function defaultDesign(): string {
  return fixtureText("design-md", "default.md");
}

export function existingMuiDesign(): string {
  return fixtureText("design-md", "existing-mui.md");
}

export function existingChakraDesign(): string {
  return fixtureText("design-md", "existing-chakra.md");
}

export function existingMantineDesign(): string {
  return fixtureText("design-md", "existing-mantine.md");
}

export function projectDir(
  name:
    | "greenfield-react"
    | "existing-mui"
    | "existing-shadcn"
    | "existing-chakra"
    | "existing-chakra-v3"
    | "existing-mantine"
    | "existing-nuxt-ui"
    | "existing-radix",
): string {
  return join(fixturesDir, "projects", name);
}

export function greenfieldProfile(): ProjectProfile {
  return detectProject(projectDir("greenfield-react"));
}

export const SIMPLE_ACCEPTANCE: AcceptanceCriterion[] = [{ type: "all_intents_mapped" }];

export interface SampleHandoffOptions {
  design_md?: string;
  project?: HandoffInput["project"];
  acceptance_criteria?: AcceptanceCriterion[];
  intents?: HandoffInput["intents"];
  strict?: boolean;
  handoff_id?: string;
  kb_version?: string;
  policy?: Partial<Policy>;
  scaffold_mode?: HandoffInput["scaffold_mode"];
  page_plan?: HandoffInput["page_plan"];
  page_import_prefix?: string;
}

export const SAMPLE_INTENTS: HandoffInput["intents"] = [
  {
    id: "submit-order",
    intent_type: "action",
    description: "Primary submit button for the order form",
    elements: ["submit-button"],
    attributes: { interaction: "click" },
  },
  {
    id: "orders-table",
    intent_type: "data_display",
    description: "Table of recent orders",
    elements: ["orders-table"],
    attributes: { content_size: "large" },
  },
  {
    id: "summary-card",
    intent_type: "content",
    description: "Summary card with a title and short description",
    elements: ["summary-card"],
  },
];

export function sampleHandoff(options: SampleHandoffOptions = {}): Handoff {
  return buildHandoff({
    design_md: options.design_md ?? defaultDesign(),
    intents: options.intents ?? SAMPLE_INTENTS,
    project: options.project ?? {
      dir: projectDir("greenfield-react"),
      ...(options.policy ? { policy: options.policy } : {}),
    },
    acceptance_criteria: options.acceptance_criteria ?? SIMPLE_ACCEPTANCE,
    ...(options.strict !== undefined ? { strict: options.strict } : {}),
    ...(options.handoff_id ? { handoff_id: options.handoff_id } : {}),
    ...(options.kb_version ? { kb_version: options.kb_version } : {}),
    ...(options.scaffold_mode ? { scaffold_mode: options.scaffold_mode } : {}),
    ...(options.page_plan ? { page_plan: options.page_plan } : {}),
    ...(options.page_import_prefix ? { page_import_prefix: options.page_import_prefix } : {}),
  });
}

export function defaultKb(profile?: ProjectProfile) {
  return buildKnowledgeBase({ adapters: createDefaultAdapters(), ...(profile ? { profile } : {}) });
}

export function makeGateway(options: GatewayOptions = {}): Gateway {
  return createGateway({
    compile: "off",
    kb: options.kb ?? defaultKb(greenfieldProfile()),
    ...options,
  });
}

/** A handoff that has already been accepted and started, for lease tests. */
export function startedHandoff(log: InMemoryEventLog, clock: FixedClock, handoff: Handoff, ttlMs: number): void {
  const lease = {
    lease_id: newId("lease"),
    owner: "test-gateway",
    acquired_at: new Date(clock.now()).toISOString(),
    expires_at: new Date(clock.now() + ttlMs).toISOString(),
    ttl_ms: ttlMs,
  };
  log.append(handoff.handoff_id, [
    {
      type: "RECEIVED",
      actor: "test-gateway",
      payload: {
        content_hash: hashHandoff(handoff),
        correlation_id: handoff.correlation_id,
        design_md_hash: hashDesignMd(handoff.design_md),
        kb_version: DEFAULT_KB_VERSION,
        started_at: new Date(clock.now()).toISOString(),
      },
    },
    { type: "VALIDATED", actor: "test-gateway" },
    { type: "ACCEPTED", actor: "test-gateway" },
    { type: "STARTED", actor: "test-gateway", payload: { lease } },
  ]);
}

export { DEFAULT_KB_VERSION };
