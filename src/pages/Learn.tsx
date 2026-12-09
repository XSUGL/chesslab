import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Chess } from "chess.js";
import {
  ArrowLeft, ArrowRight, Bot, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Circle, CircleCheck, Dumbbell, GraduationCap, Lock, RotateCcw, Target, X,
} from "lucide-react";
import type { Nav } from "../App";
import { Board } from "../components/Board";
import { Engine } from "../engine/engine";
import { soundForSan } from "../lib/game";
import { plural } from "../lib/plural";
import { STAGES } from "../learn/course";
import { ExerciseView } from "../learn/ExerciseView";
import { PracticeView } from "../learn/PracticeView";
import {
  EXAM_SIZE, THEME_NAMES, examExercises, examplePuzzle, exerciseByKey, lessonExercises, loadPuzzles, nextPuzzle, shuffle, stageForRating,
} from "../learn/puzzles";
import {
  LESSON_PASS, PASS, dueMistakes, finishPlacement, getProgress, recordAttempt, recordExam, recordLesson, resetProgress, streak, useProgress, type Progress,
} from "../learn/progress";
import { Rich, ruSan, toArrows, toMarks } from "../learn/Rich";
import type { Exercise, Lesson, Puzzle, Slide } from "../learn/types";

type Run =
  | { kind: "lesson"; lesson: Lesson }
  | { kind: "exam"; stage: number }
  | { kind: "placement" }
  | { kind: "review" }
  | { kind: "training" };

