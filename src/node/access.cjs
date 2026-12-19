"use strict";
const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const now = () => Math.floor(Date.now() / 1000);
function locked(
  tag,
  status,
  msg = "这是私密报告。输入报告密码后，可在本设备查看 30 分钟。",
) {
  const form = [401, 429].includes(status)
    ? '<form method="post"><input type="hidden" name="action" value="unlock"><input aria-label="报告密码" type="password" name="password" required autocomplete="current-password" autofocus placeholder="报告密码"><button>解锁报告 →</button></form>'
    : "";
  return {
    status,
    body:
      '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Counting · 访问权限</title><style>*{box-sizing:border-box}body{margin:0;display:grid;place-items:center;min-height:100dvh;padding:22px;background:#090a0c;color:#f4f4f5;font:14px/1.65 system-ui,sans-serif;color-scheme:dark}main{width:min(100%,410px);min-width:0;border:1px solid #2a2b2e;border-radius:12px;padding:clamp(20px,5vw,34px);background:#111214}small{display:flex;align-items:center;gap:9px;font:650 20px system-ui;letter-spacing:-.04em;padding-bottom:24px;border-bottom:1px solid #2a2b2e}h2{overflow-wrap:anywhere;font-weight:580;margin:23px 0 6px}p,a{color:#bcbcc4}p{margin:0 0 18px}a{font-size:13px;text-decoration:none}a:hover{color:white}button,input{width:100%;border-radius:7px;padding:11px 13px;font:inherit;background:#090a0c;border:1px solid #3a3b3e;color:white}button{font-weight:650;color:#160806;background:#ff5a50;border-color:#ff796e;margin:12px 0 24px;cursor:pointer}button:hover{background:#ff7970}:focus-visible{outline:2px solid #ff796e;outline-offset:3px}</style><main><small><svg width="30" height="28" viewBox="0 0 34 32" aria-hidden="true"><path d="M3 23 8 11M11 28 21 4M20 25 28 7M29 22l3-7" stroke="#ff594f" stroke-width="4.5"/></svg>Counting</small><h2>' +
      tag +
      "</h2><p>" +
      msg +
      "</p>" +
      form +
      '<a href="/">← 返回首页</a></main></html>',
  };
}
module.exports = (store, origin) => {
  const name = (tag) => "__Host-Counting-" + sha(tag).slice(0, 24);
  const token = (q, tag) =>
    sha(
      origin +
        "|" +
        (
          (q.headers.cookie || "")
            .split(/; */)
            .find((c) => c.startsWith(name(tag) + "=")) || ""
        ).slice(name(tag).length + 1),
    );
  async function grant(r, tag, clear = false) {
    const value = clear ? "" : crypto.randomBytes(32).toString("hex");
    if (!clear) {
      await store("grant", tag, sha(origin + "|" + value));
    }
    r.setHeader(
      "Set-Cookie",
      name(tag) +
        "=" +
        value +
        "; Path=/; Max-Age=" +
        (clear ? 0 : 1800) +
        "; Secure; HttpOnly; SameSite=Lax",
    );
  }
  async function limit(ip, key) {
    const slot = Math.floor(now() / 300),
      peer = sha(key + "|" + ip);
    return (await store("limit", peer + ":" + slot)) > 10;
  }
  async function post(q, r, tag, ip) {
    if (q.headers.origin !== origin) throw 403;
    if (
      q.headers["content-type"]?.split(";")[0].trim().toLowerCase() !==
      "application/x-www-form-urlencoded"
    )
      throw 415;
    if (Number(q.headers["content-length"]) > 4096) throw 413;
    const chunks = [];
    let length = 0;
    for await (const part of q) {
      length += part.length;
      if (length > 4096) throw 413;
      chunks.push(part);
    }
    const data = new URLSearchParams(Buffer.concat(chunks).toString()),
      action = data.get("action"),
      pwd = data.get("password") || "";
    if (Buffer.byteLength(pwd) > 72 || pwd.includes("\0"))
      return locked(tag, 400, "密码最多 72 字节。");
    if (action === "sample") {
      const group = data.get("group") || "";
      if (group.length > 180 || !/^[A-Za-z0-9_.|-]+$/.test(group)) throw 400;
      const row = await store("sample", tag, token(q, tag), group);
      if (row.error) throw row.error;
      r.setHeader("X-Robots-Tag", "noindex, nofollow");
      return { status: 200, json: true, body: JSON.stringify(row) };
    }
    if (action === "issue" || action === "revoke") {
      const key =
        action === "issue" ? crypto.randomBytes(32).toString("hex") : "";
      const st = await store(action, tag, token(q, tag), sha(key));
      if (st !== 200) throw st;
      return { status: 200, json: true, body: JSON.stringify({ token: key }) };
    }
    if (["add", "pause", "resume"].includes(action)) {
      const point = data.get("point") || "";
      if (!/^[a-zA-Z0-9_-]{1,48}$/.test(point)) throw 400;
      const code = await store("manage", tag, point, token(q, tag), action);
      if (code !== 200)
        return locked(
          tag,
          code,
          code === 409
            ? "统计点已存在，请返回项目查看。"
            : code === 429
              ? "每个项目最多 64 个命名统计点。"
              : "操作未完成，请返回项目并确认权限。",
        );
      r.setHeader("Location", "/r/" + tag + "?point=" + point);
      return { status: 303, body: "" };
    }
    if (action === "create") {
      const mode = data.get("visibility");
      if (!["public", "private"].includes(mode)) throw 400;
      if (
        mode === "private" &&
        ([...pwd].length < 8 || !pwd.trim() || pwd !== data.get("confirm"))
      )
        return locked(tag, 400, "请确认两次密码相同，至少 8 个字符。");
      if (await limit(ip, "create"))
        return locked(tag, 429, "创建过于频繁，请稍后再试。");
      const digest =
        mode === "private"
          ? (await bcrypt.hash(pwd, 10)).replace(/^\$2b\$/, "$2y$")
          : "";
      const result = await store("create", tag, digest);
      if (!result)
        return locked(
          tag,
          409,
          "该标识已经使用。请返回首页更换标识或打开已有报告。",
        );
      if (digest) await grant(r, tag);
    } else if (action === "unlock") {
      const digest = await store("digest", tag);
      if (!digest) throw 400;
      if (
        (await limit(ip, tag)) ||
        (await store(
          "limit",
          sha("unlock-all|" + ip) + ":" + Math.floor(now() / 300),
        )) > 60
      )
        return locked(tag, 429, "请求过于频繁，请稍后再试。");
      if (!(await bcrypt.compare(pwd, digest)))
        return locked(tag, 401, "密码不正确，请重试。");
      await grant(r, tag);
    } else if (action === "lock") {
      await store("lock", tag, token(q, tag));
      await grant(r, tag, true);
    } else throw 400;
    r.setHeader("Location", "/r/" + tag);
    return { status: 303, body: "" };
  }
  return { post, token, locked };
};
