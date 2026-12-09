import { Chess } from "chess.js";
import { Engine, choiceScore, mateInOneChance, threadsFor, type GameHistory, type Power, type SearchResult } from "./engine";

export type BotPiece = "P" | "N" | "B" | "R" | "Q" | "K";
export type BotLevel = { elo: number; name: string; piece: BotPiece; blurb: string };

// Rating ladder modelled on the chess.com scale (approximate — engine strength is calibrated, not identical).
export const BOT_LEVELS: BotLevel[] = [
  { elo: 250, name: "Новичок", piece: "P", blurb: "Только выучил, как ходят фигуры" },
  { elo: 400, name: "Любитель", piece: "P", blurb: "Часто зевает фигуры" },
  { elo: 600, name: "Дворовый", piece: "P", blurb: "Видит простые взятия" },
  { elo: 800, name: "Клубный новичок", piece: "N", blurb: "Знает базовую тактику" },
  { elo: 1000, name: "Середнячок", piece: "N", blurb: "Средний игрок chess.com" },
  { elo: 1200, name: "Крепкий любитель", piece: "B", blurb: "Редко зевает за один ход" },
  { elo: 1400, name: "Разрядник", piece: "B", blurb: "Уверенная тактика" },
  { elo: 1600, name: "Сильный разрядник", piece: "R", blurb: "Понимает позицию" },
  { elo: 1800, name: "Кандидат", piece: "R", blurb: "Мало ошибок" },
  { elo: 2000, name: "Эксперт", piece: "Q", blurb: "Уровень КМС" },
  { elo: 2200, name: "Мастер", piece: "Q", blurb: "Уровень мастера ФИДЕ" },
  { elo: 2500, name: "Гроссмейстер", piece: "Q", blurb: "Играет как ГМ" },
  { elo: 2800, name: "Чемпион", piece: "K", blurb: "Топ мира" },
  { elo: 3200, name: "Stockfish", piece: "K", blurb: "Полная сила движка" },
];

/** «Зона чита»: above the regular ladder — multi-threaded Stockfish on every spare core, long thinks. */
export const CHEAT_ELO = 3500;
export const CHEAT_LEVEL: BotLevel = {
  elo: CHEAT_ELO,
  name: "Чит-бот",
  piece: "K",
  blurb: "Зона чита: многопоточный Stockfish, без поблажек. Обыграть почти невозможно",
};
export const isCheatLevel = (elo: number) => elo >= CHEAT_ELO;

/** Top of the cheat zone: the full Stockfish 19 (big network), downloaded once (~95 MB), long thinks. */
export const GOD_ELO = 4000;
export const GOD_LEVEL: BotLevel = {
  elo: GOD_ELO,
  name: "Бог шахмат",
  piece: "K",
  blurb: "Полный Stockfish 19 с большой нейросетью — сильнейший движок, который можно запустить в браузере. Скачивается один раз (~95 МБ)",
};
export const isGodLevel = (elo: number) => elo >= GOD_ELO;

export function levelFor(elo: number): BotLevel {
  if (isGodLevel(elo)) return GOD_LEVEL;
  if (isCheatLevel(elo)) return CHEAT_LEVEL;
  let best = BOT_LEVELS[0];
  for (const l of BOT_LEVELS) if (Math.abs(l.elo - elo) < Math.abs(best.elo - elo)) best = l;
  return best;
}

// Stockfish's own UCI_Elo only goes down to 1320, so below this we weaken the engine ourselves.
const SF_MIN_ELO = 1350;
const SF_MAX_ELO = 3190;

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/**
 * Pick a move for the bot at the given Elo. Returns a UCI move like "e2e4" / "e7e8q".
 *
 * - >= 1350: Stockfish's calibrated UCI_LimitStrength / UCI_Elo.
 * - <  1350: full-strength shallow MultiPV search, then a softmax pick over candidate moves
 *            (temperature grows as Elo drops) plus occasional random "blunders".
 */
export interface BotContext {
  history?: GameHistory;
  /** Both players' remaining time right now and the increment, ms (null = no clock). */
  clock?: { w: number; b: number; inc: number } | null;
  /** Cheat zone only. */
  power?: Power;
}

/** Cheat-zone thinking time per move, ms (without a clock, or the ceiling with one). */
const THINK_MS: Record<Power, { cheat: number; god: number }> = {
  fast: { cheat: 700, god: 1000 },
  strong: { cheat: 1800, god: 2500 },
  max: { cheat: 5000, god: 7000 },
};

/**
 * Time for one move with a clock. Deliberately simple: a small fixed share of what is left plus most of
 * the increment, so even a 200-move game without increment can't run out. Stockfish's own time
 * management spends freely early on and doesn't know about browser delays between moves.
 */
