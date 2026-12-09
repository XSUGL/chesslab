import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Chess, type Square } from "chess.js";
import { ArrowRight, Check, Eye, Lightbulb, RotateCcw, X } from "lucide-react";
import { Board } from "../components/Board";
import type { Engine } from "../engine/engine";
import { evaluatePosition, uciToSan } from "../lib/analysis";
import { playSound, soundForSan } from "../lib/game";
import { BLUE, GREEN, RED, Rich, ruSan, toArrows, toMarks } from "./Rich";
import { THEME_NAMES } from "./puzzles";
import type { Exercise, MoveTask, Puzzle, QuizTask, SquareTask, TargetsTask } from "./types";

type Props = {
  exercise: Exercise;
  /** learn: hints, retries and refutations; exam: one attempt. */
  mode: "learn" | "exam";
  engine: RefObject<Engine | null>;
  /** Called once, when the first attempt is decided. */
  onResult: (ok: boolean) => void;
  onNext: () => void;
  header: React.ReactNode;
};

type Verdict = { ok: boolean; title: string; text?: string };

const split = (u: string) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
const play = (fen: string, uci: string) => {
  const c = new Chess(fen);
  const m = c.move(split(uci));
  return { fen: c.fen(), san: m.san, chess: c };
};

/** Shared frame: prompt above the board, feedback next to it (below it on phones). */
function Frame({ header, prompt, board, verdict, children, onNext }: {
  header: React.ReactNode;
  prompt: React.ReactNode;
  board: React.ReactNode;
  verdict: Verdict | null;
  children?: React.ReactNode;
  /** Shown once the exercise is finished. */
  onNext?: () => void;
}) {
  // Enter continues; focusing the button instead would scroll the page on phones.
  useEffect(() => {
    if (!onNext) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) onNext();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onNext]);
  return (
    <div className="page learn-run">
      <div className="board-col">
        {header}
        <div className="task-prompt">{prompt}</div>
        {board}
      </div>
      <div className="panel">
        {verdict && (
          <div className={"verdict " + (verdict.ok ? "good" : "bad")} role="status">
            <span className="verdict-ico">{verdict.ok ? <Check size={20} /> : <X size={20} />}</span>
            <div>
              <b>{verdict.title}</b>
              {verdict.text && <p><Rich text={verdict.text} /></p>}
            </div>
          </div>
        )}
        {children}
        {onNext && (
          <button className="btn primary big" onClick={onNext}>
            Дальше <ArrowRight size={18} />
          </button>
        )}
      </div>
    </div>
  );
}

export function ExerciseView(props: Props) {
  const { exercise } = props;
  if (exercise.type === "puzzle") {
    const p = exercise.puzzle;
    return <MoveExercise {...props} fen={p.fen} puzzle={p} />;
  }
  const t = exercise.task;
  switch (t.kind) {
    case "move": return <MoveExercise {...props} fen={t.fen} task={t} />;
    case "quiz": return <Quiz {...props} task={t} />;
    case "square":
    case "targets": return <Squares {...props} task={t} />;
  }
}

