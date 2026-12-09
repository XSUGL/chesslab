// Checks the course content: positions are legal, answers are legal, and the engine agrees with every "find the move" task.
// Usage: node scripts/check-course.mjs
import { Chess } from "chess.js";
import { readFileSync } from "node:fs";
import { STAGES } from "../src/learn/course.ts";
import { Uci } from "./uci.mjs";

const engine = new Uci();
const evalMoves = (fen, depth = 18) => engine.evalMoves(fen, `depth ${depth}`);
const errors = [];
const warn = [];
const fenOk = (fen, where) => { try { return new Chess(fen); } catch (e) { errors.push(`${where}: bad FEN ${fen}: ${e.message}`); return null; } };
const squareOk = (s) => /^[a-h][1-8]$/.test(s);

await engine.init(60);
const ids = new Set();
let tasks = 0;
for (const stage of STAGES) for (const lesson of stage.lessons) {
  const at = `${stage.id}/${lesson.id}`;
  if (ids.has(lesson.id)) errors.push(`${at}: duplicate id`);
  ids.add(lesson.id);
  for (const [i, s] of lesson.slides.entries()) {
    fenOk(s.fen, `${at} slide ${i + 1}`);
    for (const a of s.arrows ?? []) if (!/^!?([a-h][1-8]){2}$/.test(a)) errors.push(`${at} slide ${i + 1}: arrow ${a}`);
    for (const m of s.marks ?? []) if (!squareOk(m)) errors.push(`${at} slide ${i + 1}: mark ${m}`);
  }
  if (lesson.practice) {
    const c = fenOk(lesson.practice.fen, `${at} practice`);
    const ev = [...(await evalMoves(lesson.practice.fen, 22)).values()];
    const best = Math.max(...ev) * (c.turn() === lesson.practice.side ? 1 : -1);
    console.log(`${at} practice (${lesson.practice.goal}): eval for the student ${best}`);
    if (lesson.practice.goal !== "draw" && best < 300) errors.push(`${at} practice isn't winning: ${best}`);
    if (lesson.practice.goal === "draw" && best < -120) errors.push(`${at} practice isn't a draw: ${best}`);
  }
  for (const [i, t] of (lesson.tasks ?? []).entries()) {
    tasks++;
    const w = `${at} task ${i + 1}`;
    const c = t.fen ? fenOk(t.fen, w) : null;
    if (t.kind === "square" && !squareOk(t.square)) errors.push(`${w}: square`);
    if (t.kind === "targets" && !c?.moves({ square: t.from }).length) errors.push(`${w}: no moves from ${t.from}`);
    if (t.kind === "quiz") {
      if (!t.options[t.correct]) errors.push(`${w}: correct index`);
      // Positions named "Шах / Мат / Пат" are checked against the rules.
      if (c && t.options.join() === "Шах,Мат,Пат") {
        const real = c.isCheckmate() ? 1 : c.isStalemate() ? 2 : c.isCheck() ? 0 : -1;
        if (real !== t.correct) errors.push(`${w}: answer says ${t.options[t.correct]}`);
      }
    }
    if (t.kind === "move" && c) {
      const legal = c.moves({ verbose: true }).map((m) => m.lan);
      if (t.accept === "mate") {
        const mates = legal.filter((u) => { const d = new Chess(t.fen); d.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); return d.isCheckmate(); });
        if (!mates.length) errors.push(`${w}: no mate in one`);
        continue;
      }
      for (const u of t.accept) if (!legal.includes(u)) errors.push(`${w}: illegal ${u}`);
      if (t.rule) continue;
      const ev = await evalMoves(t.fen, 20);
      const ok = t.accept.map((u) => ev.get(u) ?? -1e6);
      const rest = [...ev].filter(([u]) => !t.accept.includes(u)).sort((a, b) => b[1] - a[1]);
      const worstOk = Math.min(...ok), bestRest = rest[0]?.[1] ?? -1e6;
      if (worstOk - bestRest < 100) (worstOk < bestRest - 30 ? errors : warn).push(`${w} "${t.text}": accepted ${t.accept.map((u, k) => u + "=" + ok[k])}, but also ${rest.slice(0, 3).map(([u, v]) => u + "=" + v)}`);
    }
  }
}
// Enough puzzles for every lesson and exam to be taken more than once.
const pool = JSON.parse(readFileSync(new URL("../src/learn/puzzles.json", import.meta.url), "utf8")).map((r) => ({ rating: r[4], themes: r[5].split(" ") }));
const inBand = (themes, min, max) => pool.filter((p) => p.rating >= min && p.rating <= max && themes.some((t) => p.themes.includes(t))).length;
for (const stage of STAGES) {
  for (const l of stage.lessons) {
    if (!l.puzzles) continue;
    const n = inBand(l.puzzles.themes, l.puzzles.min, l.puzzles.max);
    console.log(`${stage.id}/${l.id}: ${n} puzzles for ${l.puzzles.count}`);
    if (n < l.puzzles.count * 2) errors.push(`${stage.id}/${l.id}: only ${n} puzzles for ${l.puzzles.count}`);
  }
  if (stage.exam.puzzles) {
    const n = inBand([...new Set(stage.lessons.flatMap((l) => l.puzzles?.themes ?? []))], stage.exam.min, stage.exam.max);
    if (n < stage.exam.puzzles * 3) errors.push(`${stage.id} exam: only ${n} puzzles for ${stage.exam.puzzles}`);
  }
}
console.log(`${ids.size} lessons, ${tasks} tasks`);
for (const w of warn) console.log("WARN ", w);
for (const e of errors) console.log("ERROR", e);
console.log(errors.length ? "FAILED" : "OK");
engine.quit();
process.exit(errors.length ? 1 : 0);
