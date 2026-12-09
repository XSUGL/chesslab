// Minimal UCI client for the Node build of Stockfish, used by the content-checking scripts.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export class Uci {
  constructor(file = "stockfish-19-lite-single.js") {
    this.p = spawn(process.execPath, [fileURLToPath(new URL(`../node_modules/stockfish/bin/${file}`, import.meta.url))], { stdio: ["pipe", "pipe", "ignore"] });
    this.listeners = new Set();
    createInterface({ input: this.p.stdout }).on("line", (l) => { for (const f of [...this.listeners]) f(l); });
  }
  send(cmd) { this.p.stdin.write(cmd + "\n"); }
  /** Send a command and collect output up to the line that satisfies `done`. */
  ask(cmd, done) {
    return new Promise((resolve) => {
      const seen = [];
      const f = (l) => { seen.push(l); if (done(l)) { this.listeners.delete(f); resolve(seen); } };
      this.listeners.add(f);
      this.send(cmd);
    });
  }
  async init(multipv = 1) {
    await this.ask("uci", (l) => l === "uciok");
    this.send(`setoption name MultiPV value ${multipv}`);
    await this.ask("isready", (l) => l === "readyok");
  }
  /** Map of first move -> score in centipawns for the side to move (mates are ±100000 minus distance). */
  async evalMoves(fen, go) {
    this.send(`position fen ${fen}`);
    const out = new Map();
    for (const l of await this.ask(`go ${go}`, (x) => x.startsWith("bestmove"))) {
      const m = l.match(/ multipv (\d+) score (cp|mate) (-?\d+).* pv (\S+)/);
      if (m && !/upperbound|lowerbound/.test(l)) out.set(m[4], m[2] === "cp" ? +m[3] : +m[3] > 0 ? 100000 - +m[3] * 100 : -100000 - +m[3] * 100);
    }
    return out;
  }
  quit() { this.p.kill("SIGKILL"); }
}
