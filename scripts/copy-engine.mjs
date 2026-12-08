// Copies the Stockfish WASM engines (lite: single-threaded and multi-threaded) into public/engine
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules/stockfish/bin");
const dst = join(root, "public/engine");
mkdirSync(dst, { recursive: true });
for (const f of ["stockfish-19-lite-single.js", "stockfish-19-lite-single.wasm", "stockfish-19-lite.js", "stockfish-19-lite.wasm"]) {
  copyFileSync(join(src, f), join(dst, f));
}
console.log("Stockfish engine copied to public/engine");
