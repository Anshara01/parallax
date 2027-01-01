import React, { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Provider, useDispatch, useSelector } from "react-redux";
import {
  BrowserRouter,
  Navigate,
  NavLink,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import "./style.css";
import { dismiss, refresh, send, signIn, signOut, store } from "./store";
import {
  CaretakerPage,
  JournalPage,
  PolicyPage,
  ScorePage,
  StagePage,
} from "./pages";

const ROLES = ["director", "operator", "critic"];
function SignIn() {
  const dispatch = useDispatch(),
    notice = useSelector((s) => s.session.notice);
  const [name, setName] = useState("director"),
    [password, setPassword] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <main className="login">
      <p className="brand">Parallax</p>
      <h1>Take your desk</h1>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          await dispatch(signIn({ name, password }));
          setBusy(false);
        }}
      >
        <label>
          Desk
          <select value={name} onChange={(e) => setName(e.target.value)}>
            {ROLES.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
        <label>
          Password
          <input
            type="password"
            autoComplete="current-password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <button disabled={busy}>{busy ? "Signing in" : "Sign in"}</button>
      </form>
      <p role="alert">{notice}</p>
    </main>
  );
}
function Shell() {
  const { role, token } = useSelector((s) => s.session);
  const dispatch = useDispatch(),
    navigate = useNavigate();
  const { pathname } = useLocation();
  const current = /^\/show\/([a-z0-9-]+)/.exec(pathname)?.[1] || "night";
  const [name, setName] = useState(current);
  useEffect(() => setName(current), [current]);
  // The address is kept while signed out, so the same view returns afterwards.
  if (!token) return <SignIn />;
  return (
    <>
      <header>
        <p className="brand">Parallax</p>
        <form
          className="jump"
          onSubmit={(e) => {
            e.preventDefault();
            navigate("/show/" + name + "/stage");
          }}
        >
          <label>
            Show{" "}
            <input
              required
              pattern="[a-z0-9\-]{1,40}"
              title="1 to 40 lowercase letters, digits or hyphens"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <button className="quiet">Go</button>
        </form>
        <p>
          {role}{" "}
          <button className="quiet" onClick={() => dispatch(signOut())}>
            Sign out
          </button>
        </p>
      </header>
      <nav className="tabs" aria-label="Pages">
        {["stage", "score", "policy", "journal"].map((p) => (
          <NavLink key={p} to={"/show/" + current + "/" + p}>
            {p}
          </NavLink>
        ))}
        <NavLink to="/caretaker">caretaker</NavLink>
      </nav>
      <main>
        <Outlet />
      </main>
    </>
  );
}
function Show() {
  const { id } = useParams(),
    [params] = useSearchParams();
  const at = params.get("at");
  const dispatch = useDispatch(),
    navigate = useNavigate(),
    { pathname } = useLocation();
  const {
    show: s,
    score,
    link,
    outcome,
    command,
    key,
  } = useSelector((x) => x.stage);
  const load = useCallback(() => dispatch(refresh({ id, at })), [id, at]);
  useEffect(() => {
    dispatch(dismiss());
    load();
    const t = setInterval(load, 3000); // other desks appear within seconds
    return () => clearInterval(t);
  }, [load]);
  const goTo = (version, page) =>
    navigate(
      "/show/" +
        id +
        "/" +
        (page || pathname.split("/")[3]) +
        (version === null ? "" : "?at=" + version),
    );
  const retry = async (c) => {
    await dispatch(send(c));
    load();
  };
  useEffect(() => {
    if (outcome?.kind === "accepted") load();
  }, [outcome]);
  if (!s || !score || key.split("@")[0] !== id)
    return (
      <p role="status">
        {link === "offline"
          ? "The tower cannot be reached. Trying again…"
          : outcome?.text || "Opening the stage…"}{" "}
        {outcome?.kind === "refused" && at !== null && (
          <button onClick={() => goTo(null)}>Go to live</button>
        )}
      </p>
    );
  return (
    <>
      <h1>{score.title}</h1>
      <dl className="rail">
        <div>
          <dt>Phase</dt>
          <dd data-testid="phase">{s.phase}</dd>
        </div>
        <div>
          <dt>Version</dt>
          <dd data-testid="version">
            {s.version}
            {s.version !== s.latest && " of " + s.latest}
          </dd>
        </div>
        <div>
          <dt>Beat</dt>
          <dd>
            {s.tick} of {score.haze.length}
          </dd>
        </div>
        <div>
          <dt>Energy</dt>
          <dd>{s.energy}</dd>
        </div>
        <div>
          <dt>Loss</dt>
          <dd>{s.loss}</dd>
        </div>
        <div>
          <dt>Stall</dt>
          <dd>{s.fault ? "used" : "still possible"}</dd>
        </div>
        <div>
          <dt>View</dt>
          <dd className={link}>
            {link === "offline"
              ? "offline, last known"
              : at === null
                ? "live"
                : "pinned"}
          </dd>
        </div>
      </dl>
      {s.parent && (
        <p>
          Revised from{" "}
          <NavLink to={"/show/" + s.parent + "/score"}>{s.parent}</NavLink>.
        </p>
      )}
      {outcome && (
        <div
          className={"notice " + outcome.kind}
          role={outcome.kind === "refused" ? "alert" : "status"}
        >
          <span>{outcome.text}</span>
          {outcome.kind === "unconfirmed" && (
            <button onClick={() => retry(command)}>
              Retry the same command
            </button>
          )}
          {outcome.kind !== "pending" && (
            <button className="quiet" onClick={() => dispatch(dismiss())}>
              Close
            </button>
          )}
        </div>
      )}
      <Outlet context={{ id, at, goTo }} />
    </>
  );
}
createRoot(document.getElementById("root")).render(
  <Provider store={store}>
    <BrowserRouter>
      <Routes>
        <Route element={<Shell />}>
          <Route path="/show/:id" element={<Show />}>
            <Route index element={<Navigate to="stage" replace />} />
            <Route path="stage" element={<StagePage />} />
            <Route path="score" element={<ScorePage />} />
            <Route path="policy" element={<PolicyPage />} />
            <Route path="journal" element={<JournalPage />} />
          </Route>
          <Route path="/caretaker" element={<CaretakerPage />} />
          <Route
            path="*"
            element={<Navigate to="/show/night/stage" replace />}
          />
        </Route>
      </Routes>
    </BrowserRouter>
  </Provider>,
);
