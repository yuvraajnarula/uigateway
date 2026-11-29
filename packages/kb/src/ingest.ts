import type { Availability } from "./entry";
import { AdapterManifestSchema, ComponentEntrySchema, type AdapterManifest, type ComponentEntry } from "./entry";

export interface QuarantinedEntry {
  component_id: string;
  reason: string;
}

export interface IngestReport {
  library: string;
  accepted: number;
  quarantined: QuarantinedEntry[];
}

export interface KbSource {
  manifest: AdapterManifest;
  availability: Availability;
}

export interface IngestedLibrary {
  library: string;
  license: string;
  source_tier: ComponentEntry["source_tier"];
  verification_level: ComponentEntry["verification_level"];
  package_name: string;
  library_version: string;
  source_url?: string;
  availability: Availability;
  adapter_notes?: string;
  maturity?: "ga" | "experimental";
  entries: ComponentEntry[];
  report: IngestReport;
}

/**
 * Ingest a library manifest. Anything malformed, duplicated, or unverifiable is
 * quarantined rather than trusted: a knowledge base entry that cannot be
 * checked cannot safely produce a mapping.
 */
export function ingestManifest(source: KbSource): IngestedLibrary {
  const parsedManifest = AdapterManifestSchema.safeParse(source.manifest);
  if (!parsedManifest.success) {
    return {
      library: source.manifest.library ?? "unknown",
      license: "unknown",
      source_tier: "D",
      verification_level: "advisory",
      package_name: "",
      library_version: "unversioned",
      availability: source.availability,
      entries: [],
      report: {
        library: source.manifest.library ?? "unknown",
        accepted: 0,
        quarantined: [
          {
            component_id: "*",
            reason: `manifest failed validation: ${parsedManifest.error.issues.map((issue) => issue.message).join("; ")}`,
          },
        ],
      },
    };
  }

  const manifest: AdapterManifest = parsedManifest.data;
  const entries: ComponentEntry[] = [];
  const quarantined: QuarantinedEntry[] = [];
  const seen = new Set<string>();

  if (manifest.source_tier === "D") {
    return {
      library: manifest.library,
      license: manifest.license,
      source_tier: "D",
      verification_level: "advisory",
      package_name: manifest.package_name,
      library_version: manifest.library_version ?? "unversioned",
      availability: source.availability,
      entries: [],
      report: {
        library: manifest.library,
        accepted: 0,
        quarantined: manifest.entries.map((entry, index) => ({
          component_id: readId(entry) ?? `index:${index}`,
          reason: "tier D (docs scraping) is advisory only and cannot be used by the verifier",
        })),
      },
    };
  }

  for (const raw of manifest.entries) {
    const parsed = ComponentEntrySchema.safeParse({
      ...(raw as Record<string, unknown>),
      library: manifest.library,
      availability: source.availability,
      source_tier: manifest.source_tier,
      verification_level: manifest.verification_level,
      license: manifest.license,
      package_name: manifest.package_name,
      library_version: manifest.library_version ?? "unversioned",
    });

    if (!parsed.success) {
      quarantined.push({
        component_id: readId(raw) ?? "unknown",
        reason: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "),
      });
      continue;
    }

    const entry = parsed.data;
    const problem = validateEntryShape(entry);
    if (problem) {
      quarantined.push({ component_id: entry.component_id, reason: problem });
      continue;
    }
    if (seen.has(entry.component_id)) {
      quarantined.push({ component_id: entry.component_id, reason: "duplicate component_id in manifest" });
      continue;
    }
    seen.add(entry.component_id);
    entries.push(entry);
  }

  return {
    library: manifest.library,
    license: manifest.license,
    source_tier: manifest.source_tier,
    verification_level: manifest.verification_level,
    package_name: manifest.package_name,
    library_version: manifest.library_version ?? "unversioned",
    ...(manifest.source_url ? { source_url: manifest.source_url } : {}),
    availability: source.availability,
    ...(manifest.notes ? { adapter_notes: manifest.notes } : {}),
    ...(manifest.maturity ? { maturity: manifest.maturity } : {}),
    entries,
    report: { library: manifest.library, accepted: entries.length, quarantined },
  };
}

function readId(value: unknown): string | undefined {
  if (value && typeof value === "object" && typeof (value as { component_id?: unknown }).component_id === "string") {
    return (value as { component_id: string }).component_id;
  }
  return undefined;
}

function validateEntryShape(entry: ComponentEntry): string | undefined {
  for (const variant of entry.variants) {
    if (!variant.values.includes(variant.default)) {
      return `variant "${variant.name}" default "${variant.default}" is not one of ${variant.values.join(", ")}`;
    }
  }
  for (const prop of entry.props) {
    if (prop.values && prop.values.length === 0) {
      return `prop "${prop.name}" declares an empty allowed-value list`;
    }
    if (prop.values && prop.default !== undefined && !prop.values.map(String).includes(String(prop.default))) {
      return `prop "${prop.name}" default "${String(prop.default)}" is not one of its allowed values`;
    }
  }
  const propNames = new Set(entry.props.map((prop) => prop.name));
  for (const variant of entry.variants) {
    if (propNames.has(variant.name)) {
      return `"${variant.name}" is declared both as a prop and a variant`;
    }
  }
  if (entry.imports.some((spec) => spec.names.length === 0)) {
    return "an import spec has no names";
  }
  const rootName = entry.name.split(".")[0];
  if (!entry.imports.some((spec) => spec.names.includes(rootName) || spec.names.includes("default"))) {
    return `no import spec exports "${rootName}"`;
  }
  const importNames = new Set(entry.imports.flatMap((spec) => spec.names));
  for (const part of entry.parts) {
    const partRoot = part.name.split(".")[0];
    if (!importNames.has(partRoot) && !importNames.has("default")) {
      return `composition part "${part.name}" is not exported by any import spec`;
    }
  }
  return undefined;
}