export function Learn({ nav }: { nav: Nav }) {
  const [pool, setPool] = useState<Puzzle[] | null>(null);
  const [error, setError] = useState(false);
  const [run, setRun] = useState<{ run: Run; n: number } | null>(null);
  const engine = useRef<Engine | null>(null);

  const load = () => {
    setError(false);
    loadPuzzles().then(setPool, () => setError(true));
  };
  useEffect(load, []);
  useEffect(() => {
    return () => {
      engine.current?.terminate();
      engine.current = null;
    };
  }, []);
  // The browser's Back button leaves the lesson, not the whole section.
  useEffect(() => {
    const onPop = () => setRun(null);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const open = (r: Run) => {
    engine.current ??= new Engine();
    if (!run) history.pushState({ learn: true }, "", "#/learn");
    setRun({ run: r, n: Date.now() });
    window.scrollTo({ top: 0 });
  };
  const exit = () => history.back();

  if (!pool) {
    return (
      <div className="page learn">
        {error ? (
          <>
            <div className="error">Не удалось загрузить задачи. Проверьте интернет.</div>
            <div className="row"><button className="btn primary" onClick={load}><RotateCcw size={16} /> Повторить</button></div>
          </>
        ) : <p className="muted">Загружаю задачи…</p>}
      </div>
    );
  }
  if (!run) return <CourseMap open={open} />;
  const common = { pool, engine, exit, open, nav };
  switch (run.run.kind) {
    case "lesson": return <LessonRun key={run.n} {...common} lesson={run.run.lesson} />;
    case "exam": return <ExamRun key={run.n} {...common} stage={run.run.stage} />;
    case "placement": return <PlacementRun key={run.n} {...common} />;
    case "review": return <ReviewRun key={run.n} {...common} />;
    case "training": return <TrainingRun key={run.n} {...common} />;
  }
}

type RunProps = { pool: Puzzle[]; engine: RefObject<Engine | null>; exit: () => void; open: (r: Run) => void; nav: Nav };

const passed = (p: Progress, l: Lesson) => (p.lessons[l.id] ?? -1) >= LESSON_PASS;

/** The first unfinished lesson of the highest open stage, or its exam. */
function nextStep(p: Progress): Run | null {
  for (let i = Math.min(p.unlocked, STAGES.length - 1); i < STAGES.length; i++) {
    const lesson = STAGES[i].lessons.find((l) => !passed(p, l));
    if (lesson) return { kind: "lesson", lesson };
    if ((p.exams[STAGES[i].id] ?? 0) < PASS) return { kind: "exam", stage: i };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Course map                                                          */
/* ------------------------------------------------------------------ */
function CourseMap({ open }: { open: (r: Run) => void }) {
  const p = useProgress();
  const [expanded, setExpanded] = useState<number | null>(Math.min(p.unlocked, STAGES.length - 1));
  const due = dueMistakes(p).length;
  const total = Object.keys(p.mistakes).length;
  const lessons = STAGES.flatMap((s) => s.lessons);
  const next = nextStep(p);
  const fresh = !p.placed && !Object.keys(p.lessons).length && p.unlocked === 0;

  return (
    <div className="page learn">
      <h1>Обучение</h1>

      {fresh ? (
        <div className="learn-next">
          <div>
            <h2>С чего начнём?</h2>
            <p>Не умеете играть — начните с первого урока. Умеете — 12 задач покажут, с какой ступени вам учиться.</p>
          </div>
          <div className="row">
            <button className="btn primary big" onClick={() => open({ kind: "placement" })}><Target size={18} /> Определить уровень</button>
            <button className="btn big" onClick={() => open({ kind: "lesson", lesson: lessons[0] })}>Начать с нуля</button>
          </div>
        </div>
      ) : next ? (
        <div className="learn-next">
          <div>
            <span className="muted small">Дальше по плану</span>
            <h2>{next.kind === "lesson" ? next.lesson.title : next.kind === "exam" ? `Экзамен: ${STAGES[next.stage].title}` : ""}</h2>
            <p>{next.kind === "lesson" ? next.lesson.goal : `${EXAM_SIZE} заданий без подсказок, нужно ${Math.ceil((EXAM_SIZE * PASS) / 100)} верных`}</p>
          </div>
          <button className="btn primary big" onClick={() => open(next)}>Продолжить <ArrowRight size={18} /></button>
        </div>
      ) : (
        <div className="learn-next"><div><h2>Курс пройден</h2><p>Дальше растите в тренировке: задачи подстраиваются под ваш рейтинг.</p></div></div>
      )}

      <div className="stats">
        <div className="stat"><b>{p.rated || p.placed ? p.rating : "—"}</b><span>рейтинг задач</span></div>
        <div className="stat"><b>{lessons.filter((l) => passed(p, l)).length} / {lessons.length}</b><span>уроков пройдено</span></div>
        <div className="stat"><b>{Object.values(p.seen).filter(Boolean).length}</b><span>задач решено</span></div>
        <div className="stat"><b>{streak(p)}</b><span>{plural(streak(p), "день", "дня", "дней").split(" ")[1]} подряд</span></div>
      </div>

      <div className="learn-tools">
        <button className="tool" disabled={!total} onClick={() => open({ kind: "review" })}>
          <RotateCcw size={24} />
          <span>
            <b>Работа над ошибками</b>
            <span className="muted small">
              {due ? `${plural(due, "задание", "задания", "заданий")} пора повторить` : total ? `На сегодня всё, ждут своего дня: ${total}` : "Ошибок пока нет"}
            </span>
          </span>
        </button>
        <button className="tool" onClick={() => open({ kind: "training" })}>
          <Dumbbell size={24} />
          <span><b>Тренировка</b><span className="muted small">Задачи вашей сложности без конца</span></span>
        </button>
      </div>

      {STAGES.map((s, i) => {
        const locked = i > p.unlocked;
        const done = (p.exams[s.id] ?? 0) >= PASS || i < p.unlocked;
        const isOpen = expanded === i;
        const count = s.lessons.filter((l) => passed(p, l)).length;
        return (
          <section key={s.id} className={"stage" + (done ? " passed" : locked ? "" : " open-now")}>
            <button className="stage-head" aria-expanded={isOpen} onClick={() => setExpanded(isOpen ? null : i)}>
              <span className="stage-n">{locked ? <Lock size={17} /> : i + 1}</span>
              <span className="stage-t">
                <b>{s.title} <span className="elo-pill">{s.elo}</span></b>
                <span className="muted small">{s.summary}</span>
              </span>
              <span className="stage-count">{count} / {s.lessons.length}</span>
              {isOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
            </button>
            {isOpen && (
              <div className="stage-body">
                {locked && <div className="note">Откроется после экзамена предыдущей ступени. Экзамен можно сдать сразу, не проходя уроки.</div>}
                {s.lessons.map((l) => {
                  const score = p.lessons[l.id];
                  const ok = passed(p, l);
                  return (
                    <button key={l.id} className={"lesson" + (ok ? " done" : "")} disabled={locked} onClick={() => open({ kind: "lesson", lesson: l })}>
                      {ok ? <CircleCheck size={20} /> : <Circle size={20} />}
                      <span><b>{l.title}</b><span className="muted small">{l.goal}</span></span>
                      {score !== undefined && <span className="score">{score}%</span>}
                    </button>
                  );
                })}
                <button className={"lesson exam" + ((p.exams[s.id] ?? 0) >= PASS ? " done" : "")} disabled={locked} onClick={() => open({ kind: "exam", stage: i })}>
                  <GraduationCap size={20} />
                  <span><b>Экзамен</b><span className="muted small">{EXAM_SIZE} заданий без подсказок, для сдачи {PASS}%</span></span>
                  {p.exams[s.id] !== undefined && <span className="score">{p.exams[s.id]}%</span>}
                </button>
              </div>
            )}
          </section>
        );
      })}

      <p className="muted small">
        Рейтинг задач — не рейтинг партий: обычно он выше на несколько сотен. Задачи взяты из{" "}
        <a href="https://database.lichess.org/#puzzles" target="_blank" rel="noreferrer">открытой базы Lichess</a> (CC0).
        Прогресс хранится в этом браузере.{" "}
        {!fresh && (
          <button className="link" onClick={() => { if (confirm("Стереть весь прогресс обучения? Вернуть его будет нельзя.")) resetProgress(); }}>
            Сбросить прогресс
          </button>
        )}
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Shared parts                                                        */
/* ------------------------------------------------------------------ */
function RunHead({ title, done, total, exit }: { title: string; done: number; total?: number; exit: () => void }) {
  return (
    <div className="run-head">
      <button className="icon-btn" onClick={exit} aria-label="Выйти"><X size={20} /></button>
      <b className="small">{title}</b>
      {total ? <div className="bar"><div style={{ width: `${(done / total) * 100}%` }} /></div> : <span style={{ flex: 1 }} />}
      <span className="count">{total ? `${Math.min(done + 1, total)} / ${total}` : done}</span>
    </div>
  );
}

function Result({ pass, title, score, children }: { pass: boolean; title: string; score?: string; children: ReactNode }) {
  return (
    <div className={"run-result" + (pass ? " pass" : "")}>
      <h1>{title}</h1>
      {score && <div className="big-score">{score}</div>}
      {children}
    </div>
  );
}

const record = (ex: Exercise, ok: boolean) => recordAttempt(ex.key, ok, ex.type === "puzzle" ? ex.puzzle : undefined);

/** Runs a list of exercises; in lessons, the failed ones come back once at the end. */
function Series({ exercises, mode, title, engine, exit, onDone, offset = 0, extra = 0 }: {
  exercises: Exercise[];
  mode: "learn" | "exam";
  title: string;
  engine: RefObject<Engine | null>;
  exit: () => void;
  onDone: (correct: number, total: number) => void;
  /** Progress-bar steps before and after this series. */
  offset?: number;
  extra?: number;
}) {
  const [queue, setQueue] = useState(exercises);
  const [i, setI] = useState(0);
  const correct = useRef(0);
  const ex = queue[i];
  const repeat = i >= exercises.length;
  return (
    <ExerciseView
      key={i}
      exercise={ex}
      mode={mode}
      engine={engine}
      onResult={(ok) => {
        if (repeat) return;
        record(ex, ok);
        if (ok) correct.current++;
        else if (mode === "learn") setQueue((q) => [...q, ex]);
      }}
      onNext={() => {
        if (i + 1 < queue.length) setI(i + 1);
        else onDone(correct.current, exercises.length);
      }}
      header={<RunHead title={repeat ? "Повтор ошибки" : title} done={offset + i} total={offset + queue.length + extra} exit={exit} />}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Lesson: theory → exercises → practice → result                      */
/* ------------------------------------------------------------------ */
function LessonRun({ lesson, pool, engine, exit, open }: RunProps & { lesson: Lesson }) {
  const exercises = useMemo(() => lessonExercises(pool, lesson), [pool, lesson]);
  const [slide, setSlide] = useState(0);
  const [phase, setPhase] = useState<"theory" | "tasks" | "practice" | "done">("theory");
  const [score, setScore] = useState({ correct: 0, total: 0 });
  const slides = lesson.slides.length;
  const all = slides + exercises.length + (lesson.practice ? 1 : 0);

  const finish = (correct: number, total: number) => {
    setScore({ correct, total });
    recordLesson(lesson.id, total ? Math.round((correct / total) * 100) : 100);
    setPhase("done");
    window.scrollTo({ top: 0 });
  };

  if (phase === "theory") {
    return (
      <SlideView
        key={slide}
        slide={lesson.slides[slide]}
        example={lesson.slides[slide].example ? examplePuzzle(pool, lesson.slides[slide].example!, lesson) : undefined}
        header={<RunHead title={lesson.title} done={slide} total={all} exit={exit} />}
        onBack={slide ? () => setSlide(slide - 1) : undefined}
        last={slide === slides - 1}
        onNext={() => {
          if (slide + 1 < slides) setSlide(slide + 1);
          else if (exercises.length) setPhase("tasks");
          else setPhase("practice");
        }}
      />
    );
  }
  if (phase === "tasks") {
    return (
      <Series
        exercises={exercises}
        mode="learn"
        title={lesson.title}
        engine={engine}
        exit={exit}
        offset={slides}
        extra={lesson.practice ? 1 : 0}
        onDone={(correct, total) => {
          if (!lesson.practice) return finish(correct, total);
          setScore({ correct, total });
          setPhase("practice");
        }}
      />
    );
  }
  if (phase === "practice" && lesson.practice) {
    return (
      <PracticeView
        practice={lesson.practice}
        engine={engine}
        header={<RunHead title="Практика с движком" done={all - 1} total={all} exit={exit} />}
        onDone={(ok) => finish(score.correct + (ok ? 1 : 0), score.total + 1)}
      />
    );
  }
  const pct = score.total ? Math.round((score.correct / score.total) * 100) : 100;
  const ok = pct >= LESSON_PASS;
  const next = nextStep(getProgress());
  return (
    <Result pass={ok} title={ok ? "Урок пройден" : "Нужно повторить"} score={`${score.correct} / ${score.total}`}>
      <p>
        {ok
          ? score.correct === score.total ? "Всё верно с первого раза." : "Ошибки вернутся на повторение завтра."
          : `С первого раза решено ${pct}%, для зачёта нужно ${LESSON_PASS}%.${lesson.puzzles ? " В следующий раз задачи будут другие." : ""}`}
      </p>
      <div className="row">
        {ok && next && <button className="btn primary big" onClick={() => open(next)}>{next.kind === "exam" ? "К экзамену" : "Следующий урок"} <ArrowRight size={18} /></button>}
        <button className={"btn big" + (ok ? "" : " primary")} onClick={() => open({ kind: "lesson", lesson })}><RotateCcw size={18} /> Пройти ещё раз</button>
        <button className="btn big" onClick={exit}>К списку</button>
      </div>
    </Result>
  );
}

function SlideView({ slide, example, header, onBack, onNext, last }: {
  slide: Slide;
  example?: Puzzle;
  header: ReactNode;
  onBack?: () => void;
  onNext: () => void;
  last: boolean;
}) {
  const [ply, setPly] = useState(0);
  const line = useMemo(() => {
    if (!example) return null;
    const c = new Chess(example.fen);
    return [{ fen: c.fen(), san: "", uci: example.last }, ...example.moves.map((uci) => {
      const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      return { fen: c.fen(), san: m.san, uci };
    })];
  }, [example]);
  const at = line?.[ply];
  const step = (d: number) => {
    const n = ply + d;
    if (!line || !line[n]) return;
    setPly(n);
    if (line[n].san) soundForSan(line[n].san);
  };
  const turn = line ? new Chess(line[0].fen).turn() : "w";

  return (
    <div className="page learn-run">
      <div className="board-col">
        {header}
        <Board
          id="learn"
          fen={at?.fen ?? slide.fen}
          orientation={turn === "b" ? "black" : "white"}
          movable="none"
          lastMove={at ? { from: at.uci.slice(0, 2), to: at.uci.slice(2, 4) } : null}
          arrows={line ? [] : toArrows(slide.arrows)}
          highlights={line ? undefined : toMarks(slide.marks)}
        />
      </div>
      <div className="panel">
        <p className="slide-text"><Rich text={slide.text} /></p>
        {line && (
          <div className="note">
            <span style={{ flex: 1 }}>
              {ply === 0 ? `Пример из партии. Ход ${turn === "w" ? "белых" : "чёрных"}: подумайте, потом листайте.`
                : <>Ход {ply} из {line.length - 1}: <b>{ruSan(line[ply].san)}</b></>}
            </span>
            <button className="btn" aria-label="Ход назад" disabled={ply === 0} onClick={() => step(-1)}><ChevronLeft size={18} /></button>
            <button className="btn" aria-label="Следующий ход" disabled={ply === line.length - 1} onClick={() => step(1)}><ChevronRight size={18} /></button>
          </div>
        )}
        <div className="row">
          {onBack && <button className="btn big" onClick={onBack} aria-label="Назад"><ArrowLeft size={18} /></button>}
          <button className="btn primary big" style={{ flex: 1 }} onClick={onNext}>{last ? "К заданиям" : "Дальше"} <ArrowRight size={18} /></button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Stage exam                                                          */
/* ------------------------------------------------------------------ */
function ExamRun({ stage, pool, engine, exit, open, nav }: RunProps & { stage: number }) {
  const s = STAGES[stage];
  const exercises = useMemo(() => examExercises(pool, s), [pool, s]);
  const [score, setScore] = useState<number | null>(null);
  const total = exercises.length;

  if (score === null) {
    return (
      <Series
        exercises={exercises}
        mode="exam"
        title="Экзамен"
        engine={engine}
        exit={exit}
        onDone={(correct) => {
          recordExam(s.id, stage, Math.round((correct / total) * 100));
          setScore(correct);
          window.scrollTo({ top: 0 });
        }}
      />
    );
  }
  const ok = (score / total) * 100 >= PASS;
  const next = STAGES[stage + 1];
  const step = nextStep(getProgress());
  return (
    <Result pass={ok} title={ok ? "Экзамен сдан" : "Пока не сдан"} score={`${score} / ${total}`}>
      <p>
        {ok
          ? next ? `Открыта ступень «${next.title}» (${next.elo}). Проверьте себя в партии с ботом на ${s.bot}.` : "Вы прошли весь курс. Проверьте себя в партии с сильным ботом."
          : `Нужно ${Math.ceil((total * PASS) / 100)} из ${total}. Ошибки сохранены в «Работе над ошибками», повторите уроки и возвращайтесь.`}
      </p>
      <div className="row">
        {ok && step && <button className="btn primary big" onClick={() => open(step)}>Дальше <ArrowRight size={18} /></button>}
        {ok && <button className="btn big" onClick={() => nav("play", { elo: s.bot })}><Bot size={18} /> Партия с ботом</button>}
        {!ok && <button className="btn primary big" onClick={exit}>К урокам</button>}
        {!ok && <button className="btn big" onClick={() => open({ kind: "exam", stage })}><RotateCcw size={18} /> Сдать ещё раз</button>}
      </div>
    </Result>
  );
}

/* ------------------------------------------------------------------ */
/* Placement test: puzzles get harder or easier depending on answers   */
/* ------------------------------------------------------------------ */
const PLACEMENT_SIZE = 12;
function PlacementRun({ pool, engine, exit, open }: RunProps) {
  const used = useRef(new Set<string>());
  const take = useCallback((rating: number) => {
    const ex = nextPuzzle(pool, rating, used.current);
    if (ex?.type === "puzzle") used.current.add(ex.puzzle.id);
    return ex;
  }, [pool]);
  const [state, setState] = useState(() => ({ i: 0, rating: 900, ex: take(900) }));
  const last = useRef(false);

  if (state.i >= PLACEMENT_SIZE || !state.ex) {
    const stage = stageForRating(state.rating);
    const first = nextStep(getProgress());
    return (
      <Result pass title="Ваша ступень" score={STAGES[stage].title}>
        <p>Задачи вы решаете примерно на {state.rating}. Начните со ступени «{STAGES[stage].title}» ({STAGES[stage].elo}): {STAGES[stage].summary.toLowerCase()}.</p>
        <p className="muted small">Более лёгкие ступени тоже открыты, если хотите что-то освежить.</p>
        <div className="row">
          {first && <button className="btn primary big" onClick={() => open(first)}>Начать учиться <ArrowRight size={18} /></button>}
          <button className="btn big" onClick={exit}>Весь курс</button>
        </div>
      </Result>
    );
  }
  return (
    <ExerciseView
      key={state.i}
      exercise={state.ex}
      mode="exam"
      engine={engine}
      onResult={(ok) => { last.current = ok; }}
      onNext={() => {
        // Big steps first, then smaller ones to settle on a level.
        const step = Math.max(70, 280 - state.i * 22);
        const rating = Math.round(Math.max(300, state.rating + (last.current ? step : -step)));
        const i = state.i + 1;
        if (i >= PLACEMENT_SIZE) finishPlacement(stageForRating(rating), rating);
        setState({ i, rating, ex: i < PLACEMENT_SIZE ? take(rating) : null });
      }}
      header={<RunHead title="Определяем уровень" done={state.i} total={PLACEMENT_SIZE} exit={exit} />}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Mistakes and free training                                          */
/* ------------------------------------------------------------------ */
const REVIEW_SIZE = 15;
function ReviewRun({ pool, engine, exit, open }: RunProps) {
  const [list] = useState(() => {
    const p = getProgress();
    const due = dueMistakes(p);
    const keys = due.length ? due : shuffle(dueMistakes(p, true));
    return keys.map((k) => exerciseByKey(pool, k)).filter((x): x is Exercise => !!x).slice(0, REVIEW_SIZE);
  });
  const [score, setScore] = useState<number | null>(list.length ? null : 0);
  if (score === null) return <Series exercises={list} mode="learn" title="Работа над ошибками" engine={engine} exit={exit} onDone={setScore} />;
  const left = dueMistakes(getProgress()).length;
  return (
    <Result pass title="Повторение закончено" score={`${score} / ${list.length}`}>
      <p>Решённое верно вернётся через 3, 7 и 21 день, а потом уйдёт из списка. Так ошибка запоминается надолго.</p>
      <div className="row">
        {left > 0 && <button className="btn primary big" onClick={() => open({ kind: "review" })}>Ещё {left} <ArrowRight size={18} /></button>}
        <button className={"btn big" + (left ? "" : " primary")} onClick={exit}>К курсу</button>
      </div>
    </Result>
  );
}

function TrainingRun({ pool, engine, exit }: RunProps) {
  const p = useProgress();
  const [theme, setTheme] = useState("");
  const used = useRef(new Set<string>());
  const take = (t: string) => {
    const ex = nextPuzzle(pool, getProgress().rating, used.current, t || undefined) ?? nextPuzzle(pool, getProgress().rating, new Set(), t || undefined);
    if (ex?.type === "puzzle") used.current.add(ex.puzzle.id);
    return ex!;
  };
  const [state, setState] = useState(() => ({ n: 0, ex: take(""), from: getProgress().rating }));
  const diff = p.rating - state.from;
  return (
    <ExerciseView
      key={state.n}
      exercise={state.ex}
      mode="learn"
      engine={engine}
      onResult={(ok) => record(state.ex, ok)}
      onNext={() => setState({ n: state.n + 1, ex: take(theme), from: getProgress().rating })}
      header={
        <div className="run-head">
          <button className="icon-btn" onClick={exit} aria-label="Выйти"><X size={20} /></button>
          <span>Рейтинг <b>{p.rating}</b>{diff !== 0 && <b className={diff > 0 ? "accent" : "muted"}> {diff > 0 ? "+" : "−"}{Math.abs(diff)}</b>}</span>
          <span style={{ flex: 1 }} />
          <select
            aria-label="Тема задач"
            value={theme}
            onChange={(e) => {
              setTheme(e.target.value);
              setState({ n: state.n + 1, ex: take(e.target.value), from: getProgress().rating });
            }}
          >
            <option value="">Все темы</option>
            {Object.entries(THEME_NAMES).filter(([t]) => pool.some((x) => x.themes.includes(t))).map(([t, name]) => (
              <option key={t} value={t}>{name[0].toUpperCase() + name.slice(1)}</option>
            ))}
          </select>
        </div>
      }
    />
  );
}
