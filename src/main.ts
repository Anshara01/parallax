import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import {
  ArgumentsHost,
  BadRequestException,
  Body,
  Catch,
  Controller,
  ExceptionFilter,
  ExecutionContext,
  ForbiddenException,
  Get,
  Header,
  HttpException,
  Injectable,
  Module,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
  ValidationPipe,
} from "@nestjs/common";
import { static as files, Request, Response, NextFunction } from "express";
import { compare, hashSync } from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomBytes, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { hostname } from "node:os";
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsObject,
  IsOptional,
  Matches,
  Max,
  Min,
} from "class-validator";
import { collectDefaultMetrics, register, Histogram } from "prom-client";
import { Ledger, db, init, modelId } from "./store";
import { Command, Login } from "./show";
import {
  Score,
  model,
  perform,
  project,
  scoreErrors,
  start,
  wall,
} from "./stage";
import { plan } from "./worker";

const secret = process.env.JWT_SECRET || randomBytes(48).toString("hex");
if (
  process.env.DATABASE_URL &&
  (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)
)
  throw new Error("Set a shared signing key");
const credentials = new Map(
  ["director", "operator", "critic"].map((role) => {
    const pass = process.env[role.toUpperCase() + "_PASSWORD"];
    if (process.env.DATABASE_URL && !pass)
      throw new Error("Configure role passwords");
    return [role, hashSync(pass || role + "-local", 10)];
  }),
);
const node = process.env.NODE_NAME || hostname();
const release = process.env.RELEASE || "development";
const auth = { issuer: "parallax", audience: "console" };
const lifetime = Number(process.env.SESSION_SECONDS || 2700);
const latency = new Histogram({
  name: "parallax_http_seconds",
  help: "HTTP latency",
  labelNames: ["method", "status"],
  buckets: [0.005, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
});
collectDefaultMetrics();

type Caller = Request & {
  actor: string;
  session: { jti: string; exp: number };
  id: string;
};
const NAME = /^[a-z0-9-]{1,40}$/;

@Injectable()
class Session {
  constructor(private readonly ledger: Ledger) {}
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<Caller>();
    const token = /^Bearer (.+)$/.exec(req.headers.authorization || "")?.[1];
    let payload: jwt.JwtPayload;
    try {
      payload = jwt.verify(token || "", secret, {
        ...auth,
        algorithms: ["HS256"],
      }) as jwt.JwtPayload;
    } catch (e) {
      throw new UnauthorizedException(
        (e as Error).name === "TokenExpiredError"
          ? "Session expired"
          : "Sign in first",
      );
    }
    if (await this.ledger.isSignedOut(payload.jti!))
      throw new UnauthorizedException("Session ended");
    req.actor = payload.sub!;
    req.session = { jti: payload.jti!, exp: payload.exp! };
    if (req.params.id && !NAME.test(String(req.params.id)))
      throw new BadRequestException("Invalid show name");
    return true;
  }
}

class Preview {
  @IsArray() @ArrayMaxSize(4) @IsInt({ each: true }) target!: number[];
  @IsOptional() @IsInt() @Min(-1) @Max(3) stall?: number;
  @IsOptional() @IsInt() @Min(0) at?: number;
}
class NewScore {
  @IsObject() score!: Score;
  @Matches(NAME) show!: string;
}
class NewShow {
  @Matches(NAME) show!: string;
}
const version = (at?: string) => {
  if (at === undefined) return undefined;
  if (!/^\d{1,9}$/.test(at)) throw new BadRequestException("Unknown version");
  return Number(at);
};
const directorOnly = (req: Caller) => {
  if (req.actor !== "director")
    throw new ForbiddenException("Scores belong to the director");
};