export function moveBudget(left: number, inc: number, think: number): number {
  const LAG = 120; // messages to the worker, drawing the board
  const reserve = inc ? 0 : Math.min(left * 0.4, 30_000); // for a long endgame played on lag alone
  const safe = (left - reserve) / 60 + inc * 0.7 - LAG;
  return Math.round(clamp(safe, 15, Math.min(think, Math.max(15, left / 8))));
}

/** Longest think on the opponent's time, ms. Capped so a player who walks away doesn't come back to a hot laptop. */
const PONDER_MS: Record<Power, number> = { fast: 0, strong: 8000, max: 30000 };

type PonderJob = { key: string; since: number; result: Promise<SearchResult> };
/** The reply each engine expects after its last move, and the search running on that guess. */
const expectedReply = new WeakMap<Engine, string>();
const pondering = new WeakMap<Engine, PonderJob>();
const gameKey = (h: GameHistory) => h.startFen + "|" + h.moves.join(" ");

/**
 * Keep thinking while the opponent does: assume the expected reply and search the position after it.
 * If the guess was right, that search simply becomes the next move (see strongestMove) — the bot
 * answers at once and from a deep search. If not, at least the hash table is warm.
 */
export function ponder(engine: Engine, elo: number, power: Power, history: GameHistory): void {
  const ms = PONDER_MS[power];
  const guess = expectedReply.get(engine);
  if (!isCheatLevel(elo) || !ms || !guess) return;
  const c = new Chess(history.startFen);
  try {
    for (const u of [...history.moves, guess]) c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
  } catch {
    return;
  }
  if (c.isGameOver()) return;
  const next = { startFen: history.startFen, moves: [...history.moves, guess] };
  const result = engine.search(c.fen(), { history: next, multipv: 1, movetime: ms });
  result.catch(() => undefined);
  pondering.set(engine, { key: gameKey(next), since: performance.now(), result });
}

/** Transposition table size: bigger for the full engine, but careful on low-memory devices. */
function hashMb(god: boolean, power: Power): number {
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  if (!god) return 128;
  if (mem !== undefined && mem < 4) return 64;
  if (mem !== undefined && mem < 8) return 128;
  return power === "max" ? 512 : 256;
}

/** Position identity for repetitions: everything but the move counters. */
const posKey = (fen: string) => fen.split(" ").slice(0, 4).join(" ");

/** Positions that have already occurred in this game. */
function seenPositions(history?: GameHistory): Set<string> {
  const seen = new Set<string>();
  if (!history) return seen;
  const c = new Chess(history.startFen);
  seen.add(posKey(c.fen()));
  for (const u of history.moves) {
    c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    seen.add(posKey(c.fen()));
  }
  return seen;
}

/** How much worse (centipawns) a move may be if it keeps the game alive instead of drawing on the spot. */
const DRAW_AVERSION = 15;

/**
 * Best move with an aversion to draws. Stockfish 19 has no "contempt" option: at 0.00 it is happy to
 * repeat moves. So only when its choice repeats a position or draws outright, look for a playable
 * alternative. (Steering away from trades as well was tried: it lost so much strength that the bot
 * drew five times as often.)
 */
async function strongestMove(engine: Engine, chess: Chess, budget: number, history?: GameHistory, hit?: PonderJob): Promise<string> {
  const fen = chess.fen();
  const legal = chess.moves({ verbose: true });
  const started = performance.now();
  let stopped = false;
  let lastBest = "";
  let stableSince = 0;
  const halt = () => {
    if (stopped) return;
    stopped = true;
    engine.stop();
  };
  const think = () => engine.search(fen, {
    history,
    multipv: 1,
    movetime: budget,
    onInfo: ([best]) => {
      if (!best) return;
      if (best.pv[0] !== lastBest) {
        lastBest = best.pv[0];
        stableSince = best.depth;
      }
      // A short forced mate, searched well past its length: nothing left to think about.
      if (best.mate !== undefined) {
        if (best.mate > 0 && best.depth >= best.mate * 2 + 8) halt();
        return;
      }
      // The same move for many depths in a clearly decided position: no point in waiting.
      const spent = performance.now() - started;
      if (spent > budget * 0.35 && best.depth >= 18 && best.depth - stableSince >= 8 && Math.abs(best.cp ?? 0) > 250) halt();
    },
  });
  let res: SearchResult;
  if (hit) {
    // The opponent's thinking time already counts towards this move.
    const left = budget - (started - hit.since);
    if (left > 0) await Promise.race([hit.result, new Promise((r) => setTimeout(r, left))]);
    engine.stop();
    res = await hit.result;
    if (!res.bestmove) res = await think();
  } else res = await think();
  const main = res.lines[0];
  const best = res.bestmove ?? legal[0].from + legal[0].to + (legal[0].promotion ?? "");
  expectedReply.delete(engine);
  if (main?.pv[0] === best && main.pv[1]) expectedReply.set(engine, main.pv[1]);
  if (!main || main.mate !== undefined || Math.abs(main.cp ?? 0) > 60) return best;

  const seen = seenPositions(history);
  const alive = legal.filter((m) => !seen.has(posKey(m.after)) && !new Chess(m.after).isDraw()).map((m) => m.from + m.to + (m.promotion ?? ""));
  if (alive.includes(best) || !alive.length) return best;
  const alt = await engine.search(fen, { history, multipv: 1, movetime: Math.max(15, Math.round(budget * 0.6)), searchmoves: alive });
  const line = alt.lines[0];
  if (!alt.bestmove || !line || choiceScore(line) < -DRAW_AVERSION) return best;
  expectedReply.delete(engine);
  if (line.pv[1]) expectedReply.set(engine, line.pv[1]);
  return alt.bestmove;
}

