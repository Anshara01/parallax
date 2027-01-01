import React from "react";
import {
  LETTERS,
  SCREENS,
  SHAPES,
  castBy,
  coord,
  lit,
  shadow,
} from "./geometry";

/** One projection. `want` outlines requested pixels, `pick` is the selection. */
export function Screen({ k, cells, prior, want, seal, pick, onPick, changed }) {
  const [w, h] = SHAPES[k];
  const now = lit(cells, k),
    old = k === 3 && prior ? lit(prior, k) : [];
  const chosen =
    pick?.cube !== undefined ? shadow(cells[pick.cube])[k] : undefined;
  return (
    <article className="screen">
      <h3>{SCREENS[k]}</h3>
      <div
        className="pixels"
        style={{ gridTemplateColumns: `repeat(${w},1fr)` }}
      >
        {Array.from({ length: w * h }, (_, p) => {
          const fresh = now.includes(p),
            kept = old.includes(p),
            who = castBy(cells, k, p),
            before = kept ? castBy(prior, k, p) : [];
          const words = [
            SCREENS[k] + " pixel " + p,
            fresh ? "dark, cast by " + who.join(" and ") : "",
            kept ? "previous beat: " + before.join(" and ") : "",
            !fresh && !kept ? "light" : "",
            want?.includes(p) ? "requested by the cue" : "",
            seal?.includes(p) ? "part of the seal" : "",
          ].filter(Boolean);
          const state =
            fresh && kept ? "both" : fresh ? "dark" : kept ? "kept" : "";
          return (
            <button
              type="button"
              key={p}
              className={[
                "pixel",
                state,
                want?.includes(p) ? "want" : "",
                seal?.includes(p) ? "seal" : "",
                changed?.includes(p) ? "changed" : "",
                chosen === p || (pick?.screen === k && pick.pixel === p)
                  ? "chosen"
                  : "",
              ].join(" ")}
              aria-label={words.join(", ")}
              title={words.join(", ")}
              disabled={!onPick || (!fresh && !kept)}
              onClick={() => onPick({ screen: k, pixel: p })}
            >
              {who.join("") || before.join("").toLowerCase() || p}
            </button>
          );
        })}
      </div>
    </article>
  );
}
export function Level({ z, cells, blocked = [], target, pick, onPick }) {
  const ray =
    pick?.screen !== undefined
      ? Array.from({ length: 18 }, (_, c) => c).filter(
          (c) => shadow(c)[pick.screen] === pick.pixel,
        )
      : [];
  return (
    <article className="screen">
      <h3>{z ? "Upper level" : "Lower level"}</h3>
      <div className="pixels" style={{ gridTemplateColumns: "repeat(3,1fr)" }}>
        {Array.from({ length: 9 }, (_, i) => {
          const c = i + 9 * z,
            cube = cells.indexOf(c),
            going = target ? target.indexOf(c) : -1,
            no = blocked.includes(c);
          const text =
            "Cell " +
            c +
            " (" +
            coord(c).join(", ") +
            ")" +
            (cube >= 0
              ? ", cube " + LETTERS[cube]
              : no
                ? ", blocked"
                : ", empty") +
            (going >= 0 && going !== cube
              ? ", " + LETTERS[going] + " is asked to move here"
              : "");
          return (
            <button
              type="button"
              key={c}
              className={[
                "pixel",
                cube >= 0 ? "cube" : "",
                no ? "blocked" : "",
                ray.includes(c) ? "ray" : "",
                pick?.cube === cube && cube >= 0 ? "chosen" : "",
              ].join(" ")}
              aria-label={text}
              title={text}
              disabled={!onPick || cube < 0}
              onClick={() => onPick({ cube })}
            >
              {cube >= 0
                ? LETTERS[cube]
                : going >= 0
                  ? "→" + LETTERS[going]
                  : no
                    ? "×"
                    : c}
            </button>
          );
        })}
      </div>
    </article>
  );
}
/** Both levels and all four projections of one pose. */
export function Tower({ pose, score, cue, pick, onPick, target }) {
  return (
    <div className="views">
      {[0, 1].map((z) => (
        <Level
          key={z}
          {...{ z, pick, onPick, target }}
          cells={pose.cells}
          blocked={score.blocked}
        />
      ))}
      {[0, 1, 2, 3].map((k) => (
        <Screen
          key={"s" + k}
          {...{ k, pick, onPick }}
          cells={pose.cells}
          prior={pose.prior}
          want={k < 3 ? cue?.masks[k] : undefined}
          seal={k === 3 ? score.seal : undefined}
        />
      ))}
    </div>
  );
}
export function Selection({ pick, pose, clear }) {
  if (!pick)
    return (
      <p className="hint">Select a cube or a dark pixel to trace its light.</p>
    );
  let text;
  if (pick.cube !== undefined) {
    const rest = pose.cells.filter((_, i) => i !== pick.cube),
      s = shadow(pose.cells[pick.cube]);
    text =
      "Cube " +
      LETTERS[pick.cube] +
      " casts " +
      s
        .map(
          (p, k) =>
            SCREENS[k] +
            " " +
            p +
            (rest.length && lit(rest, k).includes(p)
              ? " (stays dark without it)"
              : " (goes light without it)"),
        )
        .join(", ") +
      ".";
  } else {
    const now = castBy(pose.cells, pick.screen, pick.pixel),
      old = pick.screen === 3 ? castBy(pose.prior, 3, pick.pixel) : [];
    text =
      SCREENS[pick.screen] +
      " pixel " +
      pick.pixel +
      ": " +
      (now.length
        ? "cast now by " + now.join(" and ")
        : "no cube casts it now") +
      (old.length
        ? "; kept from the previous beat by " + old.join(" and ")
        : "") +
      ".";
  }
  return (
    <p className="hint" role="status">
      {text}{" "}
      <button type="button" className="quiet" onClick={clear}>
        Clear
      </button>
    </p>
  );
}
export const Legend = () => (
  <p className="legend">
    <i className="dark" /> dark now <i className="kept" /> kept from the
    previous beat <i className="both" /> both <i className="want" /> requested{" "}
    <i className="seal" /> seal
  </p>
);
export const Pairs = ({ v }) =>
  v ? (
    <b>
      {v[0]} energy, {v[1]} loss
    </b>
  ) : (
    <b>none</b>
  );
export function Answer({ of, wait = "Calculating", children }) {
  if (!of) return null;
  if (of.loading) return <p role="status">{wait}…</p>;
  if (of.error) return <p role="alert">{of.error}</p>;
  return children(of.data);
}
