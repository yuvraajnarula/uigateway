import type { CompiledDesign } from "@uigw/design-md";
import type { AdapterManifest, ComponentEntry, KbSource } from "@uigw/kb";
import type {
  Framework,
  ProjectProfile,
  SourceTier,
  StylingSystem,
  VerificationCheck,
} from "@uigw/protocol";

export interface AdapterCapabilities {
  /** Stable adapter id, normally equal to the library id. */
  id: string;
  library: string;
  /** npm package name for the library, used to install real types in the compile sandbox. */
  package_name?: string;
  frameworks: Framework[];
  styling: StylingSystem[];
  tier: SourceTier;
  verification: "types" | "manifest" | "derived";
  token_mapping: boolean;
}

export interface AdapterDetection {
  installed: boolean;
  version?: string;
  /** Concrete evidence paths or packages. */
  usage: string[];
  confidence: number;
}

export interface TokenMapping {
  library: string;
  strategy: "css-variables" | "theme-object" | "project-tokens" | "css-classes" | "design-tokens";
  tokens: Record<string, string>;
}

export interface ScaffoldRules {
  import_style: "named";
  wrapper: "section";
  allow_children: boolean;
  notes: string;
}

export interface AdapterVerifyInput {
  code: string;
  entries: ComponentEntry[];
  allowed_modules: string[];
  design: CompiledDesign;
}

export interface AdapterVerification {
  checks: VerificationCheck[];
}

/**
 * The adapter contract from the roadmap. Every supported library implements the
 * same surface, and one conformance suite runs against all of them.
 */
export interface LibraryAdapter {
  readonly capabilities: AdapterCapabilities;
  detect(profile: ProjectProfile): AdapterDetection;
  ingest(context: { profile?: ProjectProfile }): KbSource[];
  tokenMap(design: CompiledDesign): TokenMapping;
  scaffoldRules(): ScaffoldRules;
  verify(input: AdapterVerifyInput): AdapterVerification;
}

export function manifestSource(manifest: AdapterManifest): KbSource {
  return { manifest, availability: "catalog" };
}