/* ---------- find the move / play the combination ---------- */
function MoveExercise({ fen: startFen, task, puzzle, mode, engine, onResult, onNext, header }: Props & { fen: string; task?: MoveTask; puzzle?: Puzzle }) {
  const side = useMemo(() => new Chess(startFen).turn(), [startFen]);
  const [fen, setFen] = useState(startFen);
  const [step, setStep] = useState(0);
  const [last, setLast] = useState<string | null>(puzzle?.last ?? null);
  const [state, setState] = useState<"play" | "wait" | "wrong" | "done">("play");
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [hint, setHint] = useState(0);
  const [reply, setReply] = useState<string | null>(null);
  const decided = useRef(false);
  const attempt = useRef(0);
  const timers = useRef<number[]>([]);
  useEffect(() => {
    const list = timers.current;
    return () => list.forEach(clearTimeout);
  }, []);
  const later = (fn: () => void, ms: number) => timers.current.push(window.setTimeout(fn, ms));

  /** A correct move at this point of the line. */
  const expected = puzzle ? puzzle.moves[step] : task!.accept === "mate" ? matesIn1(fen)[0] : task!.accept[0];
  const why = puzzle
    ? `Приёмы: ${puzzle.themes.map((t) => THEME_NAMES[t]).filter(Boolean).join(", ")}. Сложность ${puzzle.rating}.`
    : task!.why;

  const decide = (ok: boolean) => {
    if (decided.current) return;
    decided.current = true;
    onResult(ok);
  };
  const finish = (solved: boolean, title: string) => {
    decide(solved);
    setState("done");
    setVerdict({ ok: solved, title, text: why });
  };

  /** Play the rest of the solution on the board. */
  const showSolution = (from: string, at: number, title: string) => {
    decide(false);
    attempt.current++;
    setReply(null);
    setState("wait");
    const line = puzzle ? puzzle.moves.slice(at) : [task!.accept === "mate" ? matesIn1(from)[0] : task!.accept[0]];
    let f = from;
    setFen(f);
    line.forEach((u, i) =>
      later(() => {
        const r = play(f, u);
        f = r.fen;
        setFen(f);
        setLast(u);
        soundForSan(r.san);
        if (i === line.length - 1) finish(false, title);
      }, 500 + i * 900),
    );
  };

  const onMove = (from: string, to: string, promotion?: string): boolean => {
    if (state !== "play") return false;
    const uci = from + to + (promotion ?? "");
    let r: ReturnType<typeof play>;
    try {
      r = play(fen, uci);
    } catch {
      return false;
    }
    const right = r.chess.isCheckmate() && (puzzle || task!.accept === "mate") ? true
      : puzzle ? uci === puzzle.moves[step]
      : task!.accept !== "mate" && task!.accept.includes(uci);
    const before = fen;
    setFen(r.fen);
    setLast(uci);
    setHint(0);
    soundForSan(r.san);
    if (right) {
      const next = puzzle?.moves[step + 1];
      if (!next || r.chess.isGameOver()) {
        finish(true, decided.current ? "Верно, но не с первого раза" : "Верно!");
        return true;
      }
      setVerdict({ ok: true, title: "Верно, продолжайте" });
      setState("wait");
      later(() => {
        const o = play(r.fen, next);
        setFen(o.fen);
        setLast(next);
        soundForSan(o.san);
        setStep(step + 2);
        setState("play");
      }, 550);
      return true;
    }
    if (mode === "exam") {
      setVerdict({ ok: false, title: `${ruSan(r.san)} — неверно`, text: "Правильное решение на доске." });
      setState("wait");
      later(() => showSolution(before, step, `Неверно: ${ruSan(r.san)}`), 900);
      return true;
    }
    decide(false);
    setState("wrong");
    setVerdict({ ok: false, title: `${ruSan(r.san)} — не то`, text: task?.rule || r.chess.isGameOver() ? undefined : "Смотрю, чем ответит соперник…" });
    // Explain the mistake with the opponent's best reply instead of a bare "wrong".
    const eng = engine.current;
    if (eng && !task?.rule && !r.chess.isGameOver()) {
      const id = ++attempt.current;
      eng.stop();
      evaluatePosition(eng, r.fen, 13).then((e) => {
        if (!e.bestmove || id !== attempt.current) return;
        const cp = side === "w" ? e.cp : -e.cp;
        const san = ruSan(uciToSan(r.fen, e.bestmove) ?? "");
        setReply(e.bestmove);
        setVerdict((v) => v && !v.ok ? {
          ...v,
          text: cp >= 200 ? `Ход неплохой, но есть заметно сильнее. Ответ соперника: **${san}**.`
            : cp > -150 ? `Соперник ответит **${san}** и преимущества уже нет.`
            : `Соперник ответит **${san}**, и вам станет плохо.`,
        } : v);
      }).catch(() => undefined);
    }
    return true;
  };

  /** The position before the wrong move. */
  const baseFen = () => (puzzle ? puzzle.moves.slice(0, step) : []).reduce((f, u) => play(f, u).fen, startFen);
  const retry = () => {
    engine.current?.stop();
    attempt.current++;
    setFen(baseFen());
    setLast(step ? puzzle!.moves[step - 1] : puzzle?.last ?? null);
    setReply(null);
    setVerdict(null);
    setState("play");
  };

  return (
    <Frame
      header={header}
      prompt={
        <>
          <span className={"side-dot " + side} /> {task ? <Rich text={task.text} /> : <>Найдите лучший ход за <b>{side === "w" ? "белых" : "чёрных"}</b></>}
        </>
      }
      board={
        <Board
          id="learn"
          fen={fen}
          orientation={side === "w" ? "white" : "black"}
          movable={state === "play" ? side : "none"}
          onMove={onMove}
          lastMove={last ? { from: last.slice(0, 2), to: last.slice(2, 4) } : null}
          highlights={hint === 1 ? toMarks([expected.slice(0, 2)], BLUE) : undefined}
          arrows={
            reply ? [{ startSquare: reply.slice(0, 2), endSquare: reply.slice(2, 4), color: RED }]
              : hint === 2 ? [{ startSquare: expected.slice(0, 2), endSquare: expected.slice(2, 4), color: BLUE }] : []
          }
        />
      }
      verdict={verdict}
      onNext={state === "done" ? onNext : undefined}
    >
      {state === "wrong" && (
        <div className="row">
          <button className="btn primary" onClick={retry}><RotateCcw size={16} /> Попробовать ещё</button>
          <button className="btn" onClick={() => showSolution(baseFen(), step, "Вот решение")}><Eye size={16} /> Показать решение</button>
        </div>
      )}
      {state === "play" && mode === "learn" && (
        <div className="row">
          <button
            className="btn"
            onClick={() => {
              decide(false); // a hinted solution doesn't count as solved
              setHint((h) => Math.min(2, h + 1));
            }}
          >
            <Lightbulb size={16} /> {hint === 0 ? "Подсказка" : "Показать ход"}
          </button>
        </div>
      )}
      {state === "play" && !verdict && (
        <p className="muted small">
          {task ? "Сделайте ход на доске." : "Сначала проверьте шахи, потом взятия, потом угрозы. Может понадобиться несколько ходов подряд."}
        </p>
      )}
    </Frame>
  );
}

