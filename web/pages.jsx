import React, { useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate, useOutletContext } from "react-router-dom";
import { ask, forget, send } from "./store";
import { LETTERS, SCREENS, coord, frames, outcomeName } from "./geometry";
import { Answer, Legend, Pairs, Screen, Selection, Tower } from "./parts";

const useStage = () => ({
  ...useSelector((s) => s.stage),
  role: useSelector((s) => s.session.role),
});

export function StagePage() {
  const { id, at, goTo } = useOutletContext();
  const { show: s, score, events } = useStage();
  const [pick, setPick] = useState(null);
  const beats = useMemo(() => frames(events, score.home), [events, score]);
  const cue = score.cues.find((c) => c.tick === s.tick);
  const done = beats.find((b) => b.tick === s.tick && b.version > 0);
  useEffect(() => setPick(null), [s.version]);
  return (
    <>
      <Timeline {...{ beats, goTo, at }} tick={s.tick} />
      <section aria-label={at === null ? "Live stage" : "Past stage"}>
        <h2>{at === null ? "Live stage" : "Stage at version " + at}</h2>
        <Tower
          pose={s}
          target={s.pending.length ? s.pending : null}
          {...{ score, cue, pick }}
          onPick={setPick}
        />
        <Selection {...{ pick }} pose={s} clear={() => setPick(null)} />
        <Legend />
        {cue && (
          <p>
            This beat has a cue.{" "}
            {s.match ? "All three pictures match." : "The pictures differ."}
          </p>
        )}
        {done && (
          <p>
            Beat {done.tick}: asked for {done.target.join(", ")}, performed{" "}
            {done.cells.join(", ")}. {outcomeName(done.stall)}.
          </p>
        )}
      </section>
      <Desk {...{ id, at }} />
    </>
  );
}