export async function chooseBotMove(engine: Engine, fen: string, elo: number, ctx: BotContext = {}): Promise<string> {
  const job = pondering.get(engine);
  pondering.delete(engine);
  const hit = job && ctx.history && job.key === gameKey(ctx.history) ? job : undefined;
  if (job && !hit) engine.stop();
  const chess = new Chess(fen);
  const legal = chess.moves({ verbose: true });
  if (legal.length === 0) throw new Error("No legal moves");
  const toUci = (m: (typeof legal)[number]) => m.from + m.to + (m.promotion ?? "");
  if (legal.length === 1) {
    if (hit) engine.stop();
    expectedReply.delete(engine);
    return toUci(legal[0]);
  }
  const { history } = ctx;

  if (isCheatLevel(elo)) {
    const god = isGodLevel(elo) && engine.full;
    const power = ctx.power ?? "strong";
    const think = THINK_MS[power][god ? "god" : "cheat"];
    const c = ctx.clock;
    const budget = c ? moveBudget(c[chess.turn()], c.inc, think) : think;
    if (!hit) {
      await engine.setOption("UCI_LimitStrength", false);
      await engine.setOption("Threads", threadsFor(power));
      await engine.setOption("Hash", hashMb(god, power));
    }
    return strongestMove(engine, chess, budget, history, hit);
  }

  await engine.setOption("Threads", 1);
  if (elo >= SF_MIN_ELO) {
    const full = elo >= SF_MAX_ELO;
    await engine.setOption("UCI_LimitStrength", !full);
    if (!full) await engine.setOption("UCI_Elo", clamp(Math.round(elo), 1320, SF_MAX_ELO));
    // Stronger bots think a little longer, but never at the expense of the clock.
    const think = Math.round(clamp(150 + (elo - 1350) * 0.4, 200, 900));
    const c = ctx.clock;
    const movetime = c ? moveBudget(c[chess.turn()], c.inc, think) : think;
    if (full) return strongestMove(engine, chess, movetime, history);
    const res = await engine.search(fen, { history, movetime, multipv: 1 });
    return res.bestmove ?? toUci(legal[0]);
  }

  await engine.setOption("UCI_LimitStrength", false);
  const weakness = 1 - clamp(elo, 100, SF_MIN_ELO) / SF_MIN_ELO; // 0 (strong) .. ~0.93 (weakest)

  const depth = Math.round(clamp(2 + elo / 250, 2, 8));
  let res = await engine.search(fen, { history, depth, multipv: Math.min(6, legal.length) });
  // With a big edge, look deeper so even weak bots can actually convert (find the mating net).
  const first = res.lines[0];
  if (first && depth < 12 && (first.mate !== undefined ? first.mate > 0 : (first.cp ?? 0) > 500)) {
    res = await engine.search(fen, { history, depth: 12, multipv: Math.min(6, legal.length) });
  }
  const cands = res.lines.filter((l) => l.pv.length > 0);
  if (!cands.length) return res.bestmove ?? toUci(legal[0]);

  // Mate in one is almost never missed; while mating, random blunders get much rarer.
  if (cands[0].mate === 1 && Math.random() < mateInOneChance(elo)) return cands[0].pv[0];
  const mating = cands[0].mate !== undefined && cands[0].mate > 0;

  // Pure random move ("blunder") chance: ~26% at 250, ~10% at 800, ~0 near 1350.
  const blunderChance = 0.35 * Math.pow(weakness, 1.5) * (mating ? 0.2 : 1);
  if (Math.random() < blunderChance) {
    return toUci(legal[Math.floor(Math.random() * legal.length)]);
  }

  // Softmax over centipawn scores; temperature in centipawns.
  const T = 35 + weakness * 320;
  const scores = cands.map((l) => choiceScore(l));
  const max = Math.max(...scores);
  const weights = scores.map((s) => Math.exp((s - max) / T));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  for (let i = 0; i < cands.length; i++) {
    r -= weights[i];
    if (r <= 0) return cands[i].pv[0];
  }
  return cands[0].pv[0];
}
