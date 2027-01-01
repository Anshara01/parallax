// Planning runs on its own thread so ordinary reads stay quick.
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { Model, Position, Score, identity, placements } from "./stage";
import { Planner, smallestEdits } from "./planner";

type Job = {
  op:
    | "report"
    | "choices"
    | "solvable"
    | "admissible"
    | "certificate"
    | "compare"
    | "concession"
    | "placements";
  score: Score;
  model: Model;
  spot?: Pick<Position, "cells" | "tick" | "fault">;
  target?: number[];
};
const planners = new Map<string, Planner>();
function plannerFor(score: Score, model: Model) {
  const k = identity(score) + identity(model);
  let p = planners.get(k);
  if (!p) {
    if (planners.size >= 6) planners.delete(planners.keys().next().value!);
    planners.set(k, (p = new Planner(score, model)));
  }
  return p;
}
export function work(j: Job): unknown {
  const p = plannerFor(j.score, j.model);
  switch (j.op) {
    case "report":
      return p.report(j.spot);
    case "choices":
      return p.choices(j.spot!);
    case "solvable":
      return !!p.solve();
    case "admissible":
      return p.admissible(j.spot!, j.target!);
    case "certificate":
      return p.certificate();
    case "compare":
      return p.compareGreedy();
    case "concession":
      return smallestEdits(j.score, j.model);
    case "placements":
      return j.score.cues.map((c) => placements(j.score, c));
  }
}
if (!isMainThread && parentPort) {
  const port = parentPort;
  port.on("message", ({ id, job }) => {
    try {
      port.postMessage({ id, value: work(job) });
    } catch (e) {
      port.postMessage({ id, error: (e as Error).message });
    }
  });
}

let thread: Worker | null = null;
let count = 0;
const waiting = new Map<
  number,
  { done: (v: any) => void; fail: (e: Error) => void }
>();
function desk() {
  if (thread) return thread;
  const t = new Worker(__filename);
  t.unref();
  t.on("message", ({ id, value, error }) => {
    const w = waiting.get(id);
    waiting.delete(id);
    if (error) w?.fail(new Error(error));
    else w?.done(value);
  });
  const lost = (e: unknown) => {
    thread = null;
    for (const w of waiting.values())
      w.fail(new Error("Planner stopped: " + e));
    waiting.clear();
  };
  t.on("error", lost);
  return (thread = t);
}
export function plan<T>(job: Job): Promise<T> {
  return new Promise((done, fail) => {
    const id = ++count;
    waiting.set(id, { done, fail });
    desk().postMessage({ id, job });
  });
}