@Controller()
class Public {
  constructor(private readonly ledger: Ledger) {}
  @Get("health") async health() {
    await db.query("SELECT 1");
    return { ok: true, node, release };
  }
  @Get("metrics")
  @Header("Content-Type", "text/plain; version=0.0.4")
  metrics() {
    return register.metrics();
  }
  @Post("login") async login(@Body() input: Login) {
    if (!(await compare(input.password, credentials.get(input.name)!)))
      throw new UnauthorizedException("Wrong name or password");
    return {
      role: input.name,
      expiresIn: lifetime,
      token: jwt.sign({}, secret, {
        ...auth,
        subject: input.name,
        jwtid: randomUUID(),
        expiresIn: lifetime,
      }),
    };
  }
  @Post("logout") @UseGuards(Session) async logout(@Req() req: Caller) {
    await this.ledger.signOut(req.session.jti, req.session.exp);
    return { ok: true };
  }
}

@Controller("api")
@UseGuards(Session)
class ConsoleApi {
  constructor(private readonly ledger: Ledger) {}
  private async subject(id: string, at?: string) {
    const s = await this.ledger.read(id, version(at));
    const score = await this.ledger.scoreOf(s.score);
    const spot = { cells: s.cells, tick: s.tick, fault: s.fault };
    return { s, score, spot };
  }
  @Get("score") async score(@Query("show") show = "none") {
    if (!NAME.test(show)) throw new BadRequestException("Invalid show name");
    const { s, score } = await this.subject(show);
    return { ...score, id: s.score, model, modelId };
  }
  @Get("scores") scores() {
    return this.ledger.sheets();
  }
  @Get("shows") shows() {
    return this.ledger.shows();
  }
  /** Validates a score and prepares a Dark show that uses it. */
  @Post("scores") create(@Body() input: NewScore, @Req() req: Caller) {
    directorOnly(req);
    const errors = scoreErrors(input.score);
    if (errors.length) throw new BadRequestException(errors);
    return this.ledger.prepare(input.score, input.show, req.actor);
  }
  @Get("show/:id") state(@Param("id") id: string, @Query("at") at?: string) {
    return this.ledger.read(id, version(at));
  }
  @Get("show/:id/events") events(@Param("id") id: string) {
    return this.ledger.events(id);
  }
  @Get("show/:id/plan") async plan(
    @Param("id") id: string,
    @Query("at") at?: string,
  ) {
    const { s, score, spot } = await this.subject(id, at);
    return {
      show: id,
      version: s.version,
      ...(await plan<object>({ op: "report", score, model, spot })),
    };
  }
  @Get("show/:id/analysis") async analysis(
    @Param("id") id: string,
    @Query("at") at?: string,
  ) {
    const { s, score, spot } = await this.subject(id, at);
    return {
      ...s,
      ...(await plan<object>({ op: "choices", score, model, spot })),
    };
  }
  @Get("show/:id/placements") async placements(@Param("id") id: string) {
    return plan({
      op: "placements",
      score: (await this.subject(id)).score,
      model,
    });
  }
  @Get("show/:id/certificate") async certificate(@Param("id") id: string) {
    return plan({
      op: "certificate",
      score: (await this.subject(id)).score,
      model,
    });
  }
  @Get("show/:id/comparison") async comparison(@Param("id") id: string) {
    return plan({
      op: "compare",
      score: (await this.subject(id)).score,
      model,
    });
  }
  @Get("show/:id/concession") async concession(@Param("id") id: string) {
    const { s, score } = await this.subject(id);
    return {
      original: score,
      scoreId: s.score,
      ...(await plan<object>({ op: "concession", score, model })),
    };
  }
  @Post("show/:id/concession") accept(
    @Param("id") id: string,
    @Body() input: NewShow,
    @Req() req: Caller,
  ) {
    directorOnly(req);
    return this.ledger.accept(id, input.show, req.actor);
  }
  @Get("show/:id/review") review(@Param("id") id: string) {
    return this.ledger.review(id);
  }
  /** Private preview. It reads the show and stores nothing. */
  @Post("show/:id/check") async check(
    @Param("id") id: string,
    @Body() input: Preview,
  ) {
    const { s, score } = await this.subject(
      id,
      input.at === undefined ? undefined : String(input.at),
    );
    const r = perform(score, model, s, input.target, input.stall ?? -1);
    return {
      ...r,
      outcome:
        input.stall === undefined || input.stall < 0
          ? "full execution"
          : "stall " + "ABCD"[input.stall],
      masks: r.frame && project(r.frame.cells),
      wall: r.frame && wall(r.frame.cells, r.frame.prior),
    };
  }
  /** The caretaker's separate studio: fixed home, its own seal, no show. */
  @Post("caretaker") caretaker(@Body() input: Preview) {
    const s: Score = {
      title: "Caretaker",
      home: [0, 2, 16],
      blocked: [],
      seal: [0, 1, 2],
      haze: [0, 0, 0, 0],
      cues: [],
    };
    const r = perform(s, model, start(s), input.target, input.stall ?? -1);
    return {
      ...r,
      before: project(s.home),
      after: r.frame && project(r.frame.cells),
      wall: r.frame && wall(r.frame.cells, r.frame.prior),
    };
  }
  @Post("show/:id") async command(
    @Param("id") id: string,
    @Body() c: Command,
    @Req() req: Caller,
  ) {
    const s = await this.ledger.apply(id, c, req.actor);
    log({
      request: req.id,
      decision: c.action,
      show: id,
      version: s.version,
      actor: req.actor,
      replayed: s.replayed,
    });
    return s;
  }
}

