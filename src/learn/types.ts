// Data model of the course. Content lives in course.ts, puzzles in puzzles.json.

/** A page of theory: text next to a board. */
export type Slide = {
  text: string;
  fen: string;
  /** "e2e4" draws a green arrow, "!e2e4" a red one. */
  arrows?: string[];
  /** Highlighted squares. */
  marks?: string[];
  /** Show a real puzzle of this theme instead of `fen`, stepping through its solution. */
  example?: string;
};

/** Click one named square. */
export type SquareTask = { kind: "square"; text: string; fen: string; square: string; why?: string };
/** Mark every square the piece on `from` can move to (the answer is computed from the rules). */
export type TargetsTask = { kind: "targets"; text: string; fen: string; from: string; why?: string };
/** Find a move. `accept`: list of UCI moves, or "mate" for any checkmate. */
export type MoveTask = {
  kind: "move";
  text: string;
  fen: string;
  accept: string[] | "mate";
  why: string;
  /** The task is about a rule, not about the best move, so scripts/check-course.mjs doesn't ask the engine. */
  rule?: boolean;
};
export type QuizTask = { kind: "quiz"; text: string; options: string[]; correct: number; why: string; fen?: string; marks?: string[]; arrows?: string[] };
export type Task = SquareTask | TargetsTask | MoveTask | QuizTask;

export type Puzzle = {
  id: string;
  /** Position with the solver to move. */
  fen: string;
  /** Opponent's last move (highlighted). */
  last: string;
  /** Solver's move, reply, solver's move, … */
  moves: string[];
  rating: number;
  themes: string[];
};

/** Play a position out against the engine. */
export type Practice = {
  text: string;
  fen: string;
  side: "w" | "b";
  /** win: checkmate; promote: safely get a queen or rook; draw: hold the position. */
  goal: "win" | "promote" | "draw";
};

export type Lesson = {
  id: string;
  title: string;
  goal: string;
  slides: Slide[];
  tasks?: Task[];
  /** Rated puzzles picked by theme and rating band. */
  puzzles?: { themes: string[]; min: number; max: number; count: number };
  practice?: Practice;
};

export type Stage = {
  id: string;
  title: string;
  elo: string;
  /** Bot level to play after this stage. */
  bot: number;
  summary: string;
  lessons: Lesson[];
  /** Rating band of the puzzles in the stage exam (none = only tasks). */
  exam: { puzzles: number; min: number; max: number };
};

export type Exercise =
  | { key: string; type: "task"; task: Task }
  | { key: string; type: "puzzle"; puzzle: Puzzle };
