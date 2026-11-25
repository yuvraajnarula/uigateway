import { fetch } from "undici";

const BUNDLEPHOBIA_API = "https://bundlephobia.com/api/size";

export interface BundleSizeResult {
  packageName: string;
  version: string;
  size: number; // bytes
  gzip: number; // bytes
}

/**
 * Fetches bundle size from bundlephobia API.
 * Returns null if the package is not found or the API fails.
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
 * Fetches bundle sizes for multiple packages in parallel with concurrency limit.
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

/**
 * Converts bytes to KB (gzipped).
 */
export function bytesToKb(bytes: number): number {
  return Math.round(bytes / 1024);
}

/**
 * Estimates component bundle size from its package.
 * Since a component is part of a larger package, this is an estimate.
 * We use the package's gzip size and assume the component is a fraction of it.
 */
export function estimateComponentBundleSize(
  packageSizeKb: number,
  componentCount: number,
): number {
  // Heuristic: assume each component is roughly equal share of the package
  // with some overhead for shared code
  const perComponent = packageSizeKb / Math.max(1, componentCount);
  return Math.round(perComponent * 1.2); // 20% overhead for shared deps
}