// Learning progress, kept in localStorage: finished lessons, exams, training rating, mistakes to repeat.
import { useSyncExternalStore } from "react";

export type Progress = {
  /** Highest open stage (index). */
  unlocked: number;
  placed: boolean;
  /** lesson id -> best first-try score, % */
  lessons: Record<string, number>;
  /** stage id -> best exam score, % */
  exams: Record<string, number>;
  rating: number;
  rated: number;
  /** puzzle id -> solved at first try last time */
  seen: Record<string, boolean>;
  /** exercise key -> when to repeat it and how many times it was repeated correctly */
  mistakes: Record<string, { due: number; box: number }>;
  /** Days with at least one exercise, YYYY-MM-DD */
  days: string[];
};

const KEY = "chessbot.learn.v1";
const EMPTY: Progress = { unlocked: 0, placed: false, lessons: {}, exams: {}, rating: 800, rated: 0, seen: {}, mistakes: {}, days: [] };
const DAY = 24 * 3600 * 1000;
/** Spaced repetition: after 1, 3, 7 and 21 days; then the mistake is considered fixed. */
const INTERVALS = [1, 3, 7, 21];
export const PASS = 80;
export const LESSON_PASS = 70;

let cache = load();
const listeners = new Set<() => void>();

function load(): Progress {
  try {
    return { ...EMPTY, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
  } catch {
    return EMPTY;
  }
}

function update(patch: Partial<Progress>) {
  cache = { ...cache, ...patch };
  localStorage.setItem(KEY, JSON.stringify(cache));
  for (const l of listeners) l();
}

export const getProgress = () => cache;
export function useProgress(): Progress {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => cache,
  );
}

const dayKey = (t: number) => new Date(t).toLocaleDateString("sv");

/** Record the first attempt at an exercise. Ratings change only for puzzles not seen before. */
export function recordAttempt(key: string, ok: boolean, puzzle?: { id: string; rating: number }) {
  const patch: Partial<Progress> = {};
  const today = dayKey(Date.now());
  if (!cache.days.includes(today)) patch.days = [...cache.days, today].slice(-400);

  const prev = cache.mistakes[key];
  if (!ok) patch.mistakes = { ...cache.mistakes, [key]: { due: Date.now() + INTERVALS[0] * DAY, box: 0 } };
  else if (prev && prev.due <= Date.now()) {
    const mistakes = { ...cache.mistakes };
    if (prev.box + 1 >= INTERVALS.length) delete mistakes[key];
    else mistakes[key] = { due: Date.now() + INTERVALS[prev.box + 1] * DAY, box: prev.box + 1 };
    patch.mistakes = mistakes;
  }
  if (puzzle) {
    if (!(puzzle.id in cache.seen)) {
      const expected = 1 / (1 + 10 ** ((puzzle.rating - cache.rating) / 400));
      const k = cache.rated < 20 ? 60 : 28;
      patch.rating = Math.max(100, Math.round(cache.rating + k * ((ok ? 1 : 0) - expected)));
      patch.rated = cache.rated + 1;
    }
    patch.seen = { ...cache.seen, [puzzle.id]: ok };
  }
  update(patch);
}

export function recordLesson(id: string, score: number) {
  update({ lessons: { ...cache.lessons, [id]: Math.max(score, cache.lessons[id] ?? 0) } });
}

export function recordExam(stage: string, index: number, score: number) {
  update({
    exams: { ...cache.exams, [stage]: Math.max(score, cache.exams[stage] ?? 0) },
    unlocked: score >= PASS ? Math.max(cache.unlocked, index + 1) : cache.unlocked,
  });
}

export function finishPlacement(stage: number, rating: number) {
  update({ placed: true, unlocked: Math.max(cache.unlocked, stage), rating: cache.rated < 30 ? rating : cache.rating });
}

export const dueMistakes = (p: Progress, all = false) =>
  Object.entries(p.mistakes)
    .filter(([, m]) => all || m.due <= Date.now())
    .sort((a, b) => a[1].due - b[1].due)
    .map(([key]) => key);

/** Consecutive days of practice up to today (or yesterday, if today hasn't started yet). */
export function streak(p: Progress): number {
  const days = new Set(p.days);
  let t = Date.now();
  if (!days.has(dayKey(t))) t -= DAY;
  let n = 0;
  while (days.has(dayKey(t))) {
    n++;
    t -= DAY;
  }
  return n;
}

export function resetProgress() {
  cache = EMPTY;
  update({});
}