function Timeline({ beats, tick, goTo, at }) {
  const { score } = useStage();
  const [playing, play] = useState(false);
  const here = beats.findIndex((b) => b.tick === tick);
  useEffect(() => {
    if (!playing) return;
    const t = setTimeout(() => {
      if (here + 1 < beats.length) goTo(beats[here + 1].version);
      else play(false);
    }, 1200);
    return () => clearTimeout(t);
  }, [playing, here, beats.length]);
  return (
    <nav className="timeline" aria-label="Beats">
      <div className="controls">
        <button
          type="button"
          disabled={here <= 0}
          onClick={() => goTo(beats[here - 1].version)}
        >
          Back
        </button>
        <button
          type="button"
          disabled={beats.length < 2}
          onClick={() => {
            if (!playing && here + 1 >= beats.length) goTo(0);
            play(!playing);
          }}
        >
          {playing ? "Pause" : "Replay"}
        </button>
        <button
          type="button"
          disabled={here + 1 >= beats.length}
          onClick={() => goTo(beats[here + 1].version)}
        >
          Next
        </button>
        <button
          type="button"
          disabled={at === null}
          onClick={() => {
            play(false);
            goTo(null);
          }}
        >
          Live
        </button>
      </div>
      <ol>
        {Array.from({ length: score.haze.length + 1 }, (_, t) => {
          const b = beats.find((x) => x.tick === t);
          return (
            <li key={t}>
              <button
                type="button"
                className={
                  (t === tick ? "current " : "") +
                  (b?.stall >= 0 ? "stalled" : "")
                }
                aria-current={t === tick ? "step" : undefined}
                disabled={!b}
                onClick={() => goTo(b.version)}
                title={
                  b
                    ? "Version " +
                      b.version +
                      (b.stall >= 0 ? ", " + outcomeName(b.stall) : "")
                    : "Not played yet"
                }
              >
                {t}
                {score.cues.some((c) => c.tick === t) && <small>cue</small>}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function Desk({ id, at }) {
  const dispatch = useDispatch();
  const { show: s, score, role, command, answers } = useStage();
  const [target, setTarget] = useState(s.cells);
  const [outcome, setOutcome] = useState(-1);
  useEffect(() => {
    setTarget(s.cells);
    setOutcome(-1);
  }, [s.version, id]);
  const busy = !!command,
    live = at === null,
    end = s.tick === score.haze.length,
    act = (action, extra = {}) =>
      dispatch(
        send({
          show: id,
          action,
          key: crypto.randomUUID(),
          version: s.version,
          ...extra,
        }),
      );
  const moving = target
    .map((c, i) => i)
    .filter((i) => target[i] !== s.cells[i]);
  const playable = !end && s.phase !== "Review" && s.phase !== "Published";
  return (
    <section>
      <h2>
        {role === "director"
          ? "Director's desk"
          : role === "operator"
            ? "Operator's desk"
            : "Critic's desk"}
      </h2>
      {!live && <p>You are reading the past. Press Live to act.</p>}
      {live &&
        s.phase === "Dark" &&
        (role === "director" ? (
          <button disabled={busy} onClick={() => act("open")}>
            Open the show
          </button>
        ) : (
          <p>The director has not opened this show.</p>
        ))}
      {live && s.phase === "Pending" && (
        <div className="pending">
          <p>
            Waiting for the outcome of beat {s.tick + 1}:{" "}
            <b>
              {s.pending
                .map(
                  (c, i) =>
                    LETTERS[i] +
                    " " +
                    (c === s.cells[i]
                      ? "stays at " + c
                      : s.cells[i] + " to " + c),
                )
                .join(", ")}
            </b>
          </p>
          {role === "operator" ? (
            [
              -1,
              ...s.pending
                .map((_, i) => i)
                .filter((i) => !s.fault && s.pending[i] !== s.cells[i]),
            ].map((i) => (
              <button
                key={i}
                disabled={busy}
                onClick={() => act("record", { stall: i })}
              >
                {outcomeName(i)}
              </button>
            ))
          ) : (
            <p>Only the operator can record it.</p>
          )}
        </div>
      )}
      {live &&
        s.phase === "Live" &&
        end &&
        (role === "director" ? (
          <button disabled={busy} onClick={() => act("submit")}>
            Submit for review
          </button>
        ) : (
          <p>The performance is over. The director submits it next.</p>
        ))}
      {live &&
        s.phase === "Review" &&
        (role === "critic" ? (
          <button disabled={busy} onClick={() => act("publish")}>
            Publish
          </button>
        ) : (
          <p>The critic is reviewing. See the journal page for the evidence.</p>
        ))}
      {s.phase === "Published" && (
        <p>Published. This show can no longer change.</p>
      )}
      {playable && (
        <form className="instruction" onSubmit={(e) => e.preventDefault()}>
          <div className="row">
            {target.map((c, i) => (
              <label key={i}>
                Cube {LETTERS[i]}
                <select
                  value={c}
                  onChange={(e) =>
                    setTarget(
                      target.map((v, j) => (j === i ? +e.target.value : v)),
                    )
                  }
                >
                  {Array.from({ length: 18 }, (_, n) => (
                    <option key={n} value={n}>
                      {n} ({coord(n).join(",")})
                      {n === s.cells[i] ? " stay" : ""}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <label>
              Preview outcome
              <select
                value={outcome}
                onChange={(e) => setOutcome(+e.target.value)}
              >
                {[-1, ...moving].map((i) => (
                  <option key={i} value={i}>
                    {outcomeName(i)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <button
            type="button"
            onClick={() =>
              dispatch(
                ask({
                  as: "preview",
                  path: "api/show/" + id + "/check",
                  body: {
                    target,
                    stall: outcome,
                    ...(live ? {} : { at: +at }),
                  },
                }),
              )
            }
          >
            Preview privately
          </button>
          {role === "director" && live && s.phase === "Live" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => act("queue", { target })}
            >
              Queue for the operator
            </button>
          )}
          <button
            type="button"
            className="quiet"
            onClick={async () => {
              const r = await dispatch(
                ask({
                  as: "plan",
                  path: "api/show/" + id + "/plan" + (live ? "" : "?at=" + at),
                }),
              );
              if (r.payload?.target?.length) setTarget(r.payload.target);
            }}
          >
            Use the preferred move
          </button>
          <Answer of={answers.plan}>
            {(p) => (
              <p>
                {p.feasible ? (
                  <>
                    Preferred: {p.target.join(", ")}. Guaranteed:{" "}
                    <Pairs v={p.guaranteed} />.
                  </>
                ) : (
                  "No instruction keeps the guarantee from here."
                )}
              </p>
            )}
          </Answer>
        </form>
      )}
      <Answer of={answers.preview}>
        {(p) => (
          <div className="preview" role="region" aria-label="Private preview">
            <h3>Private preview, {p.outcome}. The live show has not moved.</h3>
            {p.reasons.length ? (
              <p role="alert">Would fail: {p.reasons.join("; ")}</p>
            ) : (
              <p>This outcome keeps every obligation on this beat.</p>
            )}
            {p.frame && (
              <>
                <p>
                  Asked {p.proposed.join(", ")}; realised{" "}
                  {p.frame.cells.join(", ")}. Moving:{" "}
                  {p.moving.join(", ") || "none"}. Total so far {p.frame.energy}{" "}
                  energy, {p.frame.loss} loss.
                </p>
                <Tower
                  pose={p.frame}
                  score={score}
                  cue={score.cues.find((c) => c.tick === p.frame.tick)}
                />
              </>
            )}
            <button
              className="quiet"
              onClick={() => dispatch(forget(["preview"]))}
            >
              Close preview
            </button>
          </div>
        )}
      </Answer>
    </section>
  );
}

export function PolicyPage() {
  const { id, at } = useOutletContext();
  const dispatch = useDispatch();
  const { show: s, answers } = useStage();
  const q = at === null ? "" : "?at=" + at,
    base = "api/show/" + id + "/";
  useEffect(() => {
    dispatch(ask({ as: "plan", path: base + "plan" + q }));
    dispatch(ask({ as: "choices", path: base + "analysis" + q }));
    dispatch(ask({ as: "certificate", path: base + "certificate" }));
    dispatch(ask({ as: "comparison", path: base + "comparison" }));
    dispatch(ask({ as: "placements", path: base + "placements" }));
  }, [id, at, s.version]);
  return (
    <>
      <section>
        <h2>Decision at beat {s.tick}</h2>
        <Answer of={answers.plan}>
          {(p) => (
            <>
              <p>
                {p.feasible ? (
                  <>
                    Move to{" "}
                    <b>{p.target.join(", ") || "nothing, the show is over"}</b>.
                    Whatever the operator reports, the rest costs at most{" "}
                    <Pairs v={p.guaranteed} />.
                  </>
                ) : (
                  "No instruction survives every permitted stall from here."
                )}
              </p>
              {p.feasible && p.worstBranch.length > 0 && (
                <p>
                  A worst branch:{" "}
                  {p.worstBranch
                    .map(
                      (b) =>
                        b.target.join("·") +
                        (b.outcome >= 0
                          ? " (" + outcomeName(b.outcome) + ")"
                          : ""),
                    )
                    .join(" → ")}
                </p>
              )}
              <p className="meta">
                Version {p.version}, score {p.score}, model {p.model}/
                {p.modelId}. {p.states} states, {p.milliseconds} ms,{" "}
                {p.peakMemoryMb} MB peak.
              </p>
            </>
          )}
        </Answer>
        <Answer of={answers.choices}>
          {(c) => (
            <>
              <p>
                {c.possible} instructions are possible; {c.guaranteed.length}{" "}
                keep the guarantee.
              </p>
              {c.guaranteed.length > 0 && (
                <table>
                  <thead>
                    <tr>
                      <th>Target</th>
                      <th>Energy</th>
                      <th>Loss</th>
                    </tr>
                  </thead>
                  <tbody>
                    {c.guaranteed.slice(0, 12).map((g) => (
                      <tr key={g.target.join()}>
                        <td>{g.target.join(", ")}</td>
                        <td>{g.value[0]}</td>
                        <td>{g.value[1]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
        </Answer>
      </section>
      <section>
        <h2>The whole policy</h2>
        <Answer of={answers.certificate} wait="Building the certificate">
          {(c) => (
            <>
              {c.feasible ? (
                <Branch c={c} at={c.root} usual={usualPath(c)} open />
              ) : (
                <Losing c={c} />
              )}
              <Save name={id + "-certificate.json"} data={c}>
                Download the certificate
              </Save>
            </>
          )}
        </Answer>
      </section>
      <section>
        <h2>Placements that match each cue</h2>
        <Answer of={answers.placements}>
          {(all) =>
            all.length ? (
              <table>
                <thead>
                  <tr>
                    <th>Beat</th>
                    <th>Occupied sets</th>
                    <th>Label assignments</th>
                    <th>Example</th>
                  </tr>
                </thead>
                <tbody>
                  {all.map((p) => (
                    <tr key={p.tick}>
                      <td>{p.tick}</td>
                      <td>{p.occupied.length}</td>
                      <td>{p.labelled.length}</td>
                      <td>{p.labelled[0]?.join(", ") || "unattainable"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p>This score has no cues.</p>
            )
          }
        </Answer>
      </section>
      <section>
        <h2>Against a director who chases the next picture</h2>
        <Answer of={answers.comparison}>
          {(g) => (
            <>
              <p>
                {g.firstDifference
                  ? "They first differ after beat " +
                    g.firstDifference.tick +
                    ": the other director asks for " +
                    g.firstDifference.greedy.join(", ") +
                    ", the policy for " +
                    g.firstDifference.preferred.join(", ") +
                    "."
                  : "They never differ on this score."}
              </p>
              <p>
                {g.failures.length} of {g.branches} endings fail for the other
                director.
              </p>
              <ul>
                {g.failures.slice(0, 6).map((f, i) => (
                  <li key={i}>
                    {f.branch}: {f.outcome} at beat {f.tick}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Answer>
      </section>
    </>
  );
}
const usualPath = (c) => {
  const out = {};
  for (let k = c.root; c.policy[k]; k = c.policy[k].next["-1"])
    out[k.split("|")[0]] = c.policy[k].target.join(", ");
  return out;
};
function Branch({ c, at, usual, open }) {
  const [shown, show] = useState(!!open);
  const n = c.policy[at],
    [tick, used, cells] = at.split("|");
  if (!n)
    return (
      <p className="ending">
        Beat {tick}: home at {cells.replaceAll(",", ", ")}. Success.
      </p>
    );
  const changed = used === "1" && usual[tick] !== n.target.join(", ");
  return (
    <div className="branch">
      <button
        type="button"
        className="quiet"
        aria-expanded={shown}
        onClick={() => show(!shown)}
      >
        {shown ? "−" : "+"} Beat {+tick + 1}: from {cells.replaceAll(",", ", ")}{" "}
        ask for {n.target.join(", ")}
      </button>{" "}
      <small>
        at most {n.value.join(", ")}
        {changed && <b className="changed-plan"> plan changed by the stall</b>}
      </small>
      {shown &&
        Object.entries(n.next)
          .sort((a, b) => a[0] - b[0])
          .map(([o, to]) => (
            <div key={o} className="outcome">
              <small>{outcomeName(+o)}</small>
              <Branch {...{ c, usual }} at={to} open={false} />
            </div>
          ))}
    </div>
  );
}
function Losing({ c }) {
  const n = c.losing[c.root];
  return (
    <>
      <p role="alert">
        This score cannot be guaranteed. {c.openingFaults.join("; ")}
      </p>
      {n?.targets && (
        <>
          <p>
            Every opening instruction is refuted (
            {Object.keys(n.targets).length} in all):
          </p>
          <ul className="refuted">
            {Object.entries(n.targets)
              .slice(0, 40)
              .map(([t, [o, why]]) => (
                <li key={t}>
                  {t.replaceAll(",", ", ")}: {outcomeName(o)},{" "}
                  {why.startsWith("losing:")
                    ? "leads to a losing state at beat " +
                      why.slice(7).split("|")[0]
                    : why.replace("violation: ", "")}
                </li>
              ))}
          </ul>
        </>
      )}
      <p>See the score page for the smallest concession.</p>
    </>
  );
}
function Save({ name, data, children }) {
  const save = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }),
    );
    a.download = name;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <button type="button" className="quiet" onClick={save}>
      {children}
    </button>
  );
}

const MaskEditor = ({ masks, onToggle, changed = [] }) => (
  <div className="views small">
    {masks.map((m, k) => {
      const w = 3,
        h = k === 2 ? 3 : 2;
      return (
        <article className="screen" key={k}>
          <h3>{SCREENS[k]}</h3>
          <div
            className="pixels"
            style={{ gridTemplateColumns: `repeat(${w},1fr)` }}
          >
            {Array.from({ length: w * h }, (_, p) => (
              <button
                type="button"
                key={p}
                disabled={!onToggle}
                aria-pressed={m.includes(p)}
                aria-label={
                  SCREENS[k] +
                  " pixel " +
                  p +
                  (changed.some((e) => e[1] === k && e[2] === p)
                    ? ", changed"
                    : "")
                }
                className={
                  "pixel " +
                  (m.includes(p) ? "dark " : "") +
                  (changed.some((e) => e[1] === k && e[2] === p)
                    ? "changed"
                    : "")
                }
                onClick={() => onToggle(k, p)}
              >
                {p}
              </button>
            ))}
          </div>
        </article>
      );
    })}
  </div>
);
export function ScorePage() {
  const { id } = useOutletContext();
  const dispatch = useDispatch(),
    navigate = useNavigate();
  const { score, answers, role } = useStage();
  const clean = ({ title, home, blocked, seal, haze, cues }) => ({
    title,
    home,
    blocked,
    seal,
    haze,
    cues,
  });
  const [draft, setDraft] = useState(() => clean(score));
  const [name, setName] = useState(id.slice(0, 32) + "-draft");
  const [next, setNext] = useState(id.slice(0, 30) + "-revised");
  useEffect(() => setDraft(clean(score)), [score.id]);
  const cue = (n, change) =>
    setDraft({
      ...draft,
      cues: draft.cues.map((c, i) => (i === n ? { ...c, ...change } : c)),
    });
  const numbers = (f) => (e) =>
    setDraft({
      ...draft,
      [f]: e.target.value.split(/[ ,]+/).filter(Boolean).map(Number),
    });
  const go = async (job, show) => {
    const r = await dispatch(ask(job));
    if (!r.error) navigate("/show/" + show + "/policy");
  };
  return (
    <>
      <section>
        <h2>Smallest concession</h2>
        <p>
          Finds the fewest pixel changes that make this score safe against a
          stall.
        </p>
        <button
          onClick={() =>
            dispatch(
              ask({ as: "concession", path: "api/show/" + id + "/concession" }),
            )
          }
        >
          Find the concession
        </button>
        <Answer of={answers.concession} wait="Searching">
          {(c) =>
            !c.edits ? (
              <p role="alert">No concession: {c.reason}</p>
            ) : !c.edits.length ? (
              <p>No change is needed. The score is already guaranteed.</p>
            ) : (
              <>
                <p>
                  <b>{c.edits.length} edits</b>:{" "}
                  {c.edits
                    .map(([t, k, p]) => `beat ${t} ${SCREENS[k]} pixel ${p}`)
                    .join("; ")}
                  .
                </p>
                {c.original.cues
                  .filter((q) => c.edits.some((e) => e[0] === q.tick))
                  .map((q) => {
                    const mine = c.edits.filter((e) => e[0] === q.tick);
                    return (
                      <div className="compare" key={q.tick}>
                        <div>
                          <h3>Beat {q.tick}, submitted</h3>
                          <MaskEditor masks={q.masks} changed={mine} />
                        </div>
                        <div>
                          <h3>Beat {q.tick}, proposed</h3>
                          <MaskEditor
                            masks={
                              c.score.cues.find((x) => x.tick === q.tick).masks
                            }
                            changed={mine}
                          />
                        </div>
                        <p>
                          {[0, 1, 2]
                            .map(
                              (k) =>
                                SCREENS[k] +
                                " audience: " +
                                (mine.some((e) => e[1] === k)
                                  ? "sees a change"
                                  : "unchanged"),
                            )
                            .join(". ")}
                          .
                        </p>
                      </div>
                    );
                  })}
                {role === "director" ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      go(
                        {
                          as: "accept",
                          path: "api/show/" + id + "/concession",
                          body: { show: next },
                        },
                        next,
                      );
                    }}
                  >
                    <label>
                      Name of the new show
                      <input
                        required
                        pattern="[a-z0-9\-]{1,40}"
                        value={next}
                        onChange={(e) => setNext(e.target.value)}
                      />
                    </label>
                    <button>Accept as a new revision</button>
                  </form>
                ) : (
                  <p>The director can accept this proposal.</p>
                )}
                <Answer of={answers.accept} wait="Creating the revision">
                  {() => null}
                </Answer>
              </>
            )
          }
        </Answer>
      </section>
      <section>
        <h2>Score editor</h2>
        <p>
          Your changes become a separate show. “{score.title}” is never altered.
        </p>
        <div className="row">
          <label>
            Title
            <input
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          </label>
          {["home", "blocked", "seal", "haze"].map((f) => (
            <label key={f + score.id}>
              {
                {
                  home: "Home cells, A first",
                  blocked: "Blocked cells",
                  seal: "Seal pixels",
                  haze: "Haze for each beat",
                }[f]
              }
              <input defaultValue={draft[f].join(", ")} onBlur={numbers(f)} />
            </label>
          ))}
        </div>
        {draft.cues.map((c, n) => (
          <fieldset key={n}>
            <legend>Cue {n + 1}</legend>
            <label className="short">
              Beat
              <input
                type="number"
                min="1"
                max={draft.haze.length}
                value={c.tick}
                onChange={(e) => cue(n, { tick: +e.target.value })}
              />
            </label>
            <MaskEditor
              masks={c.masks}
              onToggle={(k, p) =>
                cue(n, {
                  masks: c.masks.map((m, j) =>
                    j !== k
                      ? m
                      : m.includes(p)
                        ? m.filter((v) => v !== p)
                        : [...m, p].sort((a, b) => a - b),
                  ),
                })
              }
            />
            <button
              type="button"
              className="quiet"
              onClick={() =>
                setDraft({
                  ...draft,
                  cues: draft.cues.filter((_, i) => i !== n),
                })
              }
            >
              Remove cue {n + 1}
            </button>
          </fieldset>
        ))}
        <button
          type="button"
          className="quiet"
          disabled={(draft.cues.at(-1)?.tick || 0) >= draft.haze.length}
          onClick={() =>
            setDraft({
              ...draft,
              cues: [
                ...draft.cues,
                {
                  tick: (draft.cues.at(-1)?.tick || 0) + 1,
                  masks: [[], [], []],
                },
              ],
            })
          }
        >
          Add a cue
        </button>
        {role === "director" ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              go(
                {
                  as: "create",
                  path: "api/scores",
                  body: { score: draft, show: name },
                },
                name,
              );
            }}
          >
            <label>
              Name of the new show
              <input
                required
                pattern="[a-z0-9\-]{1,40}"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <button>Create the show and analyse it</button>
          </form>
        ) : (
          <p>Only the director can create a show.</p>
        )}
        <Answer of={answers.create} wait="Creating">
          {() => null}
        </Answer>
      </section>
    </>
  );
}

export function JournalPage() {
  const { id, goTo, at } = useOutletContext();
  const dispatch = useDispatch();
  const { events, score, answers, show } = useStage();
  return (
    <>
      <section className="no-print">
        <h2>Journal</h2>
        {!events.length && <p>No decision has been accepted yet.</p>}
        {events.length > 0 && (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Version</th>
                  <th>Actor</th>
                  <th>Decision</th>
                  <th>Detail</th>
                  <th>Cells</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr
                    key={e.version}
                    className={
                      String(at) === String(e.version) ? "current" : ""
                    }
                  >
                    <td>
                      <button
                        className="quiet"
                        onClick={() => goTo(e.version, "stage")}
                      >
                        v{e.version}
                      </button>
                    </td>
                    <td>{e.actor}</td>
                    <td>{e.command.action}</td>
                    <td>
                      {e.command.target?.join(", ") ??
                        (e.command.stall !== undefined
                          ? outcomeName(e.command.stall)
                          : "")}
                    </td>
                    <td>{e.snapshot.cells.join(", ")}</td>
                    <td>{new Date(e.at).toLocaleTimeString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Save name={id + ".json"} data={events}>
          Export the journal
        </Save>
        <button
          onClick={() =>
            dispatch(ask({ as: "review", path: "api/show/" + id + "/review" }))
          }
        >
          Verify and write the report
        </button>
      </section>
      <Answer of={answers.review} wait="Replaying the journal">
        {(r) => (
          <section className="report">
            <h2>Critic's report: {score.title}</h2>
            <p>
              Show {r.show}, version {r.version}, {r.phase}. Score {r.scoreId}.
              Model {r.model}.
            </p>
            <table>
              <tbody>
                <tr>
                  <th>Opening pose</th>
                  <td>
                    {r.score.home.join(", ")}; blocked{" "}
                    {r.score.blocked.join(", ") || "none"}; seal{" "}
                    {r.score.seal.join(", ")}
                  </td>
                </tr>
                <tr>
                  <th>Journal</th>
                  <td>{r.journal}</td>
                </tr>
                <tr>
                  <th>Total</th>
                  <td>
                    <Pairs v={r.total} />
                  </td>
                </tr>
                <tr>
                  <th>Promised at most</th>
                  <td>
                    <Pairs v={r.guaranteed} />
                  </td>
                </tr>
                <tr>
                  <th>Within the promise</th>
                  <td>
                    {r.withinGuarantee ? "Yes" : "No"}
                    {show.phase !== "Published" && show.phase !== "Review"
                      ? " so far"
                      : ""}
                  </td>
                </tr>
                <tr>
                  <th>Policy</th>
                  <td>
                    {r.performance}
                    {r.deviations
                      .map(
                        (d) =>
                          `; beat ${d.beat} chose ${d.chosen.join(",")} instead of ${d.preferred.join(",")}`,
                      )
                      .join("")}
                  </td>
                </tr>
              </tbody>
            </table>
            <table>
              <thead>
                <tr>
                  <th>Beat</th>
                  <th>Version</th>
                  <th>Outcome</th>
                  <th>Cells</th>
                  <th>Energy</th>
                  <th>Loss</th>
                </tr>
              </thead>
              <tbody>
                {r.beats.map((b) => (
                  <tr key={b.beat}>
                    <td>{b.beat}</td>
                    <td>{b.version}</td>
                    <td>{outcomeName(b.outcome)}</td>
                    <td>{b.cells.join(", ")}</td>
                    <td>{b.energy}</td>
                    <td>{b.loss}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="no-print">
              <button onClick={() => print()}>Print</button>
              <Save name={id + "-report.json"} data={r}>
                Save as JSON
              </Save>
            </div>
          </section>
        )}
      </Answer>
    </>
  );
}

export function CaretakerPage() {
  const dispatch = useDispatch();
  const [stall, setStall] = useState(-1);
  const answer = useSelector((s) => s.stage.answers.caretaker);
  useEffect(() => {
    dispatch(
      ask({
        as: "caretaker",
        path: "api/caretaker",
        body: { target: [3, 2, 16], stall },
      }),
    );
  }, [stall]);
  return (
    <section>
      <h2>The caretaker's photograph</h2>
      <p>
        Cubes start at cells 0, 2 and 16. Cube A is asked to move to cell 3. The
        seal is pixels 0, 1 and 2. This studio belongs to neither public show.
      </p>
      <label className="short">
        What the operator reported
        <select value={stall} onChange={(e) => setStall(+e.target.value)}>
          <option value={-1}>All moved</option>
          <option value={0}>Stall of A</option>
        </select>
      </label>
      <Answer of={answer} wait="Developing the plate">
        {(r) => (
          <>
            <div className="views">
              <div>
                <p>First frame alone</p>
                <Screen k={3} cells={[0, 2, 16]} seal={[0, 1, 2]} />
              </div>
              <div>
                <p>Second frame alone</p>
                <Screen k={3} cells={r.frame.cells} seal={[0, 1, 2]} />
              </div>
              <div>
                <p>What the wall shows</p>
                <Screen
                  k={3}
                  cells={r.frame.cells}
                  prior={r.frame.prior}
                  seal={[0, 1, 2]}
                />
              </div>
            </div>
            <p role="status">
              <b>
                {r.reasons.length ? "The seal appears." : "No seal appears."}
              </b>{" "}
              Visible marks: {r.wall.visible.join(", ")}.
            </p>
            <p>
              A cube at (x, y, z) marks x + y + 5z. At cell 0, A marks 0. At
              cell 3 it marks 1. B marks 2 and C marks 8 in both frames.
            </p>
            <p>
              {r.reasons.length
                ? "Neither frame contains the seal. The wall keeps A's old mark at 0 while A makes its new mark at 1, and B supplies 2. Together they look like the seal."
                : "A never left cell 0, so there is no mark at 1 and the seal cannot form."}
            </p>
            <p>
              The instruction was the same both times. Only the operator's
              receipt says whether A moved, so the photograph cannot be
              explained without it.
            </p>
          </>
        )}
      </Answer>
      <Legend />
    </section>
  );
}
