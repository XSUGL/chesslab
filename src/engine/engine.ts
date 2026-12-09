// Thin promise-based wrapper around the Stockfish WASM web worker (UCI protocol).

export type EngineLine = {
  multipv: number;
  depth: number;
  /** Centipawns from the side to move's point of view (undefined when mate). */
  cp?: number;
  /** Moves to mate from the side to move's point of view (negative = getting mated). */
  mate?: number;
  pv: string[];
};

export type SearchResult = {
  bestmove: string | null;
  lines: EngineLine[];
};

export type GameHistory = {
  startFen: string;
  /** All moves from startFen to the searched position, in UCI notation. */
  moves: string[];
};

export type SearchOptions = {
  depth?: number;
  movetime?: number;
  multipv?: number;
  /**
   * How the position was reached. Without it the engine can't see repetitions and
   * happily walks into a threefold draw from a winning position.
   */
  history?: GameHistory;
  /** Both clocks (ms): the engine then manages its own time. */
  clock?: { wtime: number; btime: number; winc: number; binc: number };
  /** Search only these root moves (UCI). */
  searchmoves?: string[];
  /** Called on every info update with the current lines (for live display). */
  onInfo?: (lines: EngineLine[]) => void;
};

const ENGINE_SINGLE = "/engine/stockfish-19-lite-single.js";
/** Multi-threaded build: needs a cross-origin isolated page (COOP/COEP headers) for SharedArrayBuffer. */
const ENGINE_THREADS = "/engine/stockfish-19-lite.js";

/** True when this page can run the multi-threaded engine. */
export const canUseThreads = typeof crossOriginIsolated !== "undefined" && crossOriginIsolated && typeof SharedArrayBuffer !== "undefined";

/** How hard the cheat-zone bots work: trades waiting time and laptop heat for strength. */
export type Power = "fast" | "strong" | "max";

/** Threads for a cheat-zone search (only "max" takes nearly every core). */
export function threadsFor(power: Power): number {
  if (!canUseThreads) return 1;
  const cores = navigator.hardwareConcurrency || 2;
  const n = power === "max" ? Math.min(16, cores - 1) : power === "strong" ? Math.min(6, cores - 2) : Math.min(4, Math.floor(cores / 2));
  return Math.max(1, n);
}

export class Engine {
  private worker: Worker;
  private listeners = new Set<(line: string) => void>();
  private ready: Promise<void>;
  private queue: Promise<unknown> = Promise.resolve();
  private options = new Map<string, string>();
  private searching = false;
  /** Bumped by stop(): searches queued before a stop() are dropped instead of run. */
  private epoch = 0;

  /** Whether this engine runs the multi-threaded build (setoption Threads has an effect). */
  readonly threaded: boolean;

  /** Whether this is the full (big-network) engine. */
  readonly full: boolean;

  /**
   * @param opts.threads use the multi-threaded lite build (when the page is cross-origin isolated)
   * @param opts.url     start a specific engine build instead (e.g. the full engine from bigEngine.ts)
   */
  constructor(opts: { threads?: boolean; url?: string } = {}) {
    this.full = !!opts.url;
    this.threaded = opts.url ? canUseThreads : !!opts.threads && canUseThreads;
    this.worker = new Worker(opts.url ?? (this.threaded ? ENGINE_THREADS : ENGINE_SINGLE));
    this.worker.onmessage = (e: MessageEvent) => {
      const line = typeof e.data === "string" ? e.data : String(e.data);
      for (const l of this.listeners) l(line);
    };
    const failed = new Promise<never>((_, reject) => {
      this.worker.onerror = (e) => reject(new Error(e.message || "Движок не запустился"));
    });
    this.ready = Promise.race([
      (async () => {
        await this.sendAndWait("uci", (l) => l === "uciok");
        await this.isReady();
      })(),
      failed,
    ]);
    this.ready.catch(() => undefined);
  }

  /** Resolves once the engine answered "uciok"/"readyok"; rejects if it failed to start. */
  whenReady(timeoutMs = 90000): Promise<void> {
    return Promise.race([
      this.ready,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Движок слишком долго запускается")), timeoutMs)),
    ]);
  }

  private send(cmd: string) {
    this.worker.postMessage(cmd);
  }

  private sendAndWait(cmd: string, done: (line: string) => boolean): Promise<void> {
    return new Promise((resolve) => {
      const fn = (line: string) => {
        if (done(line)) {
          this.listeners.delete(fn);
          resolve();
        }
      };
      this.listeners.add(fn);
      this.send(cmd);
    });
  }

  private isReady() {
    return this.sendAndWait("isready", (l) => l === "readyok");
  }

