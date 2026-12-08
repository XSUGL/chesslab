import { Chess } from "chess.js";
import { Engine, choiceScore, mateInOneChance, maxThreads } from "./engine";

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
  blurb: "Зона чита: Stockfish на всех ядрах процессора, думает до 5 секунд. Обыграть почти невозможно",
};
export const isCheatLevel = (elo: number) => elo >= CHEAT_ELO;

export function levelFor(elo: number): BotLevel {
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
export interface BotClock {
  /** Bot's remaining time, ms (null = no clock). */
  timeLeftMs: number | null;
  /** Increment per move, ms. */
  incMs: number;
}

/** Thinking time for the cheat bot: generous without a clock, careful with one. */
function cheatMovetime(clock?: BotClock): number {
  if (!clock || clock.timeLeftMs === null) return 5000;
  return Math.round(clamp(clock.timeLeftMs / 28 + clock.incMs * 0.8, 150, 6000));
}

export async function chooseBotMove(engine: Engine, fen: string, elo: number, clock?: BotClock): Promise<string> {
  const chess = new Chess(fen);
  const legal = chess.moves({ verbose: true });
  if (legal.length === 0) throw new Error("No legal moves");
  const toUci = (m: (typeof legal)[number]) => m.from + m.to + (m.promotion ?? "");
  if (legal.length === 1) return toUci(legal[0]);

  if (isCheatLevel(elo)) {
    // Cheat zone: every spare core, a big hash table and real thinking time.
    await engine.setOption("UCI_LimitStrength", false);
    await engine.setOption("Threads", maxThreads());
    await engine.setOption("Hash", 128);
    const res = await engine.search(fen, { movetime: cheatMovetime(clock), multipv: 1 });
    return res.bestmove ?? toUci(legal[0]);
  }

  await engine.setOption("Threads", 1);
  if (elo >= SF_MIN_ELO) {
    const full = elo >= SF_MAX_ELO;
    await engine.setOption("UCI_LimitStrength", !full);
    if (!full) await engine.setOption("UCI_Elo", clamp(Math.round(elo), 1320, SF_MAX_ELO));
    // Stronger bots think a little longer.
    const movetime = Math.round(clamp(200 + (elo - 1350) * 0.6, 250, 1500));
    const res = await engine.search(fen, { movetime, multipv: 1 });
    return res.bestmove ?? toUci(legal[0]);
  }

  await engine.setOption("UCI_LimitStrength", false);
  const weakness = 1 - clamp(elo, 100, SF_MIN_ELO) / SF_MIN_ELO; // 0 (strong) .. ~0.93 (weakest)

  const depth = Math.round(clamp(2 + elo / 250, 2, 8));
  let res = await engine.search(fen, { depth, multipv: Math.min(6, legal.length) });
  // With a big edge, look deeper so even weak bots can actually convert (find the mating net).
  const first = res.lines[0];
  if (first && depth < 12 && (first.mate !== undefined ? first.mate > 0 : (first.cp ?? 0) > 500)) {
    res = await engine.search(fen, { depth: 12, multipv: Math.min(6, legal.length) });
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
