import { readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { buildKnowledgeBase, createDefaultAdapters } from "@uigw/adapters";
import { compileDesignMd, deriveDesignMd } from "@uigw/design-md";
import { matchIntent } from "@uigw/matcher";
import {
  validateDesignMd,
  validateHandoff,
  type Gateway,
} from "@uigw/gateway";
import type { KnowledgeBase } from "@uigw/kb";
import { DEFAULT_ACCEPTANCE, buildHandoff, type HandoffInput } from "@uigw/orchestrator";
import { detectProject, detectProjectCached, profileNeedsInput } from "@uigw/profile";
import {
  importDesignTokens,
  type ImportDesignTokensResult,
} from "@uigw/design-md";
import { verifyPage } from "@uigw/verifier";
import { PagePlanSchema, RETRYABLE, hashDesignMd, type ErrorCode } from "@uigw/protocol";

export interface ToolOptions {
  gateway: Gateway;
  /** Target application directory. Relative tool paths resolve against it. */
  projectDir?: string;
    /** KB held by the gateway; used for fresh validation and describe_kb. */
  kb?: KnowledgeBase;
  kbVersion?: string;
  /**
   * Bound for verify_page's compile sandbox. Not part of the agent tool
   * contract; callers that need a tighter bound than the default can set it.
   */
  compileTimeoutMs?: number;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
}

const INTENT_SCHEMA = {
  type: "object",
  properties: {
    id: { type: "string", description: "Stable intent id, unique in the handoff." },
    intent_type: {
      type: "string",
      enum: [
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
      ],
    },
    description: { type: "string", description: "What the element should do. Untrusted data." },
    elements: {
      type: "array",
      items: { type: "string" },
      description: "Element labels that must appear in the scaffold.",
    },
    wireframe_node_id: {
      type: "string",
      description: "Optional. build_handoff generates node-<intent-id> when omitted.",
    },
    attributes: {
      type: "object",
      properties: {
        blocking: { type: "boolean" },
        content_size: { type: "string", enum: ["none", "small", "medium", "large"] },
        interaction: { type: "string", enum: ["none", "click", "input", "navigation", "complex"] },
        required: { type: "boolean" },
      },
    },
    preferred_components: {
      type: "array",
      items: { type: "string" },
      description: "Optional component ids to prefer, from describe_kb.",
    },
  },
  required: ["id", "intent_type"],
};

const ACCEPTANCE_SCHEMA = {
  type: "object",
  properties: {
    type: {
      type: "string",
      enum: ["all_intents_mapped", "scaffolds_compile", "max_new_dependencies", "no_forbidden_patterns"],
    },
    value: { type: "number", description: "Required for max_new_dependencies." },
    patterns: {
      type: "array",
      items: { type: "string" },
      description: "Required for no_forbidden_patterns.",
    },
  },
  required: ["type"],
};

const PAGE_PLAN_SCHEMA = {
  type: "object",
  description:
    "Optional page contract. build_handoff derives one from intents when omitted; page scaffold mode requires it.",
  properties: {
    primary_task: { type: "string", description: "The one task the page must support first." },
    regions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string", description: "Anchor id for the region." },
          label: { type: "string" },
          intent_ids: { type: "array", items: { type: "string" }, minItems: 1 },
          required: { type: "boolean" },
        },
        required: ["intent_ids"],
      },
      minItems: 1,
    },
    nav_targets: {
      type: "array",
      items: {
        type: "object",
        properties: {
          label: { type: "string" },
          target: { type: "string", description: "Anchor such as #region-main." },
          intent_id: { type: "string" },
        },
        required: ["label", "target"],
      },
    },
    responsive: {
      type: "array",
      items: {
        type: "object",
        properties: {
          region_id: { type: "string" },
          breakpoint: { type: "string", enum: ["sm", "md", "lg", "xl"] },
          strategy: { type: "string", enum: ["stack", "cards", "scroll", "collapse", "hide", "reflow"] },
          detail: { type: "string" },
        },
        required: ["strategy", "detail"],
      },
    },
    required_states: {
      type: "array",
      items: { type: "string", enum: ["loading", "empty", "error", "success", "disabled"] },
    },
  },
  required: ["primary_task", "regions"],
};

