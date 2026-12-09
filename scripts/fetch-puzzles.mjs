// Samples the Lichess puzzle database (CC0, official copy at huggingface.co/datasets/Lichess/chess-puzzles)
// into a raw cache file. Keeps only well-tested puzzles: many solvers, stable rating, good feedback.
// Usage: node scripts/fetch-puzzles.mjs <raw.json> [pages]   then: node scripts/build-puzzles.mjs <raw.json>
import { writeFileSync } from "node:fs";
import { Chess } from "chess.js";

const [out, pages = "90"] = process.argv.slice(2);
if (!out) throw new Error("Usage: node scripts/fetch-puzzles.mjs <raw.json> [pages]");
const TOTAL = 6_150_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const puzzles = {};
let rows = 0;
for (let i = 0; i < Number(pages); i++) {
  // Rows are ordered by a random puzzle id, so evenly spaced pages are a fair sample.
  const offset = Math.floor((i + 0.5) * (TOTAL / Number(pages)));
  const url = `https://datasets-server.huggingface.co/rows?dataset=Lichess%2Fchess-puzzles&config=default&split=train&offset=${offset}&length=100`;
  let res = await fetch(url);
  for (let t = 0; !res.ok && t < 4; t++) { await sleep(15000 * (t + 1)); res = await fetch(url); }
  if (!res.ok) { console.log("page", i, "HTTP", res.status); continue; }
  for (const { row } of (await res.json()).rows) {
    rows++;
    if (row.NbPlays < 300 || row.Popularity < 80 || row.RatingDeviation > 100) continue;
    const [last, ...moves] = row.Moves.split(" ");
    const c = new Chess(row.FEN);
    c.move({ from: last.slice(0, 2), to: last.slice(2, 4), promotion: last[4] });
    puzzles[row.PuzzleId] = { id: row.PuzzleId, fen: c.fen(), last: last.slice(0, 4), moves, rating: row.Rating, themes: row.Themes };
  }
  writeFileSync(out, JSON.stringify({ puzzles }));
  await sleep(1200);
}
console.log(`read ${rows} rows, kept ${Object.keys(puzzles).length}`);
