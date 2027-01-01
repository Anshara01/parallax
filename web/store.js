import {
  configureStore,
  createAsyncThunk,
  createSlice,
} from "@reduxjs/toolkit";

/** Each browser tab is one desk, so the session lives in sessionStorage. */
const saved = () => {
  try {
    return JSON.parse(sessionStorage.getItem("desk")) || {};
  } catch {
    return {};
  }
};
const keep = (v) => {
  try {
    sessionStorage.setItem("desk", JSON.stringify(v));
  } catch {
    /* private mode: the desk lasts until the page closes */
  }
};

export async function call(getState, path, body) {
  let res;
  try {
    res = await fetch("/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + getState().session.token,
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    });
  } catch {
    throw { offline: true, message: "No connection to the tower" };
  }
  const data = await res.json().catch(() => null);
  if (!res.ok)
    throw {
      status: res.status,
      offline: res.status >= 502 || (!data && res.status >= 500),
      message: [].concat(data?.message || "Error " + res.status).join("; "),
    };
  return data;
}
const thunk = (name, fn) =>
  createAsyncThunk(name, async (arg, api) => {
    try {
      return await fn(arg, api);
    } catch (e) {
      return api.rejectWithValue({
        status: e.status,
        offline: !!e.offline,
        message: e.message,
      });
    }
  });

export const signIn = thunk("signIn", (form, { getState }) =>
  call(getState, "login", form),
);
export const signOut = thunk("signOut", (_, { getState }) =>
  call(getState, "logout", {}),
);
export const refresh = thunk("refresh", async ({ id, at }, { getState }) => {
  const q = at === null ? "" : "?at=" + at;
  const [show, events, score] = await Promise.all([
    call(getState, "api/show/" + id + q),
    call(getState, "api/show/" + id + "/events"),
    call(getState, "api/score?show=" + id),
  ]);
  return { show, events, score };
});
/** Sends a command. A retry reuses the same key, so it can count only once. */
export const send = thunk("send", async (command, { getState }) => {
  const { show, ...body } = command;
  return call(getState, "api/show/" + show, body);
});
/** Any other answer, kept under a name: plan, preview, review and so on. */
export const ask = thunk("ask", ({ path, body }, { getState }) =>
  call(getState, path, body),
);

const session = createSlice({
  name: "session",
  initialState: { role: null, token: "", notice: "", ...saved() },
  reducers: {},
  extraReducers: (b) =>
    b
      .addCase(signIn.fulfilled, (_, { payload }) => ({
        role: payload.role,
        token: payload.token,
        notice: "",
      }))
      .addCase(signIn.rejected, (s, a) => {
        s.notice = a.payload.message;
      })
      .addCase(signOut.pending, (s) => s)
      .addMatcher(
        (a) =>
          a.type === "signOut/fulfilled" ||
          (a.type.endsWith("/rejected") &&
            a.payload?.status === 401 &&
            a.type !== "signIn/rejected"),
        (s, a) => ({
          role: null,
          token: "",
          notice:
            a.type === "signOut/fulfilled"
              ? "You signed out."
              : a.payload.message + ". Sign in to continue from this page.",
        }),
      ),
});

const emptyStage = {
  key: "",
  show: null,
  events: [],
  score: null,
  link: "connecting",
  command: null, // the command on its way, or waiting for a retry
  outcome: null, // accepted, refused or unconfirmed
  answers: {},
};
const stage = createSlice({
  name: "stage",
  initialState: emptyStage,
  reducers: {
    forget: (s, a) => {
      for (const k of a.payload) delete s.answers[k];
    },
    dismiss: (s) => {
      s.outcome = null;
      s.command = null;
    },
  },
  extraReducers: (b) =>
    b
      .addCase(refresh.pending, (s, { meta: { arg } }) => {
        if (s.key.split("@")[0] !== arg.id) Object.assign(s, emptyStage);
        s.key = arg.id + "@" + (arg.at ?? "live");
      })
      .addCase(refresh.fulfilled, (s, { payload, meta: { arg } }) => {
        // Ignore an answer for a view the reader has already left.
        if (s.key !== arg.id + "@" + (arg.at ?? "live")) return;
        const moved = s.show && payload.show.version !== s.show.version;
        Object.assign(s, payload, { link: "online" });
        if (moved) s.answers = {};
      })
      .addCase(refresh.rejected, (s, a) => {
        if (a.payload.offline) s.link = "offline";
        else {
          s.link = "online";
          s.outcome = { kind: "refused", text: a.payload.message };
        }
      })
      .addCase(send.pending, (s, { meta: { arg } }) => {
        s.command = arg;
        s.outcome = { kind: "pending", text: "Sending " + arg.action };
      })
      .addCase(send.fulfilled, (s, { payload, meta: { arg } }) => {
        s.command = null;
        s.answers = {};
        s.outcome = {
          kind: "accepted",
          text:
            arg.action +
            " accepted as version " +
            payload.version +
            (payload.replayed ? " (it had already been recorded)" : ""),
        };
      })
      .addCase(send.rejected, (s, a) => {
        if (a.payload.offline) {
          s.link = "offline";
          s.outcome = {
            kind: "unconfirmed",
            text: "The reply was lost. Retry to learn whether it was accepted.",
          };
        } else {
          s.command = null;
          s.outcome = { kind: "refused", text: a.payload.message };
        }
      })
      .addCase(ask.pending, (s, { meta: { arg } }) => {
        s.answers[arg.as] = { loading: true };
      })
      .addCase(ask.fulfilled, (s, { payload, meta: { arg } }) => {
        s.answers[arg.as] = { data: payload };
      })
      .addCase(ask.rejected, (s, { payload, meta: { arg } }) => {
        s.answers[arg.as] = { error: payload.message };
      }),
});
export const { forget, dismiss } = stage.actions;
export const store = configureStore({
  reducer: { session: session.reducer, stage: stage.reducer },
  middleware: (d) => d({ serializableCheck: false, immutableCheck: false }),
});
store.subscribe(() => {
  const { role, token } = store.getState().session;
  keep({ role, token });
});
