// Copies the Stockfish WASM engines into public/engine.
// - lite single-threaded + lite multi-threaded: served as is (~1.7 MB each)
// - full multi-threaded (~99 MB, big NNUE): split into parts, because Cloudflare serves files up to 25 MiB.
//   The browser downloads the parts, joins them and keeps the result in the Cache API (see src/engine/bigEngine.ts).
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules/stockfish/bin");
const dst = join(root, "public/engine");
mkdirSync(dst, { recursive: true });
for (const f of ["stockfish-19-lite-single.js", "stockfish-19-lite-single.wasm", "stockfish-19-lite.js", "stockfish-19-lite.wasm", "stockfish-19.js"]) {
  copyFileSync(join(src, f), join(dst, f));
}

const PART = 20 * 1024 * 1024;
const wasm = readFileSync(join(src, "stockfish-19.wasm"));
const hash = createHash("sha256").update(wasm).digest("hex").slice(0, 12);
for (const f of readdirSync(dst)) if (f.startsWith("stockfish-19-full.")) rmSync(join(dst, f));
const parts = [];
for (let i = 0, off = 0; off < wasm.length; i++, off += PART) {
  const name = `stockfish-19-full.${hash}.part${i}.bin`;
  writeFileSync(join(dst, name), wasm.subarray(off, off + PART));
  parts.push(name);
}
writeFileSync(join(dst, "stockfish-19-full.json"), JSON.stringify({ version: hash, size: wasm.length, parts }, null, 2));
console.log(`Stockfish engines copied to public/engine (full engine: ${parts.length} parts, ${(wasm.length / 1048576).toFixed(1)} MB)`);
