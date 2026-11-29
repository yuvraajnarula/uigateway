import { z } from "zod";
import {
  IntentTypeSchema,
  SourceTierSchema,
  VerificationLevelSchema,
  LayerConstraintsSchema,
  type IntentType,
} from "@uigw/protocol";

export const AvailabilitySchema = z.enum(["local", "installed", "catalog"]);
export type Availability = z.infer<typeof AvailabilitySchema>;

export const PropValueSchema = z.union([z.string(), z.number(), z.boolean()]);

export const PropDefinitionSchema = z.object({
  name: z.string().min(1),
  type: z.string().min(1),
  required: z.boolean().default(false),
  values: z.array(z.string().min(1)).optional(),
  default: PropValueSchema.optional(),
  description: z.string().optional(),
});
export type PropDefinition = z.infer<typeof PropDefinitionSchema>;

export const VariantGroupSchema = z.object({
  name: z.string().min(1),
  values: z.array(z.string().min(1)).min(1),
  default: z.string().min(1),
  description: z.string().optional(),
});
export type VariantGroup = z.infer<typeof VariantGroupSchema>;

export const ImportSpecSchema = z.object({
  module: z.string().min(1),
  names: z.array(z.string().min(1)).min(1),
});
export type ImportSpec = z.infer<typeof ImportSpecSchema>;

/** A named sub-component of a composite entry (CardHeader, TableRow, ...). */
export const EntryPartSchema = z.object({
  name: z.string().min(1),
  props: z.array(PropDefinitionSchema).default([]),
  slots: z.array(z.string()).default([]),
  description: z.string().optional(),
  // Layer mapping for Figma-like component composition
  layerMapping: z
    .object({
      targetKind: z.enum(["section", "region", "element"]),
      slotName: z.string().optional(),
      constraints: LayerConstraintsSchema.optional(),
    })
    .optional(),
});
export type EntryPart = z.infer<typeof EntryPartSchema>;

export const ComponentEntrySchema = z.object({
  component_id: z.string().regex(/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)*$/, "component_id must look like library/component or library/component.part"),
  library: z.string().min(1),
  name: z.string().min(1),
  availability: AvailabilitySchema.default("catalog"),
  source_tier: SourceTierSchema,
  verification_level: VerificationLevelSchema,
  license: z.string().min(1),
  package_name: z.string().default(""),
  /** The library version line this entry was verified against. */
  library_version: z.string().min(1).optional(),
  imports: z.array(ImportSpecSchema).min(1),
  description: z.string().min(1),
  intent_types: z.array(IntentTypeSchema).min(1),
  roles: z.array(z.string().min(1)).min(1),
  props: z.array(PropDefinitionSchema).default([]),
  variants: z.array(VariantGroupSchema).default([]),
  parts: z.array(EntryPartSchema).default([]),
  slots: z.array(z.string()).default([]),
  a11y: z.array(z.string()).default([]),
  source_url: z.string().optional(),
  /**
   * @deprecated Ignored since 0.1.2: per-component values were package-level
   * duplicates, not measurements. Accepted for one minor for schema
   * compatibility; removed in 0.3.0. Ranking never reads it.
   */
  bundle_size_kb: z.number().positive().optional(),
});
export type ComponentEntry = z.infer<typeof ComponentEntrySchema>;

export const AdapterManifestSchema = z.object({
  library: z.string().min(1),
  license: z.string().min(1),
  source_tier: SourceTierSchema,
  verification_level: VerificationLevelSchema,
  package_name: z.string().default(""),
  /** The library version line the KB entries were verified against, for
   *  example "6.x" or "2.x/3.x". Stamped onto every ingested entry. */
  library_version: z.string().min(1).optional(),
  /** Official docs URL. Freshness checks only accept this host. */
  source_url: z.string().optional(),
  notes: z.string().optional(),
  /** GA adapters have labeled eval data; experimental ones do not. */
  maturity: z.enum(["ga", "experimental"]).optional(),
  entries: z.array(z.unknown()),
});
export type AdapterManifest = z.infer<typeof AdapterManifestSchema>;

export interface KbQuery {
  library?: string | string[];
  libraries?: string[];
  intent_type?: IntentType;
  roles?: string[];
  text?: string;
  exclude?: string[];
  availability?: Availability[];
  limit?: number;
}

export function entryAttributeNames(entry: ComponentEntry): Set<string> {
  const names = new Set<string>();
  for (const prop of entry.props) names.add(prop.name);
  for (const variant of entry.variants) names.add(variant.name);
  return names;
}

export function variantValues(entry: ComponentEntry, name: string): string[] | undefined {
  return entry.variants.find((variant) => variant.name === name)?.values;
}

export function entryAllowedModules(entry: ComponentEntry): string[] {
  return entry.imports.map((spec) => spec.module);
}

/** Canonical identity of an entry's content, for drift detection. */
export function entryContentKey(entry: ComponentEntry): string {
  return JSON.stringify({
    name: entry.name,
    imports: entry.imports,
    props: entry.props,
    variants: entry.variants,
    intent_types: entry.intent_types,
    roles: entry.roles,
    verification_level: entry.verification_level,
    source_tier: entry.source_tier,
  });
}
