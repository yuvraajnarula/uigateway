import { GatewayError, canonicalHash, type IntentType } from "@uigw/protocol";
import {
  entryAllowedModules,
  entryContentKey,
  type Availability,
  type ComponentEntry,
  type KbQuery,
} from "./entry";
import { ingestManifest, type IngestReport, type KbSource } from "./ingest";

export interface KbLibraryMeta {
  library: string;
  license: string;
  source_tier: ComponentEntry["source_tier"];
  verification_level: ComponentEntry["verification_level"];
  package_name: string;
  /** Version line the library entries were verified against. */
  library_version: string;
  /** Official docs URL, used to scope freshness checks. */
  source_url?: string;
  availability: Availability;
  adapter_notes?: string;
  maturity?: "ga" | "experimental";
  entry_count: number;
}

export interface KbSnapshot {
  version: string;
  content_hash: string;
  libraries: Record<string, KbLibraryMeta>;
  entries: ComponentEntry[];
}

export interface KbDrift {
  added: string[];
  removed: string[];
  changed: string[];
}

export interface KbSelfTest {
  ok: boolean;
  failures: Array<{ component_id?: string; reason: string }>;
}

export class KnowledgeBase {
  private readonly byId = new Map<string, ComponentEntry>();
  private readonly byLibrary = new Map<string, ComponentEntry[]>();

  private constructor(
    readonly version: string,
    readonly contentHash: string,
    readonly libraries: Record<string, KbLibraryMeta>,
    readonly entries: ComponentEntry[],
    readonly reports: IngestReport[],
  ) {
    for (const entry of entries) {
      this.byId.set(entry.component_id, entry);
      const list = this.byLibrary.get(entry.library) ?? [];
      list.push(entry);
      this.byLibrary.set(entry.library, list);
    }
  }

  static empty(version: string): KnowledgeBase {
    return new KnowledgeBase(version, canonicalHash({ version, entries: [] }), {}, [], []);
  }

  static fromSources(sources: KbSource[], version: string): KnowledgeBase {
    const entries: ComponentEntry[] = [];
    const libraries: Record<string, KbLibraryMeta> = {};
    const reports: IngestReport[] = [];

    for (const source of sources) {
      const ingested = ingestManifest(source);
      reports.push(ingested.report);
      libraries[ingested.library] = {
        library: ingested.library,
        license: ingested.license,
        source_tier: ingested.source_tier,
        verification_level: ingested.verification_level,
        package_name: ingested.package_name,
        library_version: ingested.library_version,
        ...(ingested.source_url ? { source_url: ingested.source_url } : {}),
        availability: ingested.availability,
        ...(ingested.adapter_notes ? { adapter_notes: ingested.adapter_notes } : {}),
        ...(ingested.maturity ? { maturity: ingested.maturity } : {}),
        entry_count: ingested.entries.length,
      };
      entries.push(...ingested.entries);
    }

    const ids = new Set<string>();
    const deduped: ComponentEntry[] = [];
    for (const entry of entries) {
      if (ids.has(entry.component_id)) continue;
      ids.add(entry.component_id);
      deduped.push(entry);
    }

    const contentHash = canonicalHash({
      version,
      entries: deduped.map((entry) => [entry.component_id, entryContentKey(entry), entry.availability]),
    });
    return new KnowledgeBase(version, contentHash, libraries, deduped.sort((a, b) => a.component_id.localeCompare(b.component_id)), reports);
  }

  get size(): number {
    return this.entries.length;
  }

  get(componentId: string): ComponentEntry | undefined {
    return this.byId.get(componentId);
  }

  requires(componentId: string): ComponentEntry {
    const entry = this.byId.get(componentId);
    if (!entry) {
      throw new GatewayError("NO_MATCH", `component "${componentId}" is not in the knowledge base`, {
        details: { component_id: componentId, kb_version: this.version },
      });
    }
    return entry;
  }

  libraryEntries(library: string): ComponentEntry[] {
    return [...(this.byLibrary.get(library) ?? [])];
  }

  supportedLibraries(): string[] {
    return Object.keys(this.libraries).sort();
  }

  availabilityOf(entry: ComponentEntry): Availability {
    return entry.availability;
  }

