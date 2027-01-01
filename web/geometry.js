export const LETTERS = ["A", "B", "C", "D"];
export const SCREENS = ["East", "West", "Roof", "Salt wall"];
export const SHAPES = [
  [3, 2],
  [3, 2],
  [3, 3],
  [5, 2],
];
export const coord = (c) => [c % 3, Math.floor(c / 3) % 3, Math.floor(c / 9)];
export const shadow = (c) => {
  const [x, y, z] = coord(c);
  return [x + 3 * z, y + 3 * z, x + 3 * y, x + y + 5 * z];
};
/** Labels of the cubes that darken one pixel. */
export const castBy = (cells, screen, pixel) =>
  (cells || [])
    .map((c, i) => (shadow(c)[screen] === pixel ? LETTERS[i] : ""))
    .filter(Boolean);
export const lit = (cells, screen) => [
  ...new Set(cells.map((c) => shadow(c)[screen])),
];
export const outcomeName = (i) =>
  i === undefined || i < 0 ? "All moved" : "Stall of " + LETTERS[i];
/** Beats completed so far, each tied to the version that recorded it. */
export function frames(events, home) {
  const out = [{ tick: 0, version: 0, cells: home, prior: null }];
  let asked = null;
  for (const e of events) {
    if (e.command.action === "queue") asked = e.command.target;
    if (e.command.action === "record")
      out.push({
        tick: e.snapshot.tick,
        version: e.version,
        cells: e.snapshot.cells,
        prior: e.snapshot.prior,
        target: asked,
        stall: e.command.stall,
        energy: e.snapshot.energy,
        loss: e.snapshot.loss,
      });
  }
  return out;
}