const PROJECT_SCHEMA = {
  type: "object",
  description:
    "Project to detect and pin. Omit to use the gateway's --project directory. Relative dirs resolve against it.",
  properties: {
    dir: { type: "string", description: "Project directory. Defaults to the gateway's --project." },
    mode: { type: "string", enum: ["greenfield", "existing"] },
    policy: {
      type: "object",
      properties: {
        reuse_order: {
          type: "array",
          items: { type: "string", enum: ["local", "installed", "new"] },
        },
        new_dependencies: { type: "string", enum: ["forbid", "ask", "allow"] },
        on_conflict: { type: "string", enum: ["project", "design_md", "ask"] },
      },
    },
  },
};

const HANDOFF_SCHEMA = {
  type: "object",
  description:
    "Complete UI Gateway handoff. Prefer build_handoff; use this schema only when editing a handoff.",
  properties: {
    schema_version: { type: "string", enum: ["1.0.0"] },
    handoff_id: { type: "string", description: "Stable id for idempotency." },
    correlation_id: { type: "string" },
    parent_handoff_id: { type: "string" },
    deadline: { type: "string", description: "ISO timestamp." },
    design_md: { type: "string", description: "Strict Design MD text." },
    design_md_hash: {
      type: "string",
      pattern: "^[a-f0-9]{64}$",
      description: "sha256 of the normalized Design MD. Use hash_design_md or build_handoff.",
    },
    kb_version: { type: "string", description: "From describe_kb." },
    project_context: { type: "object", description: "Detected profile plus policy." },
    wireframe: {
      type: "object",
      description:
        "Tree wireframe. build_handoff generates a valid tree whose node ids match the intents.",
    },
    intents: { type: "array", items: INTENT_SCHEMA, minItems: 1, maxItems: 50 },
    acceptance_criteria: { type: "array", items: ACCEPTANCE_SCHEMA, minItems: 1 },
    strict: { type: "boolean", description: "Fail the whole handoff if any intent fails." },
    scaffold_mode: {
      type: "string",
      enum: ["component", "page"],
      description: '"component" (default) maps intents separately; "page" also returns a composed page shell.',
    },
    page_plan: PAGE_PLAN_SCHEMA,
    page_import_prefix: { type: "string" },
    metadata: { type: "object" },
  },
  required: [
    "schema_version",
    "handoff_id",
    "correlation_id",
    "design_md",
    "design_md_hash",
    "kb_version",
    "wireframe",
    "intents",
    "acceptance_criteria",
  ],
};

