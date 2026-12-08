// The full Stockfish 19 (big NNUE, multi-threaded, ~95 MB) — downloaded on demand.
// Cloudflare serves files up to 25 MiB, so the build splits the .wasm into parts (scripts/copy-engine.mjs).
// Here we download the parts, join them and keep the result in the Cache API, so it is fetched only once.

const MANIFEST_URL = "/engine/stockfish-19-full.json";
const ENGINE_JS = "/engine/stockfish-19.js";
const CACHE_NAME = "chessbot-engine";
const cacheKey = (version: string) => `/engine/stockfish-19-full.${version}.wasm`;

interface Manifest {
  version: string;
  size: number;
  parts: string[];
}

export interface DownloadProgress {
  loaded: number;
  total: number;
}

let manifestPromise: Promise<Manifest> | null = null;
function manifest(): Promise<Manifest> {
  manifestPromise ??= fetch(MANIFEST_URL, { cache: "no-cache" }).then((r) => {
    if (!r.ok) throw new Error("Не удалось получить описание движка");
    return r.json() as Promise<Manifest>;
  });
  manifestPromise.catch(() => (manifestPromise = null));
  return manifestPromise;
}

const hasCache = () => typeof caches !== "undefined";

export async function bigEngineSize(): Promise<number> {
  return (await manifest()).size;
}

/** Whether the full engine is already downloaded. */
export async function isBigEngineCached(): Promise<boolean> {
  if (!hasCache()) return false;
  try {
    const m = await manifest();
    const cache = await caches.open(CACHE_NAME);
    return !!(await cache.match(cacheKey(m.version)));
  } catch {
    return false;
  }
}

/** Remove the downloaded engine (frees ~95 MB). */
export async function deleteBigEngine(): Promise<void> {
  if (hasCache()) await caches.delete(CACHE_NAME);
}

async function download(m: Manifest, onProgress?: (p: DownloadProgress) => void): Promise<Blob> {
  let loaded = 0;
  const blobs: Blob[] = [];
  for (const part of m.parts) {
    const res = await fetch(`/engine/${part}`);
    if (!res.ok || !res.body) throw new Error(`Ошибка загрузки движка (HTTP ${res.status})`);
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      onProgress?.({ loaded, total: m.size });
    }
    blobs.push(new Blob(chunks as BlobPart[]));
  }
  const wasm = new Blob(blobs, { type: "application/wasm" });
  if (wasm.size !== m.size) throw new Error("Движок скачался не полностью, попробуйте ещё раз");
  return wasm;
}

/**
 * Get the full engine's .wasm (from cache, or download it) and return the worker URL to start it with.
 * The returned `release` frees the temporary blob URL once the engine has started.
 */
export async function prepareBigEngine(
  onProgress?: (p: DownloadProgress) => void,
): Promise<{ workerUrl: string; release: () => void }> {
  const m = await manifest();
  let wasm: Blob | null = null;
  if (hasCache()) {
    const cache = await caches.open(CACHE_NAME);
    const hit = await cache.match(cacheKey(m.version));
    if (hit) wasm = await hit.blob();
    if (!wasm || wasm.size !== m.size) {
      wasm = await download(m, onProgress);
      // Drop older versions, keep this one.
      for (const req of await cache.keys()) await cache.delete(req);
      await cache.put(
        cacheKey(m.version),
        new Response(wasm, { headers: { "content-type": "application/wasm", "content-length": String(m.size) } }),
      );
    }
  } else {
    wasm = await download(m, onProgress);
  }
  onProgress?.({ loaded: m.size, total: m.size });
  const blobUrl = URL.createObjectURL(wasm.type === "application/wasm" ? wasm : new Blob([wasm], { type: "application/wasm" }));
  // stockfish.js reads the .wasm location from the worker URL's hash.
  return { workerUrl: `${ENGINE_JS}#${encodeURIComponent(blobUrl)}`, release: () => URL.revokeObjectURL(blobUrl) };
}
