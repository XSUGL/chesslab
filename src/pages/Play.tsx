import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  ArrowUpDown, ChartColumn, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Crosshair, Flag, GraduationCap,
  Handshake, Lightbulb, Pause, Play as PlayIcon, Plus, Trophy, Undo2, User, Clock as ClockIcon, Skull, Crown, Download, Trash2
} from "lucide-react";
import type { Arrow } from "react-chessboard";
import { Chess, DEFAULT_POSITION } from "chess.js";
import { Board } from "../components/Board";
import { BotAvatar } from "../components/BotAvatar";
import { Captured } from "../components/Material";
import { EvalBar, MoveList } from "../components/Widgets";
import {
  BOT_LEVELS, CHEAT_ELO, CHEAT_LEVEL, GOD_ELO, GOD_LEVEL, chooseBotMove, isCheatLevel, isGodLevel, levelFor, ponder,
} from "../engine/bot";
import { deleteBigEngine, isBigEngineCached, prepareBigEngine, type DownloadProgress } from "../engine/bigEngine";
import { chooseHumanMove, nullMoveFen } from "../engine/human";
import { Engine, canUseThreads, type Power } from "../engine/engine";
import {
  CLASS_INFO, classify, evaluatePosition, moveAccuracy, uciToSan, winPct, type MoveClass, type PositionEval,
} from "../lib/analysis";
import { loadSavedGames, playSound, recordToPgn, saveGame, soundForSan } from "../lib/game";
import { plural } from "../lib/plural";
import type { Nav } from "../App";

type Color = "w" | "b";
type TimeControl = { base: number; inc: number } | null; // minutes, seconds

const TIME_CONTROLS: { id: string; label: string; tc: TimeControl }[] = [
  { id: "none", label: "Без часов", tc: null },
  { id: "3+2", label: "3+2", tc: { base: 3, inc: 2 } },
  { id: "5+0", label: "5+0", tc: { base: 5, inc: 0 } },
  { id: "10+0", label: "10+0", tc: { base: 10, inc: 0 } },
  { id: "15+10", label: "15+10", tc: { base: 15, inc: 10 } },
  { id: "30+0", label: "30+0", tc: { base: 30, inc: 0 } },
];

type Setup = {
  elo: number;
  color: Color | "random";
  startFen: string;
  human: boolean;
  coach: boolean;
  pauseOnMistake: boolean;
  tc: string;
  /** Cheat zone: how hard the bot thinks. */
  power: Power;
};

const POWERS: { id: Power; label: string; hint: string }[] = [
  { id: "fast", label: "Быстро", hint: "До 1 с на ход. Меньше всего греет ноутбук" },
  { id: "strong", label: "Сильно", hint: "Чит-бот ~2 с, Бог ~2,5 с на ход, думает и во время вашего хода" },
  { id: "max", label: "Максимум", hint: "Чит-бот ~5 с, Бог ~7 с на ход и всё время вашего хода, почти все ядра. Ноутбук будет греться" },
];

type Game = {
  power: Power;
  elo: number;
  player: Color;
  startFen: string;
  uci: string[];
  result: string | null;
  reason: string;
  human: boolean;
  /** Remaining time (ms) at the start of the current turn, plus increment (ms). */
  clock: { w: number; b: number; inc: number } | null;
};

type Feedback = {
  classification: MoveClass;
  san: string;
  bestSan: string | null;
  bestUci: string | null;
  winLoss: number;
  accuracy: number;
};

const SETTINGS_KEY = "chessbot.play.v2";
const DEFAULT_SETUP: Omit<Setup, "startFen"> = {
  elo: 1000, color: "w", human: true, coach: false, pauseOnMistake: true, tc: "none", power: "strong",
};

function replay(startFen: string, uci: string[], upto = uci.length) {
  const c = new Chess(startFen);
  const sans: string[] = [];
  for (const u of uci.slice(0, upto)) sans.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san);
  return { chess: c, sans };
}

function gameOverInfo(c: Chess): { result: string; reason: string } | null {
  if (c.isCheckmate()) return { result: c.turn() === "w" ? "0-1" : "1-0", reason: "Мат" };
  if (c.isStalemate()) return { result: "1/2-1/2", reason: "Пат" };
  if (c.isInsufficientMaterial()) return { result: "1/2-1/2", reason: "Недостаточно материала" };
  if (c.isThreefoldRepetition()) return { result: "1/2-1/2", reason: "Троекратное повторение" };
  if (c.isDrawByFiftyMoves()) return { result: "1/2-1/2", reason: "Правило 50 ходов" };
  return null;
}

