// The life of one show: who may do what, and what each decision changes.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
} from "class-validator";
import {
  Model,
  Position,
  Score,
  analyse,
  perform,
  score,
  model,
  start,
} from "./stage";
import { Planner } from "./planner";

const ROLES = ["director", "operator", "critic"];
export class Login {
  @IsIn(ROLES) name!: string;
  @IsString() @Length(8, 120) password!: string;
}
const has = (v: unknown) => v !== undefined;
export class Command {
  @Matches(/^[A-Za-z0-9_-]{1,80}$/) key!: string;
  @IsInt() @Min(0) version!: number;
  @IsIn(["open", "queue", "record", "submit", "publish"]) action!: string;
  @ValidateIf((c, v) => c.action === "queue" || has(v))
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(4)
  @IsInt({ each: true })
  target?: number[];
  @ValidateIf((c, v) => c.action === "record" || has(v))
  @IsInt()
  @Min(-1)
  @Max(3)
  stall?: number;
}
export type State = Position & {
  phase: string;
  version: number;
  pending: number[];
};
export function opening(s: Score = score): State {
  return { phase: "Dark", version: 0, pending: [], ...start(s) };
}
/** Data that does not belong to the chosen action is malformed. */
export function checkPayload(c: Command) {
  if ((c.action === "queue") !== has(c.target))
    throw new BadRequestException("target belongs to queue only");
  if ((c.action === "record") !== has(c.stall))
    throw new BadRequestException("stall belongs to record only");
}
const AUTHORITY: Record<string, string> = {
  record: "operator",
  publish: "critic",
};
export const roleFor = (action: string) => AUTHORITY[action] ?? "director";

/** What a decision needs to know about the guarantee. */
export type Judge = {
  score: Score;
  model: Model;
  solvable: () => boolean;
  admissible: (at: Position, target: number[]) => boolean;
};
export function judge(s: Score, m: Model): Judge {
  const p = new Planner(s, m);
  return {
    score: s,
    model: m,
    solvable: () => !!p.solve(),
    admissible: (at, target) => p.admissible(at, target),
  };
}
const shared = judge(score, model);
/** Pure: returns the next state, or throws and changes nothing. */
export function decide(
  before: State,
  c: Command,
  actor: string,
  rule: Judge = shared,
): State {
  checkPayload(c);
  if (roleFor(c.action) !== actor)
    throw new ForbiddenException(
      c.action + " belongs to the " + roleFor(c.action),
    );
  if (c.version !== before.version)
    throw new ConflictException(
      "Version conflict: the show is at version " + before.version,
    );
  const s = structuredClone(before);
  const last = s.tick === rule.score.haze.length;
  if (s.phase === "Dark" && c.action === "open") {
    if (!rule.solvable())
      throw new ConflictException("This score cannot be guaranteed");
    s.phase = "Live";
  } else if (s.phase === "Live" && c.action === "queue" && !last) {
    const r = perform(rule.score, rule.model, s, c.target!);
    if (!r.legal)
      throw new BadRequestException("Invalid target: " + r.reasons[0]);
    if (!rule.admissible(s, c.target!))
      throw new ConflictException(
        r.reasons.length
          ? "Refused: " + r.reasons.join("; ")
          : "Refused: a permitted stall would lose the show",
      );
    s.pending = c.target!;
    s.phase = "Pending";
  } else if (s.phase === "Pending" && c.action === "record") {
    const r = perform(rule.score, rule.model, s, s.pending, c.stall);
    if (!r.frame || r.reasons.length)
      throw new BadRequestException("Invalid outcome: " + r.reasons[0]);
    Object.assign(s, r.frame);
    s.pending = [];
    s.phase = "Live";
  } else if (s.phase === "Live" && c.action === "submit" && last)
    s.phase = "Review";
  else if (s.phase === "Review" && c.action === "publish")
    s.phase = "Published";
  else
    throw new ConflictException(c.action + " is unavailable while " + s.phase);
  s.version++;
  return s;
}
export function view(s: State, of: Score = score) {
  return { ...s, ...analyse(of, s) };
}