const log = (row: object) =>
  console.log(JSON.stringify({ at: new Date().toISOString(), node, ...row }));

/** One error shape everywhere. A lost database is 503, never an empty show. */
@Catch()
class Errors implements ExceptionFilter {
  catch(e: any, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const req = host.switchToHttp().getRequest<Caller>();
    const lost =
      /^(ECONN|ENOTFOUND|EAI_AGAIN|57P0|08)/.test(String(e?.code)) ||
      /timeout|terminated|not connected|Connection/i.test(String(e?.message));
    const status =
      e instanceof HttpException
        ? e.getStatus()
        : e?.type === "entity.parse.failed"
          ? 400
          : lost
            ? 503
            : 500;
    const body = e instanceof HttpException ? (e.getResponse() as any) : null;
    const message =
      body?.message ??
      body ??
      (status === 503
        ? "The show database is unavailable"
        : status === 400
          ? "Malformed JSON"
          : "Unexpected failure");
    if (status >= 500)
      log({ request: req.id, error: String(e?.message).slice(0, 200) });
    res.status(status).json({ statusCode: status, message, request: req.id });
  }
}

@Module({ controllers: [Public, ConsoleApi], providers: [Session, Ledger] })
class App {}
async function main() {
  await init();
  const app = await NestFactory.create(App, { logger: ["error", "warn"] });
  app.use((req: Caller, res: Response, next: NextFunction) => {
    req.id = randomUUID();
    const stop = latency.startTimer();
    res.setHeader("X-Request-Id", req.id);
    res.setHeader("X-Node", node);
    res.setHeader("X-Release", release);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.on("finish", () => {
      const seconds = stop({
        method: req.method,
        status: String(res.statusCode),
      });
      if (req.path !== "/health" && req.path !== "/metrics")
        log({
          request: req.id,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          seconds,
        });
    });
    next();
  });
  app.useGlobalFilters(new Errors());
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.use(files("public"));
  // Routed pages of the single-page client all start from index.html.
  app.use((req: Request, res: Response, next: NextFunction) =>
    req.method === "GET" && /^\/(show|caretaker|scores)(\/|$)/.test(req.path)
      ? res.sendFile(resolve("public/index.html"))
      : next(),
  );
  app.enableShutdownHooks();
  await app.listen(
    Number(process.env.PORT || 3000),
    process.env.HOST || "127.0.0.1",
  );
  log({ ready: true, release, model: modelId });
}
void main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
