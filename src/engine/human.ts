import { Chess, type Move } from "chess.js";
import { type GameHistory, Engine, choiceScore, lineToCp, mateInOneChance } from "./engine";

/**
 * "Human-like" bot: instead of Stockfish's built-in weakening it
 *  - looks at several candidate moves and picks among them with an Elo-dependent temperature,
 *  - prefers "natural" moves (captures, recaptures, checks, development, castling) the way people do,
 *  - errs more in complicated positions (many moves of similar value),
 *  - varies its openings,
 *  - takes longer to think when the position is complicated and plays obvious moves quickly.
 */
export type HumanChoice = {
  uci: string;
  /** How long the bot "pretends" to think, in ms. */
  thinkMs: number;
  /** Engine evaluation of the position from the bot's point of view (centipawns). */
  evalCp: number;
};

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/** Piecewise-linear interpolation over Elo. */
function byElo(elo: number, pts: [number, number][]) {
  if (elo <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (elo <= pts[i][0]) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      return y0 + ((elo - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  return pts[pts.length - 1][1];
}

const PIECE_VALUE: Record<string, number> = { p: 100, n: 300, b: 310, r: 500, q: 900, k: 0 };

function naturalBonus(m: Move, ply: number, lastMoveTo: string | null): number {
  let b = 0;
  if (m.captured) {
    b += 25 + PIECE_VALUE[m.captured] / 20;
    if (lastMoveTo && m.to === lastMoveTo) b += 60; // recapturing is almost automatic for people
  }
  if (m.san.includes("+")) b += 30;
  if (m.promotion) b += 40;
  if (m.isKingsideCastle() || m.isQueensideCastle()) b += ply < 30 ? 35 : 10;
  if (ply < 16) {
    const backRank = m.color === "w" ? "1" : "8";
    if ((m.piece === "n" || m.piece === "b") && m.from[1] === backRank) b += 25; // development
    if (m.piece === "q" && ply < 10) b -= 20; // early queen sorties feel wrong
    if (m.piece === "k" && !m.isKingsideCastle() && !m.isQueensideCastle()) b -= 40;
  }
  return b;
}

export async function chooseHumanMove(
  engine: Engine,
  fen: string,
  elo: number,
  ctx: { ply: number; lastMoveTo: string | null; timeLeftMs?: number | null; history?: GameHistory },
): Promise<HumanChoice> {
  const chess = new Chess(fen);
  const legal = chess.moves({ verbose: true });
  if (!legal.length) throw new Error("No legal moves");
  const toUci = (m: Move) => m.from + m.to + (m.promotion ?? "");

  await engine.setOption("UCI_LimitStrength", false);
  await engine.setOption("Threads", 1);
  const depth = Math.round(clamp(3 + elo / 280, 4, 12));
  const multipv = Math.min(elo >= 1800 ? 5 : 7, legal.length);
  let res = await engine.search(fen, { history: ctx.history, depth, multipv });
  // With a big edge, look deeper so even weak bots can actually convert (find the mating net).
  const first = res.lines[0];
  if (first && depth < 11 && (first.mate !== undefined ? first.mate > 0 : (first.cp ?? 0) > 500)) {
    res = await engine.search(fen, { history: ctx.history, depth: 11, multipv: Math.min(multipv, 4) });
  }
  const lines = res.lines.filter((l) => l.pv.length);
  if (!lines.length) {
    const m = legal[Math.floor(Math.random() * legal.length)];
    return { uci: toUci(m), thinkMs: 800, evalCp: 0 };
  }

  const bestCp = choiceScore(lines[0]);
  const byUci = new Map(legal.map((m) => [toUci(m), m]));
  const cands = lines
    .map((l) => ({ uci: l.pv[0], cp: choiceScore(l), move: byUci.get(l.pv[0]) }))
    .filter((c): c is { uci: string; cp: number; move: Move } => !!c.move);

  // How many moves are about as good as the best one — a proxy for how "hard" the position is.
  const close = cands.filter((c) => bestCp - c.cp <= 60).length;
  const onlyMove = cands.length > 1 && bestCp - cands[1].cp > 250;

  const T = byElo(elo, [[250, 230], [600, 150], [1000, 90], [1500, 45], [2000, 24], [2500, 12], [3000, 5]]);
  const naturalWeight = byElo(elo, [[250, 1.3], [1000, 1], [1800, 0.55], [2500, 0.25], [3000, 0.1]]);
  let blunderChance = byElo(elo, [[250, 0.2], [600, 0.12], [1000, 0.06], [1400, 0.03], [1800, 0.015], [2200, 0.006], [2700, 0.001]]);
  if (close >= 4) blunderChance *= 1.5; // complex position
  if (onlyMove) blunderChance *= 1.3; // humans often miss the single saving move
  if (ctx.timeLeftMs != null && ctx.timeLeftMs < 20_000) blunderChance *= 2; // time trouble

  let pick: { uci: string; move: Move } | undefined;

  // Mate in one is (almost) never missed — even beginners usually see it.
  if (lines[0].mate === 1 && cands[0] && Math.random() < mateInOneChance(elo)) pick = cands[0];
  // When mating, don't wander off into "natural" alternatives or random blunders.
  const mating = lines[0].mate !== undefined && lines[0].mate > 0;
  if (mating) blunderChance *= 0.2;

  if (!pick && Math.random() < blunderChance) {
    // A "human" blunder: a plausible-looking move, not total nonsense (except for real beginners).
    const pool = elo < 600 ? legal.map((m) => ({ uci: toUci(m), move: m })) : cands.slice(1);
    if (pool.length) pick = pool[Math.floor(Math.random() * pool.length)];
  }

  if (!pick) {
    const inOpening = ctx.ply < 12;
    const scores = cands.map((c) => {
      // In the opening, treat all near-equal moves as equally good -> variety.
      const cp = inOpening && bestCp - c.cp <= 35 ? bestCp : c.cp;
      return cp + naturalBonus(c.move, ctx.ply, ctx.lastMoveTo) * naturalWeight;
    });
    const max = Math.max(...scores);
    const w = scores.map((s) => Math.exp((s - max) / T));
    let r = Math.random() * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < cands.length; i++) {
      r -= w[i];
      if (r <= 0) {
        pick = cands[i];
        break;
      }
    }
    pick ??= cands[0];
  }

  // ---- think time ----
  // Feels human (longer when there's a real choice) but never drags: roughly 0.4–2.5 s.
  const base = byElo(elo, [[250, 650], [1200, 900], [2000, 1150], [3000, 1300]]);
  let think = base * (0.6 + Math.random() * 0.8) * (0.7 + Math.min(close, 6) * 0.12);
  if (ctx.ply < 8) think *= 0.45; // openings are played from memory
  if (legal.length === 1) think = 250 + Math.random() * 250;
  else if (pick.move.captured && ctx.lastMoveTo === pick.move.to) think = 300 + Math.random() * 400; // recapture
  if (ctx.timeLeftMs != null) think = Math.min(think, ctx.timeLeftMs / 25);
  think = clamp(think, 200, 2500);

  return { uci: pick.uci, thinkMs: think, evalCp: clamp(lineToCp(lines[0]), -20000, 20000) };
}

/** Swap the side to move (a "null move") to ask "what would the opponent do here?" — i.e. the threat. */
export function nullMoveFen(fen: string): string | null {
  const parts = fen.split(" ");
  parts[1] = parts[1] === "w" ? "b" : "w";
  parts[3] = "-";
  const f = parts.join(" ");
  try {
    const c = new Chess(f);
    // Invalid if the side that just "passed" left its king in check (would be capturable).
    const probe = new Chess(fen);
    if (probe.inCheck()) return null;
    return c.fen();
  } catch {
    return null;
  }
}
