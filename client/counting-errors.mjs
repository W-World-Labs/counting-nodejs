// Optional browser client. Use the project's write-only token, never a report password.
function clean25(msg, stack) {
  msg = msg.replace(new RegExp("[\\r\\n\\u2028\\u2029].*", "gisu"), "");
  msg = msg.replace(
    new RegExp(
      "[\\x00-\\x1f\\x7f\\u200b-\\u200f\\u202a-\\u202e\\u2066-\\u2069]",
      "gisu",
    ),
    " ",
  );
  msg = msg.replace(
    new RegExp(
      "(?:bearer|[a-z0-9_.-]{1,60}\\s*=|basic\\s|authorization|cookie|session(?:id)?|passwd|password|passphrase|pwd\\b|secret|token|api[ _-]?key|access[ _-]?key|private[ _-]?key|credential|signature|client[ _-]?id|\u5bc6\u94a5|\u5bc6\u7801|\u53e3\u4ee4|\u4ee4\u724c|\u9a8c\u8bc1\u7801|\u8eab\u4efd\u8bc1|\u624b\u673a\u53f7|\u7528\u6237[\u540d\u59d3]|\u90ae\u7bb1|\u7535\u8bdd|\u4f4f\u5740|\u5730\u5740|\u59d3\u540d|-----BEGIN|\\bsk[-_]|gh[pousr]_|github_pat_|AKIA|ASIA[A-Z0-9]|xox[baprs]-|eyJ[A-Za-z0-9_-]{4}|[A-Za-z0-9_-]{24}|[0-9]{6}).*",
      "gisu",
    ),
    "[redacted]",
  );
  msg = msg.replace(
    new RegExp("[\"'`\u201c\u2018<\\{\\[].*", "gisu"),
    "[redacted]",
  );
  msg = msg.replace(
    new RegExp(
      "(?<!\\S)\\S*(?:@|://|[/\\\\]|[?#%=]|\\b(?:[0-9]{1,3}\\.){3}[0-9]{1,3}|[a-f0-9]*:[a-f0-9]*:|[A-Z0-9_-]+\\.[A-Z0-9_-]+\\.[A-Z0-9_-]+)\\S*",
      "gisu",
    ),
    "[redacted]",
  );
  msg = msg.replace(
    new RegExp("(?:\\+?[0-9][() .-]*){6,}", "gisu"),
    "[redacted]",
  );
  msg = msg.replace(
    new RegExp(
      "[^a-zA-Z0-9_.:() ,!\\[\\]\\-\u4e00-\u9fff\u3002\uff0c\uff1a\uff01\u3001]+",
      "gisu",
    ),
    " ",
  );
  msg = msg.replace(new RegExp(" +", "gisu"), " ");
  const frames = [];
  for (const line of stack.split(/[\r\n]+/)) {
    const py = new RegExp(
      '^\\s*File "(?:[^"]*[/\\\\])?([A-Za-z0-9_.-]{1,72}\\.py)", line ([0-9]{1,7})(?:, in ([A-Za-z_$][A-Za-z0-9_$.]{0,47}))?\\s*$',
      "iu",
    ).exec(line);
    const m =
      py ||
      new RegExp(
        "(?:^|[\\s/\\\\(@])([A-Za-z0-9_$.-]{1,72}\\.(?:[cm]?[jt]sx?|vue|svelte|php|py|rs|go|java|kt|rb|cs|cpp|c|html|wasm|dart|swift))(?:(?:[?#])[^\\s()]*?)?(:[0-9]{1,7}(?::[0-9]{1,7})?)\\)?\\s*$",
        "iu",
      ).exec(line);
    if (!m) continue;
    const fn =
      (py
        ? py[3]
        : new RegExp(
            "^\\s*(?:at (?:async |new )?)?([A-Za-z_$][A-Za-z0-9_$.]{0,47})(?:\\s+\\(|\\s*@)",
            "iu",
          ).exec(line)?.[1]) || "";
    if (sensitive25(fn + " " + m[1])) continue;
    frames.push((fn ? fn + " @ " : "") + m[1] + (py ? ":" : "") + m[2]);
    if (frames.length >= 10) break;
  }
  return {
    message: Array.from(msg.trim()).slice(0, 300).join(""),
    stack: frames.join("\n"),
  };
}
function sensitive25(value) {
  return new RegExp(
    "(?:bearer|[a-z0-9_.-]{1,60}\\s*=|basic\\s|authorization|cookie|session(?:id)?|passwd|password|passphrase|pwd\\b|secret|token|api[ _-]?key|access[ _-]?key|private[ _-]?key|credential|signature|client[ _-]?id|\u5bc6\u94a5|\u5bc6\u7801|\u53e3\u4ee4|\u4ee4\u724c|\u9a8c\u8bc1\u7801|\u8eab\u4efd\u8bc1|\u624b\u673a\u53f7|\u7528\u6237[\u540d\u59d3]|\u90ae\u7bb1|\u7535\u8bdd|\u4f4f\u5740|\u5730\u5740|\u59d3\u540d|-----BEGIN|\\bsk[-_]|gh[pousr]_|github_pat_|AKIA|ASIA[A-Z0-9]|xox[baprs]-|eyJ[A-Za-z0-9_-]{4}|[A-Za-z0-9_-]{24}|[0-9]{6})",
    "iu",
  ).test(value);
}

export function observeErrors({
  project,
  token,
  component = "web",
  release = "dev",
  origin = location.origin,
}) {
  if (!origin.startsWith("https://") || new URL(origin).origin !== origin)
    throw new TypeError("Unknown Counting host");
  if (
    !/^[A-Za-z0-9_-]{1,64}$/.test(project) ||
    !/^[a-f0-9]{64}$/.test(token) ||
    !/^[A-Za-z0-9_.-]{1,48}$/.test(component) ||
    !/^[A-Za-z0-9_.-]{1,32}$/.test(release)
  )
    throw new TypeError("Invalid Counting configuration");
  let left = 20,
    reset = 0,
    enabled = true;
  function send(error, code, line = 0) {
    if (!enabled) return;
    const now = Date.now();
    if (now >= reset) {
      left = 20;
      reset = now + 60000;
    }
    if (left-- <= 0) return;
    let type = "Error";
    try {
      if (
        [
          "TypeError",
          "ReferenceError",
          "RangeError",
          "SyntaxError",
          "URIError",
          "EvalError",
          "AggregateError",
        ].includes(error?.name)
      )
        type = error.name;
    } catch {}
    if (!Number.isInteger(line) || line < 0 || line > 9999999) line = 0;
    try {
      let detail = {};
      try {
        const message = typeof error === "string" ? error : error?.message;
        detail = clean25(
          typeof message === "string" ? message.slice(0, 4096) : "",
          typeof error?.stack === "string" ? error.stack.slice(0, 8192) : "",
        );
      } catch {}
      fetch(origin + "/error", {
        method: "POST",
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project,
          token,
          type,
          code,
          line,
          component,
          release,
          ...detail,
        }),
      })
        .then((r) => {
          if (r.status === 403) stop();
          if (r.status === 429) {
            left = 0;
            reset = Date.now() + 60000;
          }
        })
        .catch(() => {});
    } catch {}
  }
  const sync = (e) => send(e.error, "UNCAUGHT", e.lineno);
  const asyncError = (e) => send(e.reason, "UNHANDLED_PROMISE");
  function stop() {
    enabled = false;
    window.removeEventListener("error", sync);
    window.removeEventListener("unhandledrejection", asyncError);
  }
  window.addEventListener("error", sync);
  window.addEventListener("unhandledrejection", asyncError);
  return stop;
}
