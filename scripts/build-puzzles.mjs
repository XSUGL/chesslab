// Turns the raw puzzle cache (scripts/fetch-puzzles.mjs) into src/learn/puzzles.json:
// checks every solution move by move and keeps an even spread of ratings for each theme.
// Usage: node scripts/build-puzzles.mjs <raw.json>
import { readFileSync, writeFileSync } from "node:fs";
import { Chess } from "chess.js";

const PER_THEME = 60;
const raw = Object.values(JSON.parse(readFileSync(process.argv[2], "utf8")).puzzles);
const ok = raw.filter((p) => {
  const c = new Chess(p.fen);
  try { for (const u of p.moves) c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { return false; }
  // An odd number of moves: the solver moves first and last. Mate themes must really end in mate.
  return p.moves.length % 2 === 1 && (!p.themes.some((t) => /^mateIn/.test(t)) || c.isCheckmate());
});
const themes = [
  "mateIn1", "hangingPiece", "fork", "pin", "skewer", "discoveredAttack", "backRankMate", "mateIn2", "deflection", "attraction",
  "capturingDefender", "trappedPiece", "doubleCheck", "intermezzo", "xRayAttack", "pawnEndgame", "rookEndgame", "promotion",
  "defensiveMove", "quietMove", "interference", "clearance", "mateIn3", "zugzwang", "sacrifice", "kingsideAttack", "smotheredMate",
  "queenEndgame", "bishopEndgame", "knightEndgame", "exposedKing", "mateIn4", "veryLong",
];
const keep = new Map();
for (const t of themes) {
  const list = ok.filter((p) => p.themes.includes(t)).sort((a, b) => a.rating - b.rating);
  const n = Math.min(PER_THEME, list.length);
  for (let i = 0; i < n; i++) { const p = list[Math.floor((i * list.length) / n)]; keep.set(p.id, p); }
  console.log(t.padEnd(18), String(list.length).padStart(4), list.length ? `${list[0].rating}–${list.at(-1).rating}` : "");
}
const out = [...keep.values()].sort((a, b) => a.rating - b.rating)
  .map((p) => [p.id, p.fen, p.last, p.moves.join(" "), p.rating, p.themes.filter((t) => themes.includes(t)).join(" ")]);
writeFileSync(new URL("../src/learn/puzzles.json", import.meta.url), "[\n" + out.map((r) => JSON.stringify(r)).join(",\n") + "\n]\n");
console.log(`raw ${raw.length}, valid ${ok.length}, kept ${out.length}`);
