const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { randomBytes } = require("node:crypto");
const fs = require("node:fs"),
  https = require("node:https"),
  net = require("node:net");
test(
  "isolated private project, pixel, telemetry and redaction",
  { timeout: 30000 },
  async (t) => {
    const tmp = fs.mkdtempSync("/tmp/count-test-");
    const listener = net.createServer().listen(0, "127.0.0.1");
    await once(listener, "listening");
    const port = listener.address().port;
    await new Promise((r) => listener.close(r));
    const origin = "https://127.0.0.1:" + port;
    const app = spawn(process.execPath, ["scripts/start.cjs"], {
      env: { ...process.env, COUNTING_DATA: tmp, PORT: String(port) },
      stdio: ["ignore", "pipe", "inherit"],
    });
    t.after(async () => {
      if (app.exitCode === null) {
        const done = once(app, "exit");
        app.kill("SIGTERM");
        await done;
      }
      fs.rmSync(tmp, { recursive: true, force: true });
    });
    await new Promise((ok, fail) => {
      app.stdout.on("data", (x) => {
        if (x.toString().includes("Counting https")) ok();
      });
      app.once("exit", () => fail(Error("launcher exited")));
    });
    const ca = fs.readFileSync(tmp + "/cert.pem");
    function request(path, form, cookie = "", json = false, headers = {}) {
      return new Promise((resolve, reject) => {
        const data = form
          ? json
            ? JSON.stringify(form)
            : new URLSearchParams(form).toString()
          : "";
        const req = https.request(
          origin + path,
          {
            method: form ? "POST" : "GET",
            ca,
            headers: {
              Origin: origin,
              ...headers,
              Cookie: cookie,
              "Content-Type": json
                ? "application/json"
                : "application/x-www-form-urlencoded",
              "Content-Length": Buffer.byteLength(data),
            },
          },
          (res) => {
            let body = "";
            res.on("data", (b) => (body += b));
            res.on("end", () =>
              resolve({ status: res.statusCode, headers: res.headers, body }),
            );
          },
        );
        req.on("error", reject);
        req.end(data);
      });
    }
    const home = await request("/");
    assert.equal(home.status, 200);
    assert.ok(home.headers["x-counting-id"]);
    assert(!home.body.includes("__WORLD__"));
    assert.match(home.body, /id="curtain"/);
    const asset = home.body.match(/src="(\/assets\/console-[a-f0-9]+.js)"/)[1];
    assert.match((await request(asset)).headers["cache-control"], /immutable/);
    const live = home.headers["set-cookie"][0].split(";")[0];
    const presence = (id, action) => request("/api/presence", {}, live, false, {
      "X-Counting-Tab": id.repeat(32), "X-Counting-Presence": action,
    });
    for (const id of ["a", "b"]) {
      const r = await presence(id, "pulse");
      assert.equal(JSON.parse(r.body).online, 1);
      assert.ok(r.headers["x-counting-id"]);
    }
    for (const id of ["a", "b"]) assert.equal((await presence(id, "leave")).status,204);
    assert.equal(JSON.parse((await presence("a", "pulse")).body).online,0);
    assert.equal((await request("/api/ip?ip=127.0.0.1")).status,400);
    assert.equal((await request("/api/ip?ip=8.8.8.8")).status,503);
    const snapshot=async()=>JSON.parse((await request("/api/data/overview")).body).count;
    assert.equal(await snapshot(),1);
    assert.equal(await snapshot(),1);
    const pwd = randomBytes(15).toString("hex");
    const page = "/r/test";
    const created = await request(page, {
      action: "create",
      visibility: "private",
      password: pwd,
      confirm: pwd,
    });
    assert.equal(created.status, 303);
    const cookie = created.headers["set-cookie"][0].split(";")[0];
    assert.equal((await request(page)).status, 401);
    assert.equal((await request("/a/test.gif")).status, 200);
    assert.equal((await request("/api/data"+page)).status,401);
    const privateData=await request("/api/data"+page,null,cookie);
    assert.equal(JSON.parse(privateData.body).count,1);
    assert.match(privateData.headers["cache-control"],/no-store/);
    const token = JSON.parse(
      (await request(page, { action: "issue" }, cookie)).body,
    ).token;
    const event = {
      project: "test",
      token,
      type: "TypeError",
      code: "TIMEOUT",
      message: "Failed user@example.org",
      stack: "at start (https://example.org/app.js?secret=value:3:4)",
    };
    assert.equal((await request("/error", event, "", true)).status, 202);
    const group = { action: "sample", group: "TypeError|TIMEOUT|-|-|0" };
    assert.equal((await request(page, group)).status, 403);
    const result = await request(page, group, cookie);
    assert.equal(result.status, 200);
    assert(result.body.includes("app.js:3:4"));
    assert(!/example.org|secret/.test(result.body));
    assert.equal((await request("/performance")).status, 200);
  },
);
