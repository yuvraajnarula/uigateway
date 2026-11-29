import { fetch } from "undici";

/**
 * @deprecated Since 0.2.0. Bundle size is no longer part of ranking or any
 * reported metric, and per-component estimates were not measurements. This
 * module stays for one minor so existing imports keep compiling; it is removed
 * in 0.3.0. Do not use these helpers to claim a component size.
 */

const BUNDLEPHOBIA_API = "https://bundlephobia.com/api/size";

/** @deprecated See the module note. Returns null on any failure. */
export interface BundleSizeResult {
  packageName: string;
  version: string;
  size: number; // bytes
  gzip: number; // bytes
}

/**
 * @deprecated See the module note. Fetches the published package size from
 * bundlephobia; it is not component size and is not used by the gateway.
 */
export async function fetchBundleSizeFromBundlephobia(
  packageName: string,
  version: string = "latest",
): Promise<BundleSizeResult | null> {
  try {
    const url = `${BUNDLEPHOBIA_API}?package=${encodeURIComponent(packageName)}@${encodeURIComponent(version)}`;
    const response = await fetch(url, {
      headers: { accept: "application/json" },
    });
    if (!response.ok) {
      return null;
    }
    const data = (await response.json()) as {
      gzip: number;
      size: number;
      version: string;
    };
    return {
      packageName,
      version: data.version,
      size: data.size,
      gzip: data.gzip,
    };
  } catch {
    return null;
  }
}

/**
 * @deprecated See the module note. Fetches package-level sizes in parallel; no
 * caller in this repository uses it.
 */
export async function fetchBundleSizes(
  packages: Array<{ name: string; version?: string }>,
  options: { concurrency?: number } = {},
): Promise<Map<string, BundleSizeResult>> {
  const { concurrency = 5 } = options;
  const results = new Map<string, BundleSizeResult>();

  for (let i = 0; i < packages.length; i += concurrency) {
    const batch = packages.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async ({ name, version }) => {
        const result = await fetchBundleSizeFromBundlephobia(name, version);
        if (result) {
          results.set(name, result);
        }
      }),
    );
  }

  return results;
}

/** @deprecated See the module note. Plain unit conversion, kept for callers. */
export function bytesToKb(bytes: number): number {
  return Math.round(bytes / 1024);
}

/**
 * @deprecated Since 0.2.0. This heuristic divided a package size by a component
 * count; it was never a measurement. Kept for one minor, removed in 0.3.0.
 */
export function estimateComponentBundleSize(
  packageSizeKb: number,
  componentCount: number,
): number {
  const perComponent = packageSizeKb / Math.max(1, componentCount);
  return Math.round(perComponent * 1.2);
}