function matesIn1(fen: string): string[] {
  return new Chess(fen).moves({ verbose: true }).filter((m) => m.san.endsWith("#")).map((m) => m.lan);
}

/* ---------- choose an answer ---------- */
function Quiz({ task, onResult, onNext, header }: Props & { task: QuizTask }) {
  const [picked, setPicked] = useState<number | null>(null);
  const done = picked !== null;
  const ok = picked === task.correct;
  const orientation = task.fen && new Chess(task.fen).turn() === "b" ? "black" : "white";
  const answers = (
    <div className="answers">
      {task.options.map((o, i) => (
        <button
          key={o}
          className={"answer" + (done && i === task.correct ? " right" : "") + (done && i === picked && !ok ? " wrong" : "")}
          disabled={done}
          onClick={() => {
            setPicked(i);
            playSound(i === task.correct ? "move" : "check");
            onResult(i === task.correct);
          }}
        >
          <span className="answer-n">{i + 1}</span> {o}
          {done && i === task.correct && <Check size={18} />}
          {done && i === picked && !ok && <X size={18} />}
        </button>
      ))}
    </div>
  );
  return (
    <Frame
      header={header}
      prompt={<Rich text={task.text} />}
      board={task.fen
        ? <Board id="learn" fen={task.fen} orientation={orientation} movable="none" arrows={toArrows(task.arrows)} highlights={toMarks(task.marks)} />
        : answers}
      verdict={done ? { ok, title: ok ? "Верно!" : "Неверно", text: task.why } : null}
      onNext={done ? onNext : undefined}
    >
      {task.fen && answers}
      {!task.fen && !done && <p className="muted small">Выберите один ответ.</p>}
    </Frame>
  );
}

/* ---------- click squares ---------- */
function Squares({ task, mode, onResult, onNext, header }: Props & { task: SquareTask | TargetsTask }) {
  const answer = useMemo(
    () => (task.kind === "square" ? [task.square] : [...new Set(new Chess(task.fen).moves({ square: task.from as Square, verbose: true }).map((m) => m.to as string))]),
    [task],
  );
  const [picked, setPicked] = useState<string[]>([]);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [done, setDone] = useState(false);
  const decided = useRef(false);

  const check = (sel: string[]) => {
    const extra = sel.filter((s) => !answer.includes(s)).length;
    const missing = answer.filter((s) => !sel.includes(s)).length;
    const ok = !extra && !missing;
    const first = !decided.current;
    if (first) {
      decided.current = true;
      onResult(ok);
    }
    playSound(ok ? "move" : "check");
    if (ok || mode === "exam") {
      setDone(true);
      setVerdict({ ok, title: ok ? (first ? "Верно!" : "Верно, но не с первого раза") : "Неверно", text: task.why });
    } else if (task.kind === "square") {
      setVerdict({ ok: false, title: `Это ${sel[0]}`, text: "Сначала найдите букву внизу, потом цифру сбоку." });
      setPicked([]);
    } else {
      setVerdict({
        ok: false,
        title: "Пока не всё верно",
        text: [missing && `Не хватает полей: ${missing}`, extra && `Лишних полей: ${extra}`].filter(Boolean).join(". ") + ".",
      });
    }
  };

  const highlights = done
    ? { ...toMarks(answer, GREEN), ...toMarks(picked.filter((s) => !answer.includes(s)), RED) }
    : toMarks(picked, BLUE);

  return (
    <Frame
      header={header}
      prompt={<Rich text={task.text} />}
      board={
        <Board
          id="learn"
          fen={task.fen}
          orientation="white"
          movable="none"
          highlights={highlights}
          onSquare={(s) => {
            if (done) return;
            if (task.kind === "square") {
              setPicked([s]);
              check([s]);
            } else if (s !== task.from) {
              setVerdict(null);
              setPicked((p) => (p.includes(s) ? p.filter((x) => x !== s) : [...p, s]));
            }
          }}
        />
      }
      verdict={verdict}
      onNext={done ? onNext : undefined}
    >
      {!done && task.kind === "targets" && (
        <>
          <p className="muted small">Нажимайте на поля, чтобы отметить их. Отмечено: {picked.length}.</p>
          <div className="row">
            <button className="btn primary" disabled={!picked.length} onClick={() => check(picked)}><Check size={16} /> Проверить</button>
            {decided.current && (
              <button className="btn" onClick={() => { setPicked(answer); setDone(true); setVerdict({ ok: false, title: "Правильный ответ", text: task.why }); }}>
                <Eye size={16} /> Показать ответ
              </button>
            )}
          </div>
        </>
      )}
      {!done && task.kind === "square" && !verdict && <p className="muted small">Нажмите на поле на доске.</p>}
    </Frame>
  );
}