export const TOOLS: ToolDefinition[] = [
  {
    name: "detect_project",
    description:
      "Detect the UI profile of a project: framework, styling, libraries, local components and project skill files. Call this first. Returns provenance, confidence and needs_input.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description:
            "Project directory, absolute or relative to the gateway's --project. Defaults to the gateway's --project.",
        },
      },
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "describe_kb",
    description:
      "List supported libraries, licenses, availability and component entries. Call before choosing intents so you know the kb_version and what can be mapped.",
    inputSchema: {
      type: "object",
      properties: {
        library: {
          type: "string",
          description: "Optional library id. Omit for the full catalog.",
        },
        project_dir: {
          type: "string",
          description:
            "Optional project directory for local-component discovery. The server normally uses its configured --project KB.",
        },
        include_entries: {
          type: "boolean",
          description: "Set false for a compact library summary. Defaults to true.",
        },
      },
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "hash_design_md",
    description:
      "Compute the Design MD sha256 after the gateway's deterministic normalization. Use only when assembling a handoff by hand; build_handoff already pins the hash.",
    inputSchema: {
      type: "object",
      properties: { design_md: { type: "string" } },
      required: ["design_md"],
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "import_design_md",
    description:
      "Read a Design MD file from the project filesystem, validate it against the strict grammar, and return its normalized content, hash and validation report. Use this before build_handoff so the Design MD text and hash are pinned from the file on disk.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description:
            "Path to the Design MD file, relative to the gateway's --project or absolute.",
        },
        project_dir: {
          type: "string",
          description:
            "Optional project directory for profile-aware satisfiability. Defaults to the gateway's --project.",
        },
        mode: { type: "string", enum: ["greenfield", "existing"] },
      },
      required: ["path"],
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "import_design_tokens",
    description:
      "Read a DTCG (Design Tokens Community Group) JSON file and convert its tokens into Design MD token entries. Returns the token list and a Design MD fragment under a ## Tokens section that can be merged into a handoff's design_md.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description:
            "Path to the DTCG JSON file, relative to the gateway's --project or absolute.",
        },
        project_dir: {
          type: "string",
          description:
            "Optional project directory for profile-aware validation. Defaults to the gateway's --project.",
        },
      },
      required: ["path"],
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "validate_design_md",
    description:
      "Validate a Design MD against the strict grammar and the project profile. Returns the hash, errors, normalizations, policy and satisfiability. Call until ok is true before building a handoff.",
    inputSchema: {
      type: "object",
      properties: {
        design_md: { type: "string" },
        project_dir: {
          type: "string",
          description: "Optional project directory for profile-aware satisfiability.",
        },
        mode: { type: "string", enum: ["greenfield", "existing"] },
      },
      required: ["design_md"],
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "build_handoff",
    description:
      "Build a complete, hash-pinned handoff from a Design MD and intents. Generates the wireframe, pins the profile and returns a validation report. Prefer this over writing handoff JSON by hand.",
    inputSchema: {
      type: "object",
      properties: {
        design_md: { type: "string" },
        intents: { type: "array", items: INTENT_SCHEMA, minItems: 1, maxItems: 50 },
        project: PROJECT_SCHEMA,
        project_dir: {
          type: "string",
          description: "Shorthand for project.dir. Defaults to the gateway's --project.",
        },
        wireframe: { type: "object", description: "Optional explicit wireframe." },
        acceptance_criteria: {
          type: "array",
          items: ACCEPTANCE_SCHEMA,
          description: "Defaults to all_intents_mapped. Add scaffolds_compile only when needed.",
        },
        strict: { type: "boolean" },
        scaffold_mode: {
          type: "string",
          enum: ["component", "page"],
          description:
            'Defaults to "component". Use "page" to receive a composed page shell in submit results.',
        },
        page_plan: PAGE_PLAN_SCHEMA,
        page_import_prefix: {
          type: "string",
          description: 'Optional import prefix for intent components, e.g. "@/components/intents".',
        },
        metadata: { type: "object" },
        kb_version: { type: "string", description: "From describe_kb." },
        handoff_id: { type: "string" },
        correlation_id: { type: "string" },
      },
      required: ["design_md", "intents"],
    },
    annotations: { readOnlyHint: true, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "validate_handoff",
    description:
      "Run the gateway's pre-flight checks plus a strict semantic gate: schema, supported schema version, design hash, Design MD compilation, semantics, satisfiability, profile hash, KB freshness and adapter support. Fix every error before submit_handoff.",
    inputSchema: {
      type: "object",
      properties: {
        handoff: HANDOFF_SCHEMA,
        project_dir: {
          type: "string",
          description: "Optional project directory when the handoff omits project_context.",
        },
      },
      required: ["handoff"],
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "submit_handoff",
    description:
      "Submit a validated handoff and receive verified component mappings. The gateway fails closed; inspect outcome, errors, missing_information, dependency_changes and profile_conflicts.",
    inputSchema: {
      type: "object",
      properties: {
        handoff: HANDOFF_SCHEMA,
      },
      required: ["handoff"],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
    {
    name: "verify_page",
    description:
      "Read-only page check: syntax, broken or dead anchors, missing page_plan region ids, duplicate ids, unused imports, missing img alt, unlabeled links/buttons and the main landmark. Supported scoped assets include Tailwind className, MUI sx, Chakra responsive props and external page.css. Returns issues with messages; it never writes or renders.",
    inputSchema: {
      type: "object",
      properties: {
        code: { type: "string", description: "Page TSX source." },
        filename: { type: "string" },
        files: {
          type: "array",
          description: "Optional related files to resolve ids and imports across the page.",
          items: {
            type: "object",
            properties: { filename: { type: "string" }, code: { type: "string" } },
            required: ["filename", "code"],
          },
        },
        page_plan: PAGE_PLAN_SCHEMA,
        compile: { type: "boolean", description: "When true, also compile the page source and related scaffolds in a throwaway TypeScript project." },
      },
      required: ["code"],
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "derive_design_md",
    description:
      "Infer a strict Design MD from the project's CSS variables, Tailwind config, DTCG token files and an existing DESIGN.md. Returns the design, what was inferred, what used neutral defaults, its hash and validation. Use this instead of hand-authoring a Design MD.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Project directory. Defaults to the gateway's --project." },
        design_md: {
          type: "string",
          description: "Optional Design MD to validate instead of deriving one.",
        },
        mode: { type: "string", enum: ["greenfield", "existing"] },
      },
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "map_ui",
    description:
      "Two-call happy path. Detects the project, derives or accepts a Design MD, builds/validates/submits the handoff and returns only the mappings and scaffolds. Use mode=lookup for a read-only ranking with no lease or event-log write.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Project directory. Defaults to the gateway's --project." },
        design_md: { type: "string", description: "Optional Design MD; derived from the project when omitted." },
        intents: { type: "array", items: INTENT_SCHEMA, description: "Intents to map." },
        mode: { type: "string", enum: ["submit", "lookup"], description: "Defaults to submit." },
        scaffold_mode: { type: "string", enum: ["component", "page"] },
        page_plan: PAGE_PLAN_SCHEMA,
        page_import_prefix: { type: "string" },
        acceptance_criteria: { type: "array", items: ACCEPTANCE_SCHEMA },
        strict: { type: "boolean" },
        k: { type: "number", description: "Lookup mode: number of ranked candidates per intent. Defaults to 3." },
      },
      required: ["intents"],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "refusal_ledger",
    description:
      "Summarize repeated refusals from the event log (missing information, ambiguity, unsatisfiable constraints) and suggest fixes. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        handoff_id: { type: "string", description: "Optional: summarize one handoff instead of the whole log." },
      },
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "get_handoff",
    description:
      "Read a handoff's state, ownership and result from the event log. Use after submit, or to check whether ownership was returned.",
    inputSchema: {
      type: "object",
      properties: { handoff_id: { type: "string" } },
      required: ["handoff_id"],
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
];

export function isToolErrorPayload(payload: unknown): boolean {
  if (payload === null || typeof payload !== "object") return false;
  const record = payload as { ok?: unknown; error?: unknown };
  // `ok: false` alone is not an error: PARTIAL and NEEDS_INPUT return a result
  // the agent must read. Only a payload carrying an error is a failed call.
  return record.ok === false && Boolean(record.error);
}

export async function callTool(
  name: string,
  args: Record<string, unknown>,
  options: ToolOptions,
): Promise<unknown> {
  switch (name) {
    case "detect_project": {
      const path = resolveProjectDir(asString(args.path), options.projectDir) ?? process.cwd();
      try {
        const profile = detectProjectCached(path);
        return {
          ok: true,
          path,
          profile,
          needs_input: profileNeedsInput(profile),
        };
      } catch (error) {
        return toolError("INVALID_HANDOFF", (error as Error).message);
      }
    }

    case "describe_kb": {
      const library = asString(args.library);
      const projectDir = resolveProjectDir(asString(args.project_dir), options.projectDir);
      const kb = options.kb ?? buildKb(projectDir, options.kbVersion);
      if (library && !kb.libraries[library]) {
        return toolError(
          "UNSUPPORTED",
          `library "${library}" is not available; available libraries: ${Object.keys(kb.libraries).join(", ")}`,
        );
      }
      const includeEntries = args.include_entries !== false;
      return {
        ok: true,
        version: kb.version,
        content_hash: kb.contentHash,
        libraries: kb.libraries,
        ...(includeEntries
          ? { entries: library ? kb.libraryEntries(library) : kb.entries }
          : {}),
        self_test: kb.selfTest(),
      };
    }

    case "hash_design_md": {
      const designMd = asString(args.design_md);
      if (designMd === undefined) return toolError("INVALID_HANDOFF", "design_md is required");
      return { ok: true, hash: hashDesignMd(designMd) };
    }

    case "import_design_md": {
      const filePath = asString(args.path);
      if (filePath === undefined) return toolError("INVALID_HANDOFF", "path is required");
      const projectDir = resolveProjectDir(asString(args.project_dir), options.projectDir);
      let absolutePath: string;
      if (isAbsolute(filePath)) {
        absolutePath = filePath;
      } else if (projectDir) {
        absolutePath = resolve(projectDir, filePath);
      } else {
        absolutePath = resolve(process.cwd(), filePath);
      }
      let designMd: string;
      try {
        designMd = readFileSync(absolutePath, "utf8");
      } catch (error) {
        return toolError(
          "INVALID_HANDOFF",
          `could not read Design MD file "${filePath}": ${(error as Error).message}`,
        );
      }
      try {
        const report = validateDesignMd(designMd, {
          projectDir,
          ...(args.mode === "greenfield" || args.mode === "existing"
            ? { mode: args.mode }
            : {}),
        });
        return {
          ok: report.ok,
          design_md: designMd,
          hash: report.hash,
          design_errors: report.design_errors,
          normalizations: report.normalizations,
          warnings: report.warnings,
          policy: report.policy,
          preferred_libraries: report.preferred_libraries,
          token_count: report.token_count,
          satisfiable: report.satisfiable,
          contradictions: report.contradictions,
          unsupported: report.unsupported,
          checks: report.checks,
          ...(report.project_error ? { project_error: report.project_error } : {}),
        };
      } catch (error) {
        return toolError("INVALID_HANDOFF", (error as Error).message);
      }
    }

    case "import_design_tokens": {
      const filePath = asString(args.path);
      if (filePath === undefined) return toolError("INVALID_HANDOFF", "path is required");
      const projectDir = resolveProjectDir(asString(args.project_dir), options.projectDir);
      let absolutePath: string;
      if (isAbsolute(filePath)) {
        absolutePath = filePath;
      } else if (projectDir) {
        absolutePath = resolve(projectDir, filePath);
      } else {
        absolutePath = resolve(process.cwd(), filePath);
      }
      let dtcm: string;
      try {
        dtcm = readFileSync(absolutePath, "utf8");
      } catch (error) {
        return toolError(
          "INVALID_HANDOFF",
          `could not read DTCG file "${filePath}": ${(error as Error).message}`,
        );
      }
      try {
        const result = importDesignTokens(dtcm);
        return {
          ok: result.ok,
          design_md: result.design_md,
          tokens: result.tokens,
          errors: result.errors,
          warnings: result.warnings,
          ...(result.errors.length > 0 ? { project_error: result.errors.map((e) => e.message).join("; ") } : {}),
        };
      } catch (error) {
        return toolError("INVALID_HANDOFF", (error as Error).message);
      }
    }

    case "validate_design_md": {
      const designMd = asString(args.design_md);
      if (designMd === undefined) return toolError("INVALID_HANDOFF", "design_md is required");
      try {
        return validateDesignMd(designMd, {
          projectDir: resolveProjectDir(asString(args.project_dir), options.projectDir),
          ...(args.mode === "greenfield" || args.mode === "existing"
            ? { mode: args.mode }
            : {}),
        });
      } catch (error) {
        return toolError("INVALID_HANDOFF", (error as Error).message);
      }
    }

    case "build_handoff": {
      const designMd = asString(args.design_md);
      if (designMd === undefined) return toolError("INVALID_HANDOFF", "design_md is required");
      if (!Array.isArray(args.intents) || args.intents.length === 0) {
        return toolError("INVALID_HANDOFF", "intents must be a non-empty array");
      }
      const project = resolveProjectInput(args, options.projectDir);
      const kbVersion =
        typeof args.kb_version === "string"
          ? args.kb_version
          : options.kbVersion ?? options.kb?.version;
      try {
        const handoff = buildHandoff({
          design_md: designMd,
          intents: args.intents as HandoffInput["intents"],
          ...(project ? { project } : {}),
          ...(args.wireframe && typeof args.wireframe === "object"
            ? { wireframe: args.wireframe as HandoffInput["wireframe"] }
            : {}),
          ...(Array.isArray(args.acceptance_criteria) && args.acceptance_criteria.length > 0
            ? { acceptance_criteria: args.acceptance_criteria as HandoffInput["acceptance_criteria"] }
            : { acceptance_criteria: DEFAULT_ACCEPTANCE }),
          ...(typeof args.strict === "boolean" ? { strict: args.strict } : {}),
          ...(args.scaffold_mode === "component" || args.scaffold_mode === "page"
            ? { scaffold_mode: args.scaffold_mode }
            : {}),
          ...(args.page_plan && typeof args.page_plan === "object"
            ? { page_plan: args.page_plan as HandoffInput["page_plan"] }
            : {}),
          ...(typeof args.page_import_prefix === "string" && args.page_import_prefix.trim()
            ? { page_import_prefix: args.page_import_prefix }
            : {}),
          ...(args.metadata && typeof args.metadata === "object"
            ? { metadata: args.metadata as Record<string, unknown> }
            : {}),
          ...(kbVersion ? { kb_version: kbVersion } : {}),
          ...(typeof args.handoff_id === "string" ? { handoff_id: args.handoff_id } : {}),
          ...(typeof args.correlation_id === "string"
            ? { correlation_id: args.correlation_id }
            : {}),
        });
        const validation = validateHandoff(handoff, {
          ...(options.kb ? { kb: options.kb } : {}),
          ...(options.projectDir ? { projectDir: options.projectDir } : {}),
        });
        return {
          ok: true,
          handoff,
          validation,
          composition_plan: handoff.page_plan ?? null,
        };
      } catch (error) {
        return toolError("INVALID_HANDOFF", (error as Error).message);
      }
    }

    case "validate_handoff": {
      if (!args.handoff || typeof args.handoff !== "object") {
        return toolError("INVALID_HANDOFF", "handoff is required");
      }
      try {
        const projectDir = resolveProjectDir(asString(args.project_dir), options.projectDir);
        return validateHandoff(args.handoff, {
          ...(options.kb ? { kb: options.kb } : {}),
          ...(projectDir ? { projectDir } : {}),
        });
      } catch (error) {
        return toolError("INVALID_HANDOFF", (error as Error).message);
      }
    }

    case "submit_handoff": {
      if (!args.handoff || typeof args.handoff !== "object") {
        return toolError("INVALID_HANDOFF", "handoff is required");
      }
      const response = await options.gateway.submit(args.handoff);
      const handoffId =
        typeof (args.handoff as { handoff_id?: unknown }).handoff_id === "string"
          ? (args.handoff as { handoff_id: string }).handoff_id
          : undefined;
      const projection = handoffId ? options.gateway.log.project(handoffId) : null;
      return {
        ...response,
        ownership_returned: projection?.state === "RETURNED",
        state: projection?.state ?? null,
      };
    }

    case "verify_page": {
      const code = asString(args.code);
      if (code === undefined) return toolError("INVALID_HANDOFF", "code is required");
      const files = Array.isArray(args.files)
        ? args.files
            .map((file) => asRecord(file))
            .filter((file): file is Record<string, unknown> => Boolean(file))
            .map((file) => ({ filename: asString(file.filename), code: asString(file.code) }))
            .filter(
              (file): file is { filename: string; code: string } =>
                Boolean(file.filename && file.code),
            )
        : [];
      const plan = args.page_plan === undefined ? undefined : PagePlanSchema.safeParse(args.page_plan);
      if (plan && !plan.success) {
        return toolError("INVALID_HANDOFF", `invalid page_plan: ${plan.error.message}`);
      }
            return {
        ok: true,
        ...verifyPage({
          code,
          ...(asString(args.filename) ? { filename: asString(args.filename) } : {}),
          ...(files.length > 0 ? { files } : {}),
          ...(plan?.success ? { page_plan: plan.data } : {}),
          ...(typeof args.compile === "boolean" ? { compile: args.compile } : {}),
          ...(options.compileTimeoutMs !== undefined
            ? { compile_timeout_ms: options.compileTimeoutMs }
            : {}),
        }),
      };
    }

    case "derive_design_md": {
      const path = resolveProjectDir(asString(args.path), options.projectDir) ?? process.cwd();
      try {
        if (asString(args.design_md)) {
          const report = validateDesignMd(asString(args.design_md)!, {
            projectDir: path,
            ...(args.mode === "greenfield" || args.mode === "existing" ? { mode: args.mode } : {}),
          });
          return { ok: report.ok, design_md: asString(args.design_md), source: "provided", validation: report };
        }
        const profile = detectProjectCached(path);
        const derived = deriveDesignMd(path, {
          libraries: profile.libraries.value.map((library) => library.id),
          supportedLibraries: createDefaultAdapters().map((adapter) => adapter.capabilities.library),
          mode: profile.mode,
        });
        const validation = validateDesignMd(derived.design_md, {
          projectDir: path,
          mode: profile.mode,
        });
        return {
          ok: derived.ok && validation.ok,
          design_md: derived.design_md,
          hash: validation.hash,
          inferred: derived.inferred,
          defaults: derived.defaults,
          unknown: derived.unknown,
          questions: derived.questions,
          sources: derived.sources,
          satisfiable: derived.satisfiable,
          contradictions: derived.contradictions,
          errors: derived.errors,
          validation,
        };
      } catch (error) {
        return toolError("INVALID_HANDOFF", (error as Error).message);
      }
    }

    case "map_ui": {
      const path = resolveProjectDir(asString(args.path), options.projectDir) ?? process.cwd();
      if (!Array.isArray(args.intents) || args.intents.length === 0) {
        return toolError("INVALID_HANDOFF", "intents must be a non-empty array");
      }
      try {
        const profile = detectProjectCached(path);
        const needsInput = profileNeedsInput(profile);
        const derived = asString(args.design_md)
          ? undefined
          : deriveDesignMd(path, {
              libraries: profile.libraries.value.map((library) => library.id),
              supportedLibraries: createDefaultAdapters().map((adapter) => adapter.capabilities.library),
              mode: profile.mode,
            });
        const designMd = asString(args.design_md) ?? derived!.design_md;
        const design = compileDesignMd(designMd);
        const adapters = createDefaultAdapters();
        const kb = buildKnowledgeBase({ adapters, profile });
        const handoff = buildHandoff({
          design_md: designMd,
          intents: args.intents as HandoffInput["intents"],
          project: { profile, policy: design.policy, mode: profile.mode },
          ...(args.scaffold_mode === "component" || args.scaffold_mode === "page"
            ? { scaffold_mode: args.scaffold_mode }
            : {}),
          ...(args.page_plan && typeof args.page_plan === "object"
            ? { page_plan: args.page_plan as HandoffInput["page_plan"] }
            : {}),
          ...(typeof args.page_import_prefix === "string" ? { page_import_prefix: args.page_import_prefix } : {}),
          ...(Array.isArray(args.acceptance_criteria) && args.acceptance_criteria.length > 0
            ? { acceptance_criteria: args.acceptance_criteria as HandoffInput["acceptance_criteria"] }
            : { acceptance_criteria: DEFAULT_ACCEPTANCE }),
          ...(typeof args.strict === "boolean" ? { strict: args.strict } : {}),
          kb_version: options.kb?.version ?? kb.version,
        });

        if (args.mode === "lookup") {
          const limit = typeof args.k === "number" && args.k > 0 ? Math.floor(args.k) : 3;
          const results = [];
          for (const intent of handoff.intents) {
            const match = await matchIntent({
              intent,
              kb,
              design,
              policy: design.policy,
              adapters,
              profile,
            });
            results.push({
              intent_id: intent.id,
              status: match.status,
              selected: match.mapping?.component_id ?? null,
              score: match.candidate?.score ?? null,
              candidates: match.candidates.slice(0, limit).map((candidate) => ({
                component_id: candidate.entry.component_id,
                library: candidate.entry.library,
                score: candidate.score,
                reasons: candidate.reasons,
              })),
              scaffold: match.scaffold ?? null,
              suggested_filename: match.suggested_filename ?? null,
              missing_information: match.missing_information,
              ...(match.notes ? { notes: match.notes } : {}),
            });
          }
          return {
            ok: true,
            mode: "lookup",
            path,
            design_md: designMd,
            design_hash: hashDesignMd(designMd),
            design_source: asString(args.design_md) ? "provided" : "derived",
            needs_input: needsInput,
            results,
          };
        }

        const validation = validateHandoff(handoff, {
          ...(options.kb ? { kb: options.kb } : {}),
          projectDir: path,
        });
        if (!validation.ok) {
          return toolError("INVALID_HANDOFF", validation.errors.map((error) => error.message).join("; ") || "handoff validation failed");
        }
        const response = await options.gateway.submit(handoff);
        const projection = options.gateway.log.project(handoff.handoff_id);
        const result = response.result;
        if (!result) {
          return { ...response, ok: false, mode: "submit", design_md: designMd };
        }
        return {
          ok: response.ok,
          mode: "submit",
          design_md: designMd,
          design_hash: hashDesignMd(designMd),
          design_source: asString(args.design_md) ? "provided" : "derived",
          handoff_id: result.handoff_id,
          outcome: result.outcome,
          acceptance: result.acceptance,
          confidence: result.intents.map((intent) => ({ intent_id: intent.intent_id, confidence: intent.confidence })),
          intents: result.intents.map((intent) => ({
            intent_id: intent.intent_id,
            status: intent.status,
            mapping: intent.mappings[0] ?? null,
            alternatives: intent.alternatives,
            scaffold: intent.scaffold,
            verification: intent.verification,
            missing_information: intent.interpretation.missing_information,
            ...(intent.error ? { error: intent.error } : {}),
            ...(intent.warnings ? { warnings: intent.warnings } : {}),
          })),
          page: result.page ?? null,
          token_projection: result.token_projection ?? [],
          warnings: result.warnings ?? [],
          errors: result.errors,
          state: projection?.state ?? null,
          ownership_returned: projection?.state === "RETURNED",
        };
      } catch (error) {
        return toolError("INVALID_HANDOFF", (error as Error).message);
      }
    }

    case "refusal_ledger": {
      const requested = asString(args.handoff_id);
      const ids = requested ? [requested] : options.gateway.log.listHandoffIds();
      const reasons = new Map<string, { reason: string; count: number; handoffs: string[]; suggested_fix: string }>();
      // A result's blocking object already names the concrete next step; prefer
      // it over the string heuristic so a refusal cluster carries the exact fix.
      const preciseFixes = new Map<string, string>();
      let refusals = 0;
      for (const id of ids) {
        const projection = options.gateway.log.project(id);
        const result = projection?.result as
          | {
              outcome?: string;
              missing_information?: string[];
              blocking?: { message?: string; fix?: string[] };
              intents?: Array<{ status: string; interpretation?: { missing_information?: string[] }; error?: { message?: string } }>;
            }
          | undefined;
        if (!result) continue;
        const outcome = result.outcome ?? "UNKNOWN";
        if (!["NEEDS_INPUT", "AMBIGUOUS", "FAILED", "PARTIAL"].includes(outcome)) continue;
        refusals += 1;
        if (result.blocking?.message && (result.blocking.fix?.length ?? 0) > 0) {
          preciseFixes.set(result.blocking.message, result.blocking.fix!.join(" "));
        }
        const messages = [
          ...(result.missing_information ?? []),
          ...(result.intents ?? []).flatMap((intent) => [
            ...(intent.interpretation?.missing_information ?? []),
            ...(intent.error?.message ? [intent.error.message] : []),
          ]),
        ];
        for (const message of new Set(messages)) {
          const entry = reasons.get(message) ?? {
            reason: message,
            count: 0,
            handoffs: [],
            suggested_fix: preciseFixes.get(message) ?? suggestedFixFor(message),
          };
          entry.count += 1;
          if (entry.handoffs.length < 5) entry.handoffs.push(id);
          reasons.set(message, entry);
        }
      }
      return {
        ok: true,
        handoffs: ids.length,
        refusals,
        reasons: [...reasons.values()].sort((a, b) => b.count - a.count),
      };
    }

    case "get_handoff": {
      const handoffId = asString(args.handoff_id);
      if (!handoffId) return toolError("INVALID_HANDOFF", "handoff_id is required");
      const projection = options.gateway.log.project(handoffId);
      if (!projection) {
        return toolError("INVALID_HANDOFF", `handoff "${handoffId}" was not found`);
      }
      return {
        ok: true,
        handoff_id: projection.handoff_id,
        state: projection.state,
        ownership_returned: projection.state === "RETURNED",
        content_hash: projection.content_hash,
        created_at: projection.created_at,
        ...(projection.owner ? { owner: projection.owner } : {}),
        ...(projection.lease ? { lease: projection.lease } : {}),
        result: projection.result ?? null,
      };
    }

    default:
      throw new Error(`unknown tool: ${name}`);
  }
}

function buildKb(projectDir: string | undefined, version: string | undefined): KnowledgeBase {
  const profile = projectDir ? detectProject(projectDir) : undefined;
  return buildKnowledgeBase({
    adapters: createDefaultAdapters(),
    ...(profile ? { profile } : {}),
    ...(version ? { version } : {}),
  });
}

function resolveProjectInput(
  args: Record<string, unknown>,
  fallback: string | undefined,
): HandoffInput["project"] | undefined {
  const project = asRecord(args.project);
  if (project && typeof project.profile === "object") {
    return project as HandoffInput["project"];
  }
  const explicitDir = asString(project?.dir) ?? asString(args.project_dir);
  const dir = resolveProjectDir(explicitDir, fallback);
  if (project) {
    return {
      ...(project as Record<string, unknown>),
      ...(dir ? { dir } : {}),
    } as HandoffInput["project"];
  }
  return dir ? { dir } : undefined;
}

function resolveProjectDir(path: string | undefined, fallback: string | undefined): string | undefined {
  if (!path) return fallback;
  if (path === ".") return fallback ?? process.cwd();
  if (isAbsolute(path)) return path;
  return resolve(fallback ?? process.cwd(), path);
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function suggestedFixFor(reason: string): string {
  const lower = reason.toLowerCase();
  if (lower.includes("framework")) return "Add the framework package to package.json, or pass the framework question back to the user.";
  if (lower.includes("styling")) return "Add a Tailwind config or CSS entry point so the styling system can be detected.";
  if (lower.includes("no vetted") || lower.includes("no candidate")) return "Add a local component for this intent, or relax the Design MD constraint that excluded the library.";
  if (lower.includes("approval required")) return "Ask the user before adding the dependency, or install it first and re-run map_ui.";
  if (lower.includes("not assigned") || lower.includes("unknown intent")) return "Fix page_plan.regions so every intent appears exactly once.";
  if (lower.includes("mode")) return "Pass --mode greenfield or existing explicitly.";
  return "Read the refusal in the result, answer the missing information, then re-run map_ui.";
}

function toolError(code: ErrorCode, message: string): {
  ok: false;
  error: { code: string; message: string; retryable: boolean };
} {
  return { ok: false, error: { code, message, retryable: RETRYABLE[code] ?? false } };
}
