import type { ComponentEntry } from "@uigw/kb";
import { KnowledgeBase } from "@uigw/kb";
import type { ProjectProfile } from "@uigw/protocol";
import { antdAdapter } from "./antd";
import { angularAdapter } from "./angular";
import { bootstrapAdapter } from "./bootstrap";
import { chakraAdapter } from "./chakra";
import { createLocalComponentsAdapter } from "./local";
import { mantineAdapter } from "./mantine";
import { muiAdapter } from "./mui";
import { nuxtUiAdapter } from "./nuxt-ui";
import { radixAdapter } from "./radix";
import { createShadcnAdapter } from "./shadcn";
import { solidAdapter } from "./solid";
import { svelteAdapter } from "./svelte";
import type { LibraryAdapter } from "./types";
import { vueAdapter } from "./vue";

export const DEFAULT_KB_VERSION = "kb-2026.11.2";

export function createDefaultAdapters(): LibraryAdapter[] {
  return [
    createShadcnAdapter(),
    muiAdapter,
    chakraAdapter,
    mantineAdapter,
    nuxtUiAdapter,
    radixAdapter,
    createLocalComponentsAdapter(),
    vueAdapter,
    svelteAdapter,
    angularAdapter,
    solidAdapter,
    bootstrapAdapter,
    antdAdapter,
  ];
}

export function adapterFor(adapters: LibraryAdapter[], library: string): LibraryAdapter | undefined {
  return adapters.find((adapter) => adapter.capabilities.library === library);
}

export function libraryAdapters(adapters: LibraryAdapter[]): LibraryAdapter[] {
  return adapters.filter((adapter) => adapter.capabilities.library !== "local");
}

export function supportedLibraries(adapters: LibraryAdapter[]): string[] {
  return libraryAdapters(adapters).map((adapter) => adapter.capabilities.library);
}

export interface BuildKbOptions {
  adapters?: LibraryAdapter[];
  profile?: ProjectProfile;
  version?: string;
}

/**
 * Build the three-layer KB: local components first, then installed libraries,
 * then catalog libraries that are candidates only.
 */
export function buildKnowledgeBase(options: BuildKbOptions = {}): KnowledgeBase {
  const adapters = options.adapters ?? createDefaultAdapters();
  const profile = options.profile;
  const installed = new Set(profile?.libraries.value.map((library) => library.id) ?? []);
  const version = options.version ?? DEFAULT_KB_VERSION;

  const sources = adapters.flatMap((adapter) => {
    const isLocal = adapter.capabilities.library === "local";
    return adapter.ingest({ profile }).map((source) => ({
      manifest: source.manifest,
      availability: isLocal ? ("local" as const) : installed.has(source.manifest.library) ? ("installed" as const) : ("catalog" as const),
    }));
  });

  return KnowledgeBase.fromSources(sources, version);
}

/** Convenience for tests and tools: entries for one library from the default KB. */
export function catalogEntries(library: string, profile?: ProjectProfile): ComponentEntry[] {
  const kb = buildKnowledgeBase({ profile });
  return kb.libraryEntries(library);
}