  query(query: KbQuery = {}): ComponentEntry[] {
    const libraries = query.libraries ?? (query.library ? (Array.isArray(query.library) ? query.library : [query.library]) : undefined);
    const textTokens = (query.text ?? "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length > 1);
    const excluded = new Set(query.exclude ?? []);

    const matches = this.entries.filter((entry) => {
      if (excluded.has(entry.component_id)) return false;
      if (libraries && libraries.length > 0 && !libraries.includes(entry.library)) return false;
      if (query.availability && !query.availability.includes(entry.availability)) return false;
      if (query.intent_type && !entry.intent_types.includes(query.intent_type)) return false;
      if (query.roles && query.roles.length > 0 && !query.roles.some((role) => entry.roles.includes(role))) return false;
      if (textTokens.length > 0) {
        const haystack = `${entry.name} ${entry.description} ${entry.roles.join(" ")} ${entry.intent_types.join(" ")}`.toLowerCase();
        if (!textTokens.some((token) => haystack.includes(token))) return false;
      }
      return true;
    });

    return query.limit ? matches.slice(0, query.limit) : matches;
  }

  allowedModules(library?: string): string[] {
    const source = library ? this.libraryEntries(library) : this.entries;
    return [...new Set(source.flatMap(entryAllowedModules))];
  }

  packageAllowlist(): string[] {
    return [...new Set(this.entries.map((entry) => entry.package_name).filter(Boolean))].sort();
  }

  isFresh(pinnedVersion: string): boolean {
    return pinnedVersion === this.version;
  }

  assertFresh(pinnedVersion: string): void {
    if (!this.isFresh(pinnedVersion)) {
      throw new GatewayError(
        "KB_STALE",
        `handoff pins kb_version "${pinnedVersion}" but the gateway holds "${this.version}"`,
        { details: { pinned: pinnedVersion, current: this.version } },
      );
    }
  }

  snapshot(): KbSnapshot {
    return {
      version: this.version,
      content_hash: this.contentHash,
      libraries: this.libraries,
      entries: this.entries,
    };
  }

  diff(other: KnowledgeBase): KbDrift {
    const mine = new Map(this.entries.map((entry) => [entry.component_id, entryContentKey(entry)]));
    const theirs = new Map(other.entries.map((entry) => [entry.component_id, entryContentKey(entry)]));
    const added: string[] = [];
    const removed: string[] = [];
    const changed: string[] = [];

    for (const [id, key] of theirs) {
      const previous = mine.get(id);
      if (previous === undefined) added.push(id);
      else if (previous !== key) changed.push(id);
    }
    for (const id of mine.keys()) {
      if (!theirs.has(id)) removed.push(id);
    }

    return { added: added.sort(), removed: removed.sort(), changed: changed.sort() };
  }

  selfTest(): KbSelfTest {
    const failures: KbSelfTest["failures"] = [];
    const ids = new Set<string>();
    for (const entry of this.entries) {
      if (ids.has(entry.component_id)) failures.push({ component_id: entry.component_id, reason: "duplicate component id" });
      ids.add(entry.component_id);
      if (entry.source_tier === "D" && entry.verification_level !== "advisory") {
        failures.push({ component_id: entry.component_id, reason: "tier D must be advisory" });
      }
      for (const variant of entry.variants) {
        if (!variant.values.includes(variant.default)) {
          failures.push({ component_id: entry.component_id, reason: `bad default for variant ${variant.name}` });
        }
      }
      if (!entry.imports.some((spec) => spec.names.some((n) => n === entry.name || n === entry.name.split(".")[0] || n === "default"))) {
        failures.push({ component_id: entry.component_id, reason: "no import exports the component name" });
      }
      if (entry.package_name === "" && entry.availability !== "local") {
        failures.push({ component_id: entry.component_id, reason: "library entry has no package name" });
      }
    }
    return { ok: failures.length === 0, failures };
  }

  /** Candidates filtered by intent and available providers in the project. */
  candidatesFor(input: {
    intentType: IntentType;
    libraries: string[];
    availability?: Availability[];
    exclude?: string[];
    limit?: number;
  }): ComponentEntry[] {
    return this.query({
      libraries: input.libraries,
      intent_type: input.intentType,
      availability: input.availability,
      exclude: input.exclude,
      limit: input.limit,
    });
  }
}