  /** Run tasks one at a time so searches never overlap. */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(() => this.ready).then(task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  setOption(name: string, value: string | number | boolean) {
    const v = String(value);
    return this.enqueue(async () => {
      if (this.options.get(name) === v) return;
      this.options.set(name, v);
      this.send(`setoption name ${name} value ${v}`);
      await this.isReady();
    });
  }

  newGame() {
    return this.enqueue(async () => {
      this.send("ucinewgame");
      await this.isReady();
    });
  }

  /** Interrupt the current search (it resolves with the best move so far) and drop queued ones. */
  stop() {
    this.epoch++;
    if (this.searching) this.send("stop");
  }

  search(fen: string, opts: SearchOptions = {}): Promise<SearchResult> {
    const epoch = this.epoch;
    return this.enqueue(async () => {
      if (epoch !== this.epoch) return { bestmove: null, lines: [] };
      const multipv = opts.multipv ?? 1;
      if (this.options.get("MultiPV") !== String(multipv)) {
        this.options.set("MultiPV", String(multipv));
        this.send(`setoption name MultiPV value ${multipv}`);
      }
      const h = opts.history;
      this.send(h?.moves.length ? `position fen ${h.startFen} moves ${h.moves.join(" ")}` : `position fen ${fen}`);
      await this.isReady();

      const lines = new Map<number, EngineLine>();
      return new Promise<SearchResult>((resolve) => {
        const fn = (line: string) => {
          if (line.startsWith("info ") && line.includes(" pv ")) {
            const parsed = parseInfo(line);
            if (parsed) {
              lines.set(parsed.multipv, parsed);
              opts.onInfo?.(sortedLines(lines));
            }
          } else if (line.startsWith("bestmove")) {
            this.listeners.delete(fn);
            this.searching = false;
            const bm = line.split(" ")[1];
            resolve({
              bestmove: bm && bm !== "(none)" ? bm : null,
              lines: sortedLines(lines),
            });
          }
        };
        this.listeners.add(fn);
        this.searching = true;
        const go = ["go"];
        if (opts.depth) go.push("depth", String(opts.depth));
        if (opts.movetime) go.push("movetime", String(opts.movetime));
        if (opts.clock) {
          for (const [k, v] of Object.entries(opts.clock)) go.push(k, String(Math.max(k.endsWith("time") ? 1 : 0, Math.round(v))));
        }
        if (!opts.depth && !opts.movetime && !opts.clock) go.push("depth", "12");
        if (opts.searchmoves?.length) go.push("searchmoves", ...opts.searchmoves);
        this.send(go.join(" "));
      });
    });
  }

  terminate() {
    this.worker.terminate();
    this.listeners.clear();
  }
}

function sortedLines(m: Map<number, EngineLine>) {
  return [...m.values()].sort((a, b) => a.multipv - b.multipv);
}

function parseInfo(line: string): EngineLine | null {
  const t = line.split(" ");
  let depth = 0;
  let multipv = 1;
  let cp: number | undefined;
  let mate: number | undefined;
  let pv: string[] = [];
  for (let i = 0; i < t.length; i++) {
    switch (t[i]) {
      case "depth":
        depth = Number(t[++i]);
        break;
      case "multipv":
        multipv = Number(t[++i]);
        break;
      case "score":
        if (t[i + 1] === "cp") cp = Number(t[i + 2]);
        else if (t[i + 1] === "mate") mate = Number(t[i + 2]);
        i += 2;
        break;
      case "pv":
        pv = t.slice(i + 1);
        i = t.length;
        break;
    }
  }
  if (!pv.length) return null;
  return { depth, multipv, cp, mate, pv };
}

/** Convert an engine line score to a single centipawn number (mates become huge). */
export function lineToCp(l: Pick<EngineLine, "cp" | "mate">): number {
  if (l.mate !== undefined) {
    if (l.mate === 0) return -100000;
    return l.mate > 0 ? 100000 - l.mate * 100 : -100000 - l.mate * 100;
  }
  return l.cp ?? 0;
}

/**
 * Score for choosing between candidate moves (side to move's POV).
 * Keeps the order that matters: any mate beats any material edge, a faster mate beats a slower one,
 * and big advantages are NOT flattened (flattening made the bot shuffle aimlessly in won positions).
 */
export function choiceScore(l: Pick<EngineLine, "cp" | "mate">): number {
  if (l.mate !== undefined) {
    if (l.mate > 0) return 30000 - l.mate * 300;
    return -30000 - l.mate * 300; // mate <= 0: getting mated; later is better
  }
  return Math.max(-20000, Math.min(20000, l.cp ?? 0));
}

/** Probability that a bot of this Elo spots a mate in one when it exists. */
export function mateInOneChance(elo: number): number {
  if (elo >= 1200) return 0.99;
  if (elo >= 800) return 0.95;
  if (elo >= 500) return 0.88;
  return 0.8;
}
