// Puzzle pool (Lichess puzzle database, CC0), loaded only when the learning section needs it.
import { STAGES } from "./course";
import type { Exercise, Lesson, Puzzle, Stage } from "./types";
import { getProgress } from "./progress";

type Row = [id: string, fen: string, last: string, moves: string, rating: number, themes: string];
let pool: Promise<Puzzle[]> | null = null;

export function loadPuzzles(): Promise<Puzzle[]> {
  pool ??= import("./puzzles.json").then((m) =>
    (m.default as unknown as Row[]).map(([id, fen, last, moves, rating, themes]) => ({
      id, fen, last, moves: moves.split(" "), rating, themes: themes.split(" "),
    })),
  );
  pool.catch(() => (pool = null));
  return pool;
}

export const THEME_NAMES: Record<string, string> = {
  mateIn1: "мат в 1 ход", mateIn2: "мат в 2 хода", mateIn3: "мат в 3 хода", mateIn4: "мат в 4 хода", hangingPiece: "висящая фигура",
  fork: "вилка", pin: "связка", skewer: "сквозной удар", discoveredAttack: "открытое нападение", backRankMate: "слабая последняя горизонталь",
  deflection: "отвлечение", attraction: "завлечение", capturingDefender: "уничтожение защитника", trappedPiece: "ловля фигуры",
  doubleCheck: "двойной шах", intermezzo: "промежуточный ход", xRayAttack: "рентген", pawnEndgame: "пешечное окончание",
  rookEndgame: "ладейное окончание", queenEndgame: "ферзевое окончание", bishopEndgame: "слоновое окончание", knightEndgame: "коневое окончание",
  promotion: "превращение", defensiveMove: "защита", quietMove: "тихий ход", interference: "перекрытие", clearance: "освобождение",
  zugzwang: "цугцванг", sacrifice: "жертва", kingsideAttack: "атака на короля", smotheredMate: "спёртый мат", exposedKing: "открытый король",
  veryLong: "длинный вариант",
};

export function shuffle<T>(list: T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Pick puzzles in a band: unseen first, easiest to hardest. */
export function pickPuzzles(all: Puzzle[], q: { themes?: string[]; min: number; max: number; count: number }, skip = new Set<string>()): Puzzle[] {
  const seen = getProgress().seen;
  const fits = (p: Puzzle) => !skip.has(p.id) && (!q.themes || q.themes.some((t) => p.themes.includes(t)));
  let cand = all.filter((p) => fits(p) && p.rating >= q.min && p.rating <= q.max);
  if (cand.length < q.count) {
    // Band too narrow for this theme: take the closest ones.
    const mid = (q.min + Math.min(q.max, 2600)) / 2;
    cand = all.filter(fits).sort((a, b) => Math.abs(a.rating - mid) - Math.abs(b.rating - mid)).slice(0, q.count * 2);
  }
  const fresh = shuffle(cand.filter((p) => !(p.id in seen)));
  const old = shuffle(cand.filter((p) => p.id in seen)).sort((a, b) => Number(seen[a.id]) - Number(seen[b.id]));
  return [...fresh, ...old].slice(0, q.count).sort((a, b) => a.rating - b.rating);
}

/** The puzzle used as a worked example for a theme in a lesson (never asked as an exercise there). */
export function examplePuzzle(all: Puzzle[], theme: string, lesson: Lesson): Puzzle | undefined {
  const list = all.filter((p) => p.themes.includes(theme));
  const min = lesson.puzzles?.min ?? 0;
  return list.find((p) => p.rating >= min) ?? list.at(-1);
}

const taskKey = (lesson: string, i: number) => `t:${lesson}:${i}`;
const puzzleExercise = (p: Puzzle): Exercise => ({ key: `p:${p.id}`, type: "puzzle", puzzle: p });
const taskExercises = (l: Lesson): Exercise[] => (l.tasks ?? []).map((task, i) => ({ key: taskKey(l.id, i), type: "task", task }));

export function lessonExercises(all: Puzzle[], lesson: Lesson): Exercise[] {
  const shown = new Set(lesson.slides.map((s) => s.example && examplePuzzle(all, s.example, lesson)?.id).filter((x): x is string => !!x));
  return [...taskExercises(lesson), ...(lesson.puzzles ? pickPuzzles(all, lesson.puzzles, shown).map(puzzleExercise) : [])];
}

export const EXAM_SIZE = 12;
export function examExercises(all: Puzzle[], stage: Stage): Exercise[] {
  const themes = [...new Set(stage.lessons.flatMap((l) => l.puzzles?.themes ?? []))];
  const puzzles = stage.exam.puzzles ? pickPuzzles(all, { themes, min: stage.exam.min, max: stage.exam.max, count: stage.exam.puzzles }) : [];
  const tasks = shuffle(stage.lessons.flatMap(taskExercises)).slice(0, EXAM_SIZE - puzzles.length);
  return [...tasks, ...puzzles.map(puzzleExercise)];
}

export function exerciseByKey(all: Puzzle[], key: string): Exercise | null {
  if (key.startsWith("p:")) {
    const p = all.find((x) => x.id === key.slice(2));
    return p ? puzzleExercise(p) : null;
  }
  const [, lesson, i] = key.split(":");
  const l = STAGES.flatMap((s) => s.lessons).find((x) => x.id === lesson);
  return l?.tasks?.[Number(i)] ? { key, type: "task", task: l.tasks[Number(i)] } : null;
}

/** An unseen puzzle close to the given rating (placement test and free training). */
export function nextPuzzle(all: Puzzle[], rating: number, skip: Set<string>, theme?: string): Exercise | null {
  const seen = getProgress().seen;
  const list = all
    .filter((p) => !skip.has(p.id) && (!theme || p.themes.includes(theme)))
    .map((p) => ({ p, d: Math.abs(p.rating - rating) + (p.id in seen ? 500 : 0) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 8);
  return list.length ? puzzleExercise(list[Math.floor(Math.random() * list.length)].p) : null;
}

/** Puzzle ratings run higher than game ratings, so the bands are shifted relative to the stages. */
export function stageForRating(r: number): number {
  const bounds = [650, 900, 1200, 1500, 1800, 2150];
  const i = bounds.findIndex((b) => r < b);
  return i < 0 ? STAGES.length - 1 : i;
}