function fmtClock(ms: number) {
  const t = Math.max(0, ms);
  const m = Math.floor(t / 60000);
  const s = Math.floor((t % 60000) / 1000);
  if (t < 20000) return `${m}:${String(s).padStart(2, "0")}.${Math.floor((t % 1000) / 100)}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * A chess clock that ticks on its own. Only this small element re-renders while time runs —
 * the page (and the board) used to re-render 10 times a second.
 */
function ClockView({ ms, running, paused, since, pausedAt }: {
  ms: number;
  running: boolean;
  paused: boolean;
  since: React.RefObject<number>;
  pausedAt: React.RefObject<number | null>;
}) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!running || paused) return;
    const id = setInterval(() => tick((x) => x + 1), 100);
    return () => clearInterval(id);
  }, [running, paused]);
  const end = pausedAt.current ?? performance.now();
  const left = ms - (running ? end - since.current : 0);
  return (
    <span className={"clock" + (running ? " running" : "") + (left < 20000 ? " low" : "")}>
      <ClockIcon size={14} /> {fmtClock(left)}
    </span>
  );
}

function recordVs(elo: number) {
  const r = { w: 0, d: 0, l: 0 };
  for (const g of loadSavedGames()) {
    if (g.botElo !== elo) continue;
    const me = g.white === "Я" ? "w" : g.black === "Я" ? "b" : null;
    if (!me) continue;
    if (g.result === "1/2-1/2") r.d++;
    else if ((g.result === "1-0") === (me === "w")) r.w++;
    else r.l++;
  }
  return r;
}

export function Play({ nav, initialFen, initialElo }: { nav: Nav; initialFen?: string; initialElo?: number }) {
  const saved = useMemo<Omit<Setup, "startFen">>(() => {
    try {
      return { ...DEFAULT_SETUP, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") };
    } catch {
      return DEFAULT_SETUP;
    }
  }, []);
  const [setup, setSetup] = useState<Setup>({ ...saved, ...(initialElo ? { elo: initialElo } : {}), startFen: initialFen ?? DEFAULT_POSITION });
  const [game, setGame] = useState<Game | null>(null);
  const gameRef = useRef<Game | null>(null);
  const [viewPly, setViewPly] = useState(0);
  const [orientation, setOrientation] = useState<"white" | "black">("white");
  const [thinking, setThinking] = useState(false);
  const [showEval, setShowEval] = useState(false);
  const [evalState, setEvalState] = useState<{ cp: number; mate?: number }>({ cp: 0 });
  const [savedOnce, setSavedOnce] = useState(false);

  // Coach / hints
  const [coach, setCoach] = useState(saved.coach);
  const [pauseOnMistake, setPauseOnMistake] = useState(saved.pauseOnMistake);
  const [feedback, setFeedback] = useState<Record<number, Feedback>>({});
  const [reviewing, setReviewing] = useState<number | null>(null); // ply index being reviewed
  const [paused, setPaused] = useState(false);
  const [hint, setHint] = useState<{ stage: 1 | 2; uci: string } | null>(null);
  const [threat, setThreat] = useState<string | null>(null);
  const [showBestFor, setShowBestFor] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [lastDrawOffer, setLastDrawOffer] = useState(-99);

  // Clock
  const turnStart = useRef(performance.now());
  const pausedAt = useRef<number | null>(null);

  const botEngine = useRef<Engine | null>(null);
  const helperEngine = useRef<Engine | null>(null);
  const coachEngine = useRef<Engine | null>(null);
  const evalCache = useRef(new Map<string, PositionEval>());
  const generation = useRef(0);

  // «Бог шахмат»: the full engine is downloaded once and swapped in as the bot engine.
  const releaseBig = useRef<(() => void) | null>(null);
  const [bigCached, setBigCached] = useState<boolean | null>(null);
  const [download, setDownload] = useState<DownloadProgress | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  useEffect(() => {
    botEngine.current = new Engine({ threads: true });
    helperEngine.current = new Engine();
    coachEngine.current = new Engine();
    void isBigEngineCached().then(setBigCached);
    return () => {
      botEngine.current?.terminate();
      releaseBig.current?.();
      helperEngine.current?.terminate();
      coachEngine.current?.terminate();
    };
  }, []);

  const current = useMemo(() => (game ? replay(game.startFen, game.uci) : null), [game]);
  const viewed = useMemo(() => (game ? replay(game.startFen, game.uci, viewPly) : null), [game, viewPly]);
  const atLatest = !!game && viewPly === game.uci.length;
  const lastPlayerPly = useMemo(() => {
    if (!game) return -1;
    for (let i = game.uci.length - 1; i >= 0; i--) {
      const moverIsWhite = (new Chess(game.startFen).turn() === "w") === (i % 2 === 0);
      if ((moverIsWhite ? "w" : "b") === game.player) return i;
    }
    return -1;
  }, [game]);

  function setGameBoth(g: Game | null) {
    gameRef.current = g;
    setGame(g);
  }

  function coachEval(fen: string): Promise<PositionEval> {
    const hit = evalCache.current.get(fen);
    if (hit) return Promise.resolve(hit);
    return evaluatePosition(coachEngine.current!, fen, 12).then((e) => {
      evalCache.current.set(fen, e);
      return e;
    });
  }

  // ---- bot's turn ----
  const waitingForReview = coach && pauseOnMistake && reviewing !== null;
  useEffect(() => {
    if (!game || !current || game.result || paused || waitingForReview) return;
    const c = current.chess;
    if (c.turn() === game.player) return;
    const gen = generation.current;
    const fen = c.fen();
    let cancelled = false;
    setThinking(true);
    const started = performance.now();
    const botColor = c.turn();
    const timeLeft = game.clock ? game.clock[botColor] - (performance.now() - turnStart.current) : null;
    const lastTo = game.uci.length ? game.uci[game.uci.length - 1].slice(2, 4) : null;

    const history = { startFen: game.startFen, moves: game.uci };
    const clock = game.clock ? { ...game.clock, [botColor]: Math.max(1, timeLeft ?? 1) } : null;

    const pickMove = game.human && !isCheatLevel(game.elo)
      ? chooseHumanMove(botEngine.current!, fen, game.elo, { ply: game.uci.length, lastMoveTo: lastTo, timeLeftMs: timeLeft, history })
      : chooseBotMove(botEngine.current!, fen, game.elo, { history, clock, power: game.power }).then((uci) => ({
          uci,
          thinkMs: isCheatLevel(game.elo) ? 0 : 250 + Math.random() * 350,
          evalCp: null as number | null,
        }));

    pickMove
      .then(async ({ uci, thinkMs }) => {
        const wait = thinkMs - (performance.now() - started);
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        if (cancelled || gen !== generation.current) return;
        applyMove(uci);
        const g = gameRef.current;
        if (g && !g.result) ponder(botEngine.current!, g.elo, g.power, { startFen: g.startFen, moves: g.uci });
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled && gen === generation.current) setThinking(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, current, paused, waitingForReview]);

  // ---- coach: pre-evaluate the position before the player moves ----
  useEffect(() => {
    if (!coach || !game || !current || game.result) return;
    if (current.chess.turn() !== game.player) return;
    void coachEval(current.chess.fen());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coach, game, current]);

  // ---- live evaluation bar ----
  useEffect(() => {
    if (!showEval || !viewed) return;
    const eng = helperEngine.current!;
    eng.stop();
    let alive = true;
    evaluatePosition(eng, viewed.chess.fen(), 13).then((e) => alive && setEvalState({ cp: e.cp, mate: e.mate }));
    return () => {
      alive = false;
    };
  }, [showEval, viewed]);

  // ---- clock ticking & flag fall ----
  useEffect(() => {
    if (!game?.clock || game.result) return;
    const startTurn = new Chess(game.startFen).turn();
    const id = setInterval(() => {
      const t = performance.now();
      const g = gameRef.current;
      if (!g?.clock || g.result || pausedAt.current !== null) return;
      // Side to move from the move count — no need to replay the whole game every tick.
      const turn: Color = (g.uci.length % 2 === 0) === (startTurn === "w") ? "w" : "b";
      if (g.clock[turn] - (t - turnStart.current) <= 0) {
        finish(turn === "w" ? "0-1" : "1-0", turn === g.player ? "Время вышло" : "У бота вышло время");
      }
    }, 200);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game?.clock, game?.result]);

  // ---- auto-save finished games ----
  useEffect(() => {
    if (!game?.result || savedOnce) return;
    setSavedOnce(true);
    const lvl = levelFor(game.elo);
    const botName = `Бот ${game.elo} (${lvl.name})`;
    saveGame({
      pgn: pgnOf(game),
      white: game.player === "w" ? "Я" : botName,
      black: game.player === "b" ? "Я" : botName,
      result: game.result,
      botElo: game.elo,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, savedOnce]);

  function pgnOf(g: Game) {
    const lvl = levelFor(g.elo);
    const botName = `Bot ${g.elo} (${lvl.name})`;
    return recordToPgn(
      {
        startFen: g.startFen,
        uci: g.uci,
        headers: {
          Event: "Игра с ботом",
          Date: new Date().toISOString().slice(0, 10).replace(/-/g, "."),
          White: g.player === "w" ? "Me" : botName,
          Black: g.player === "b" ? "Me" : botName,
          ...(g.reason ? { Termination: g.reason } : {}),
        },
      },
      g.result ?? "*",
    );
  }

  function finish(result: string, reason: string) {
    const g = gameRef.current;
    if (!g || g.result) return;
    generation.current++;
    botEngine.current?.stop();
    setThinking(false);
    setPaused(false);
    playSound("end");
    setGameBoth({ ...g, result, reason });
  }

  function applyMove(uci: string) {
    const g = gameRef.current;
    if (!g || g.result) return;
    const c = replay(g.startFen, g.uci).chess;
    const fenBefore = c.fen();
    let m;
    try {
      m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    } catch {
      return;
    }
    // Clock bookkeeping
    let clock = g.clock;
    if (clock) {
      const t = performance.now();
      const spent = t - turnStart.current;
      clock = { ...clock, [m.color]: clock[m.color] - spent + clock.inc };
      turnStart.current = t;
    }
    const over = gameOverInfo(c);
    soundForSan(m.san, !!over);
    const next: Game = { ...g, uci: [...g.uci, m.lan], clock, ...(over ?? {}) };
    setGameBoth(next);
    setViewPly(next.uci.length);
    setHint(null);
    setThreat(null);
    setShowBestFor(null);
    setMessage(null);
    if (m.color === g.player && coach) void reviewMove(next.uci.length - 1, fenBefore, c.fen(), m.lan, m.san, m.color);
  }

  async function reviewMove(ply: number, fenBefore: string, fenAfter: string, uci: string, san: string, color: Color) {
    setReviewing(ply);
    const gen = generation.current;
    try {
      const before = await coachEval(fenBefore);
      const after = await coachEval(fenAfter);
      if (gen !== generation.current) return;
      const sign = color === "w" ? 1 : -1;
      const winLoss = Math.max(0, winPct(before.cp * sign) - winPct(after.cp * sign));
      const classification = classify(winLoss, before.bestmove === uci);
      setFeedback((f) => ({
        ...f,
        [ply]: {
          classification, san, winLoss, accuracy: moveAccuracy(winLoss),
          bestUci: before.bestmove, bestSan: uciToSan(fenBefore, before.bestmove),
        },
      }));
      if (pauseOnMistake && (classification === "mistake" || classification === "blunder")) {
        setPaused(true);
        pausedAt.current = performance.now();
      }
    } finally {
      setReviewing((r) => (r === ply ? null : r));
    }
  }

  function resume() {
    if (pausedAt.current !== null) turnStart.current += performance.now() - pausedAt.current;
    pausedAt.current = null;
    setPaused(false);
  }

  /** Make sure the bot engine matches the level: the full engine for «Бог шахмат», the lite one otherwise. */
  async function ensureBotEngine(elo: number): Promise<boolean> {
    if (isGodLevel(elo)) {
      if (botEngine.current?.full) return true;
      if (!canUseThreads) {
        setDownloadError("Браузер не поддерживает многопоточность — «Бог шахмат» здесь недоступен.");
        return false;
      }
      setDownloadError(null);
      setDownload({ loaded: 0, total: 0 });
      try {
        const { workerUrl, release } = await prepareBigEngine(setDownload);
        const big = new Engine({ url: workerUrl });
        try {
          await big.whenReady();
        } catch (e) {
          big.terminate();
          release();
          throw e;
        }
        botEngine.current?.terminate();
        releaseBig.current?.();
        botEngine.current = big;
        releaseBig.current = release; // keep the .wasm blob alive while the engine (and its threads) run
        setBigCached(true);
        return true;
      } catch (e) {
        setDownloadError(e instanceof Error ? e.message : "Не удалось загрузить движок");
        return false;
      } finally {
        setDownload(null);
      }
    }
    if (botEngine.current?.full) {
      botEngine.current.terminate();
      releaseBig.current?.();
      releaseBig.current = null;
      botEngine.current = new Engine({ threads: true });
    }
    return true;
  }

  async function removeBigEngine() {
    if (botEngine.current?.full) {
      botEngine.current.terminate();
      releaseBig.current?.();
      releaseBig.current = null;
      botEngine.current = new Engine({ threads: true });
    }
    await deleteBigEngine();
    setBigCached(false);
  }

  async function start() {
    if (download) return;
    if (!(await ensureBotEngine(setup.elo))) return;
    const player: Color = setup.color === "random" ? (Math.random() < 0.5 ? "w" : "b") : setup.color;
    const { startFen: _sf, ...persist } = { ...setup, coach, pauseOnMistake };
    void _sf;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(persist));
    generation.current++;
    botEngine.current?.stop();
    botEngine.current?.newGame();
    evalCache.current.clear();
    const tc = TIME_CONTROLS.find((t) => t.id === setup.tc)?.tc ?? null;
    turnStart.current = performance.now();
    pausedAt.current = null;
    setOrientation(player === "w" ? "white" : "black");
    setSavedOnce(false);
    setHint(null);
    setThreat(null);
    setFeedback({});
    setReviewing(null);
    setPaused(false);
    setMessage(null);
    setShowBestFor(null);
    setLastDrawOffer(-99);
    setGameBoth({
      power: setup.power, elo: setup.elo, player, startFen: setup.startFen, uci: [], result: null, reason: "", human: setup.human && !isCheatLevel(setup.elo),
      clock: tc ? { w: tc.base * 60000, b: tc.base * 60000, inc: tc.inc * 1000 } : null,
    });
    setViewPly(0);
  }

  function takeback() {
    const g = gameRef.current;
    if (!g) return;
    generation.current++;
    botEngine.current?.stop();
    setThinking(false);
    setHint(null);
    setThreat(null);
    setShowBestFor(null);
    setSavedOnce(false);
    setPaused(false);
    setReviewing(null);
    pausedAt.current = null;
    turnStart.current = performance.now();
    const playerTurnAt = (k: number) => replay(g.startFen, g.uci, k).chess.turn() === g.player;
    let n = Math.max(0, g.uci.length - 1);
    while (n > 0 && !playerTurnAt(n)) n--;
    setFeedback((f) => Object.fromEntries(Object.entries(f).filter(([k]) => Number(k) < n)));
    setGameBoth({ ...g, uci: g.uci.slice(0, n), result: null, reason: "" });
    setViewPly(n);
  }

  async function showHint() {
    if (!current || !game || game.result) return;
    if (hint?.stage === 1) {
      setHint({ ...hint, stage: 2 });
      return;
    }
    const eng = helperEngine.current!;
    eng.stop();
    const e = await evaluatePosition(eng, current.chess.fen(), 14);
    if (e.bestmove) setHint({ stage: 1, uci: e.bestmove });
  }

  async function showThreat() {
    if (!current || !game) return;
    if (threat) {
      setThreat(null);
      return;
    }
    const nf = nullMoveFen(current.chess.fen());
    if (!nf) {
      setMessage("Вам шах — сначала нужно защититься.");
      return;
    }
    const eng = helperEngine.current!;
    eng.stop();
    const e = await evaluatePosition(eng, nf, 12);
    if (!e.bestmove) return;
    setThreat(e.bestmove);
    setMessage(`Что задумал соперник: ${uciToSan(nf, e.bestmove)} (если бы ход был за ним)`);
  }

  async function offerDraw() {
    const g = gameRef.current;
    if (!g || g.result || !current) return;
    setLastDrawOffer(g.uci.length);
    const eng = helperEngine.current!;
    eng.stop();
    const e = await evaluatePosition(eng, current.chess.fen(), 12);
    const botSign = g.player === "w" ? -1 : 1; // bot's point of view
    const botCp = e.cp * botSign;
    const accept = isCheatLevel(g.elo)
      ? botCp <= -150
      : botCp <= -150 || (Math.abs(botCp) <= 40 && g.uci.length >= 40);
    if (accept) finish("1/2-1/2", "Ничья по соглашению");
    else setMessage(botCp > 40 ? "Бот отклонил ничью — он считает, что стоит лучше." : "Бот отклонил ничью — играем дальше.");
  }

  function resign() {
    const g = gameRef.current;
    if (!g || g.result) return;
    finish(g.player === "w" ? "0-1" : "1-0", "Сдача");
  }

  // keyboard: ← → navigate, F flip, H hint
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!game) return;
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      if (e.key === "ArrowLeft") setViewPly((p) => Math.max(0, p - 1));
      if (e.key === "ArrowRight") setViewPly((p) => Math.min(game.uci.length, p + 1));
      if (e.key === "f") setOrientation((o) => (o === "white" ? "black" : "white"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [game]);

  // =================== Setup screen ===================
  if (!game) {
    const lvl = levelFor(setup.elo);
    const rec = recordVs(setup.elo);
    const check = (checked: boolean, onChange: (v: boolean) => void, title: string, desc: string, disabled = false) => (
      <label className={"option" + (checked ? " on" : "") + (disabled ? " disabled" : "")}>
        <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        <span>
          <b>{title}</b>
          <span className="muted small">{desc}</span>
        </span>
      </label>
    );
    return (
      <div className="page play-setup">
        <div className="board-col">
          <Board fen={setup.startFen} orientation={setup.color === "b" ? "black" : "white"} movable="none" />
        </div>
        <div className="panel">
          <h2>Игра с ботом</h2>
          <div className="bot-card">
            <BotAvatar level={lvl} size={58} />
            <div>
              <div className="bot-name">
                {lvl.name} <span className={"elo-pill" + (isCheatLevel(setup.elo) ? " cheat" : "")}>{isGodLevel(setup.elo) ? "MAX" : isCheatLevel(setup.elo) ? "3500+" : setup.elo}</span>
              </div>
              <div className="muted small">{lvl.blurb}</div>
              {rec.w + rec.d + rec.l > 0 && (
                <div className="record small">
                  Ваш счёт: <span className="w">{plural(rec.w, "победа", "победы", "побед")}</span> ·{" "}
                  <span>{plural(rec.d, "ничья", "ничьи", "ничьих")}</span> ·{" "}
                  <span className="l">{plural(rec.l, "поражение", "поражения", "поражений")}</span>
                </div>
              )}
            </div>
          </div>
          <label className="lbl">
            Рейтинг: <b>{isCheatLevel(setup.elo) ? "зона чита" : setup.elo}</b>
          </label>
          <input
            type="range" min={100} max={3200} step={50} value={Math.min(setup.elo, 3200)}
            onChange={(e) => setSetup({ ...setup, elo: Number(e.target.value) })}
          />
          <div className="level-grid">
            {BOT_LEVELS.map((l) => (
              <button
                key={l.elo}
                className={"level" + (l.elo === setup.elo ? " active" : "")}
                onClick={() => setSetup({ ...setup, elo: l.elo })}
                title={l.blurb}
              >
                <BotAvatar level={l} size={26} />
                <b>{l.elo}</b>
              </button>
            ))}
          </div>
          <div className="cheat-zones">
            <button
              className={"cheat-zone" + (isCheatLevel(setup.elo) && !isGodLevel(setup.elo) ? " active" : "")}
              onClick={() => setSetup({ ...setup, elo: CHEAT_ELO })}
              title={CHEAT_LEVEL.blurb}
            >
              <BotAvatar level={CHEAT_LEVEL} size={34} />
              <span>
                <b>Зона чита</b>
                <span className="small">Чит-бот · 3500+ · многопоточный</span>
              </span>
              <Skull size={18} />
            </button>
            <button
              className={"cheat-zone god" + (isGodLevel(setup.elo) ? " active" : "")}
              onClick={() => setSetup({ ...setup, elo: GOD_ELO })}
              title={GOD_LEVEL.blurb}
            >
              <BotAvatar level={GOD_LEVEL} size={34} />
              <span>
                <b>Бог шахмат</b>
                <span className="small">MAX · полный Stockfish 19 · {bigCached ? "скачан" : "скачать ~95 МБ"}</span>
              </span>
              <Crown size={18} />
            </button>
          </div>
          {isCheatLevel(setup.elo) && (
            <>
              <label className="lbl">Сила</label>
              <div className="seg">
                {POWERS.map((p) => (
                  <button key={p.id} className={setup.power === p.id ? "active" : ""} onClick={() => setSetup({ ...setup, power: p.id })}>
                    {p.label}
                  </button>
                ))}
              </div>
              <div className="muted small">
                {POWERS.find((p) => p.id === setup.power)?.hint}. С часами ходит ещё быстрее и бережёт время.
              </div>
            </>
          )}
          {isGodLevel(setup.elo) && (
            <div className="god-info small">
              {download ? (
                <>
                  <div>
                    Скачиваю движок: {(download.loaded / 1048576).toFixed(0)}
                    {download.total ? ` из ${(download.total / 1048576).toFixed(0)} МБ` : " МБ"}
                  </div>
                  <div className="progress">
                    <div style={{ width: `${download.total ? (100 * download.loaded) / download.total : 2}%` }} />
                  </div>
                </>
              ) : !canUseThreads ? (
                <div className="err">Браузер не поддерживает многопоточность — этот уровень здесь недоступен.</div>
              ) : bigCached ? (
                <div className="god-row">
                  <span>Движок скачан и хранится в браузере.</span>
                  <button className="link" onClick={() => void removeBigEngine()}>
                    <Trash2 size={13} /> Удалить (95 МБ)
                  </button>
                </div>
              ) : (
                <div>
                  Перед первой игрой скачается полный Stockfish 19 (~95 МБ). Потом он берётся из памяти браузера.
                  Лучше играть с компьютера: на телефоне может не хватить памяти.
                </div>
              )}
              {downloadError && <div className="err">{downloadError}</div>}
            </div>
          )}

          <label className="lbl">Играю за</label>
          <div className="seg">
            {([["w", "Белых"], ["random", "Случайно"], ["b", "Чёрных"]] as const).map(([v, t]) => (
              <button key={v} className={setup.color === v ? "active" : ""} onClick={() => setSetup({ ...setup, color: v })}>
                {t}
              </button>
            ))}
          </div>

          <label className="lbl">Контроль времени</label>
          <div className="seg wrap">
            {TIME_CONTROLS.map((t) => (
              <button key={t.id} className={setup.tc === t.id ? "active" : ""} onClick={() => setSetup({ ...setup, tc: t.id })}>
                {t.label}
              </button>
            ))}
          </div>

          <div className="options">
            {check(setup.human && !isCheatLevel(setup.elo), (v) => setSetup({ ...setup, human: v }), "Играть по-человечески",
              isCheatLevel(setup.elo)
                ? "В зоне чита бот всегда играет в полную силу"
                : "Бот ошибается как человек, думает разное время, разнообразит дебюты и бьётся до конца",
              isCheatLevel(setup.elo))}
            {check(coach, setCoach, "Режим тренера",
              "Оценка каждого вашего хода, лучший ход после ошибки, подсказки и угрозы")}
            {check(pauseOnMistake, setPauseOnMistake, "Останавливаться при ошибке",
              "После ошибки или зевка бот ждёт: можно вернуть ход и найти лучше", !coach)}
          </div>

          {setup.startFen !== DEFAULT_POSITION && (
            <div className="note">
              Старт из своей позиции.{" "}
              <button className="link" onClick={() => setSetup({ ...setup, startFen: DEFAULT_POSITION })}>
                Сбросить
              </button>
            </div>
          )}
          <button
            className="btn primary big"
            onClick={() => void start()}
            disabled={!!download || (isGodLevel(setup.elo) && !canUseThreads)}
          >
            {download ? (
              <>
                <Download size={18} /> Скачиваю… {download.total ? Math.floor((100 * download.loaded) / download.total) : 0}%
              </>
            ) : isGodLevel(setup.elo) && !bigCached ? (
              <>
                <Download size={18} /> Скачать движок и играть
              </>
            ) : (
              <>
                <PlayIcon size={18} /> Играть
              </>
            )}
          </button>
        </div>
      </div>
    );
  }

  // =================== Game screen ===================
  const lvl = levelFor(game.elo);
  const sans = current?.sans ?? [];
  const lastUci = viewPly > 0 ? game.uci[viewPly - 1] : null;
  const turn = current!.chess.turn();
  const result = game.result;
  const youWon = result && ((result === "1-0" && game.player === "w") || (result === "0-1" && game.player === "b"));
  const draw = result === "1/2-1/2";
  const startsWithBlack = new Chess(game.startFen).turn() === "b";
  const botColor: Color = game.player === "w" ? "b" : "w";
  const myTurn = atLatest && !result && turn === game.player;


  // Board decorations
  const arrows: Arrow[] = [];
  const highlights: Record<string, CSSProperties> = {};
  if (atLatest && hint) {
    if (hint.stage === 1) highlights[hint.uci.slice(0, 2)] = { boxShadow: "inset 0 0 0 4px rgba(0,160,255,.9)" };
    else arrows.push({ startSquare: hint.uci.slice(0, 2), endSquare: hint.uci.slice(2, 4), color: "rgba(0,160,255,.8)" });
  }
  if (atLatest && threat) arrows.push({ startSquare: threat.slice(0, 2), endSquare: threat.slice(2, 4), color: "rgba(230,60,50,.8)" });
  const fbForView = feedback[viewPly - 1];
  if (showBestFor !== null && viewPly === showBestFor && feedback[showBestFor]?.bestUci) {
    const b = feedback[showBestFor].bestUci!;
    arrows.push({ startSquare: b.slice(0, 2), endSquare: b.slice(2, 4), color: "rgba(129,182,76,.9)" });
  }
  const lastFb = lastPlayerPly >= 0 ? feedback[lastPlayerPly] : undefined;
  const myFeedback = Object.values(feedback);
  const coachAcc = myFeedback.length ? myFeedback.reduce((s, f) => s + f.accuracy, 0) / myFeedback.length : null;

  const moveListItems = sans.map((san, i) => ({ san, classification: feedback[i]?.classification }));

  const playerBar = (side: Color, top: boolean) => {
    const isBot = side === botColor;
    return (
      <div className={"player-bar" + (top ? " top" : "")}>
        <span className="pname">
          {isBot ? <BotAvatar level={lvl} size={28} /> : <span className="me-avatar"><User size={18} /></span>}
          <span className="pinfo">
            <span>
              {isBot ? lvl.name : "Вы"} {isBot && <span className={"elo-pill" + (isCheatLevel(game.elo) ? " cheat" : "")}>{isGodLevel(game.elo) ? "MAX" : isCheatLevel(game.elo) ? "3500+" : game.elo}</span>}
              {isBot && game.human && <span className="tag">человечный</span>}
            </span>
            <Captured chess={current!.chess} side={side} />
          </span>
        </span>
        <span className="bar-right">
          {isBot && thinking && <span className="thinking">думает…</span>}
          {!isBot && myTurn && !game.clock && <span className="your-move">ваш ход</span>}
          {game.clock && (
            <ClockView
              ms={game.clock[side]}
              running={!result && turn === side}
              paused={paused || waitingForReview}
              since={turnStart}
              pausedAt={pausedAt}
            />
          )}
        </span>
      </div>
    );
  };

  const topSide: Color = orientation === "white" ? "b" : "w";

  return (
    <div className="page play">
      <div className="board-col">
        {playerBar(topSide, true)}
        <div className="board-row">
          {showEval && <EvalBar cp={evalState.cp} mate={evalState.mate} orientation={orientation} />}
          <Board
            fen={viewed!.chess.fen()}
            orientation={orientation}
            movable={myTurn && !paused ? game.player : "none"}
            onMove={(from, to, promo) => {
              applyMove(from + to + (promo ?? ""));
              return true;
            }}
            lastMove={lastUci ? { from: lastUci.slice(0, 2), to: lastUci.slice(2, 4) } : null}
            arrows={arrows}
            highlights={highlights}
            badge={
              fbForView
                ? {
                    square: game.uci[viewPly - 1].slice(2, 4),
                    text: CLASS_INFO[fbForView.classification].symbol,
                    color: CLASS_INFO[fbForView.classification].color,
                  }
                : null
            }
          />
        </div>
        {playerBar(topSide === "w" ? "b" : "w", false)}
        {!atLatest && (
          <button className="link center" onClick={() => setViewPly(game.uci.length)}>
            к текущей позиции →
          </button>
        )}
      </div>

      <div className="panel">
        {result && (
          <div className={"result-box " + (youWon ? "win" : draw ? "draw" : "loss")}>
            <div className="result-title">
              {youWon ? <><Trophy size={22} /> Победа</> : draw ? <><Handshake size={22} /> Ничья</> : <><Flag size={22} /> Поражение</>}
            </div>
            <div className="muted">
              {result} · {game.reason}
              {coachAcc !== null && <> · ваша точность {coachAcc.toFixed(0)}%</>}
            </div>
            <div className="row">
              <button className="btn primary" onClick={() => nav("analysis", { pgn: pgnOf(game) })}>
                Анализ партии
              </button>
              <button className="btn" onClick={start}>
                Реванш
              </button>
            </div>
          </div>
        )}

        {coach && (lastFb || reviewing !== null) && !result && (
          <div className="coach-card" style={{ borderColor: lastFb ? CLASS_INFO[lastFb.classification].color : "#555" }}>
            <GraduationCap size={22} className="coach-ico" />
            <div className="coach-body">
              {reviewing !== null && !feedback[reviewing] ? (
                <span className="muted">Тренер смотрит ваш ход…</span>
              ) : lastFb ? (
                <>
                  <div>
                    <span className="mv-dot" style={{ background: CLASS_INFO[lastFb.classification].color }}>
                      {CLASS_INFO[lastFb.classification].symbol}
                    </span>
                    <b>{lastFb.san}</b> — {CLASS_INFO[lastFb.classification].label.toLowerCase()}
                  </div>
                  {lastFb.classification !== "best" && lastFb.bestSan && (
                    <div className="muted small">
                      Лучше было <b>{lastFb.bestSan}</b>
                      {lastFb.winLoss >= 2 && <> · потеря шансов {lastFb.winLoss.toFixed(0)}%</>}
                    </div>
                  )}
                  <div className="row">
                    {lastFb.classification !== "best" && lastFb.bestUci && (
                      <button
                        className="btn small-btn"
                        onClick={() => {
                          setShowBestFor(lastPlayerPly);
                          setViewPly(lastPlayerPly);
                        }}
                      >
                        Показать лучший
                      </button>
                    )}
                    {(lastFb.classification === "mistake" || lastFb.classification === "blunder" || lastFb.classification === "inaccuracy") && (
                      <button className="btn small-btn" onClick={takeback}>
                        <Undo2 size={14} /> Переходить
                      </button>
                    )}
                    {paused && (
                      <button className="btn small-btn primary" onClick={resume}>
                        <PlayIcon size={14} /> Продолжить
                      </button>
                    )}
                  </div>
                </>
              ) : null}
            </div>
          </div>
        )}

        {paused && !result && (
          <div className="note">
            <Pause size={14} /> Бот ждёт: верните ход или нажмите «Продолжить».
          </div>
        )}
        {message && <div className="note">{message}</div>}
        {hint && atLatest && (
          <div className="note">
            {hint.stage === 1
              ? `Подсказка: сходите фигурой с поля ${hint.uci.slice(0, 2)}. Нажмите ещё раз, чтобы увидеть ход.`
              : `Лучший ход: ${uciToSan(current!.chess.fen(), hint.uci)}`}
          </div>
        )}

        <MoveList moves={moveListItems} current={viewPly} onSelect={setViewPly} startsWithBlack={startsWithBlack} />
        <div className="nav-btns">
          <button className="btn" onClick={() => setViewPly(0)}><ChevronsLeft size={18} /></button>
          <button className="btn" onClick={() => setViewPly((p) => Math.max(0, p - 1))}><ChevronLeft size={18} /></button>
          <button className="btn" onClick={() => setViewPly((p) => Math.min(game.uci.length, p + 1))}><ChevronRight size={18} /></button>
          <button className="btn" onClick={() => setViewPly(game.uci.length)}><ChevronsRight size={18} /></button>
        </div>

        <div className="controls">
          <button className="btn" onClick={showHint} disabled={!myTurn}>
            <Lightbulb size={15} /> {hint?.stage === 1 ? "Показать ход" : "Подсказка"}
          </button>
          <button className={"btn" + (threat ? " on" : "")} onClick={showThreat} disabled={!myTurn}>
            <Crosshair size={15} /> Угроза
          </button>
          <button className="btn" onClick={takeback} disabled={!game.uci.length}>
            <Undo2 size={15} /> Вернуть ход
          </button>
          <button className={"btn" + (showEval ? " on" : "")} onClick={() => setShowEval((s) => !s)}>
            <ChartColumn size={15} /> Оценка
          </button>
          <button className="btn" onClick={() => setOrientation((o) => (o === "white" ? "black" : "white"))}>
            <ArrowUpDown size={15} /> Развернуть
          </button>
          <button className="btn" onClick={offerDraw} disabled={!!result || game.uci.length - lastDrawOffer < 6}>
            <Handshake size={15} /> Ничья
          </button>
          <button className="btn danger" onClick={resign} disabled={!!result}>
            <Flag size={15} /> Сдаться
          </button>
          <button
            className="btn"
            onClick={() => {
              generation.current++;
              botEngine.current?.stop();
              setThinking(false);
              setGameBoth(null);
            }}
          >
            <Plus size={15} /> Новая игра
          </button>
        </div>

        <div className="options compact">
          <label className="check">
            <input type="checkbox" checked={coach} onChange={(e) => setCoach(e.target.checked)} /> Режим тренера
          </label>
          <label className="check">
            <input
              type="checkbox" checked={pauseOnMistake} disabled={!coach}
              onChange={(e) => {
                setPauseOnMistake(e.target.checked);
                if (!e.target.checked && paused) resume();
              }}
            />{" "}
            Стоп при ошибке
          </label>
        </div>

        <details className="pgn-box">
          <summary>PGN</summary>
          <textarea readOnly value={pgnOf(game)} rows={5} />
          <button className="btn" onClick={() => navigator.clipboard.writeText(pgnOf(game))}>Скопировать</button>
        </details>
      </div>
    </div>
  );
}
