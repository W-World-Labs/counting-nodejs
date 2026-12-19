"use strict";
process.umask(0o077);
const fs = require("node:fs"),
  net = require("node:net"),
  crypto = require("node:crypto");
const dir = process.env.COUNTING_DATA;
const stack = "B";
const passenger = process.env.COUNTING_PASSENGER === "1";
if (!dir || !require("node:path").isAbsolute(dir) || (fs.statSync(dir).mode & 0o077))
  throw Error("Set COUNTING_DATA to a private directory (0700)");
const readOptional = (f) =>
  fs.existsSync(dir + "/" + f) ? fs.readFileSync(dir + "/" + f) : null;
const worker = crypto.randomBytes(8).toString("hex");
const dashboard = require("./dashboard.cjs");
const maps = [4, 6].map((i) => readOptional("country" + i + ".bin"));
function jsLookup(db, ip) {
  const w = ip.length + 2;
  let lo = 0,
    hi = db.length / w - 1;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (db.compare(ip, 0, ip.length, m * w, m * w + ip.length) < 0) lo = m + 1;
    else hi = m;
  }
  return db.readUInt16BE((lo + 1) * w - 2);
}
const lookup = jsLookup;
const asTables = [4, 6].map((v) => readOptional("as" + v + ".bin"));
const asNames = readOptional("as-org.bin");
const classes = require("../shared/networks.json");
let cityIndex,
  cityNext = 0;
function cityFile() {
  if (Date.now() >= cityNext) {
    cityNext = Date.now() + 30000;
    try {
      const buf = fs.readFileSync(dir + "/cities24.bin"),
        m = JSON.parse(buf.toString("ascii", 0, 1024));
      if (m.dict < buf.length && m.provinces === 34) cityIndex = { buf, m };
    } catch {}
  }
  return cityIndex;
}
function cityLookup(ip) {
  const index = cityFile();
  if (!index || !ip) return "";
  const { buf, m } = index,
    len = ip.length,
    w = len * 2 + 2,
    [off, n] = m[len === 4 ? 4 : 6];
  let lo = 0,
    hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1,
      p = off + mid * w;
    if (buf.compare(ip, 0, len, p + len, p + 2 * len) < 0) lo = mid + 1;
    else hi = mid;
  }
  const p = off + lo * w;
  if (lo === n || buf.compare(ip, 0, len, p, p + len) > 0) return "";
  const start = m.dict + 96 * buf.readUInt16BE(p + 2 * len);
  return buf.toString("utf8", start, start + 96).split("\0")[0];
}
let loaded = null,
  nextCheck = 0;
function signals() {
  const now = Date.now();
  if (now >= nextCheck) {
    nextCheck = now + 30000;
    try {
      const b = fs.readFileSync(dir + "/signals23.bin"),
        m = JSON.parse(b.toString("ascii", 0, 1024));
      if (m.updated > 0 && m[6][0] + m[6][1] * 33 === b.length)
        loaded = { b, m };
    } catch {}
  }
  return loaded;
}
function signal(ip) {
  const db = signals();
  if (!ip || !db) return "";
  const { b, m } = db,
    len = ip.length,
    w = len * 2 + 1,
    [offset, count] = m[len === 4 ? 4 : 6];
  let lo = 0,
    hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1,
      at = offset + mid * w;
    if (b.compare(ip, 0, len, at + len, at + 2 * len) < 0) lo = mid + 1;
    else hi = mid;
  }
  const at = offset + lo * w;
  if (lo === count || b.compare(ip, 0, len, at, at + len) > 0) return "";
  const k = b[at + 2 * len],
    age = Date.now() / 1000 - (k === 3 ? m.apple : m.updated);
  return age < [0, 604800, 21600, 604800][k]
    ? ["", "vpnRange", "proxyIP", "relay"][k]
    : "";
}
function connection(asn, ip, traffic) {
  const kind = classes[asn.split(" ", 1)[0].slice(2)] || "unknown";
  const privacy = kind === "vpn" || kind === "proxy";
  return {
    access: privacy ? "unknown" : kind,
    exit:
      signal(ip) || (privacy ? kind : traffic === "proxy" ? "fetch" : "none"),
  };
}
function asnLabel(ip) {
  if (!asNames || asTables.includes(null)) return "";
  if (!ip) return "";
  const db = asTables[ip.length === 4 ? 0 : 1],
    w = ip.length + 4;
  let lo = 0,
    hi = db.length / w - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (db.compare(ip, 0, ip.length, mid * w, mid * w + ip.length) < 0)
      lo = mid + 1;
    else hi = mid;
  }
  const offset = db.readUInt32BE(lo * w + ip.length);
  return offset
    ? asNames.toString("utf8", offset + 1, offset + 1 + asNames[offset])
    : "";
}
function geo(ip, client) {
  const version = net.isIP(ip);
  if (!version) return "ZZ";
  let key;
  if (version === 4) key = Buffer.from(ip.split(".").map(Number));
  else {
    const [l, r] = ip.split("::").map((x) => (x ? x.split(":") : []));
    const words = r
      ? [...l, ...Array(8 - l.length - r.length).fill("0"), ...r]
      : l;
    if (words.length !== 8 || ip.includes(".")) return "ZZ";
    key = Buffer.allocUnsafe(16);
    words.forEach((v, i) => key.writeUInt16BE(parseInt(v, 16), 2 * i));
  }
  if (client) client.geoKey = key;
  if (maps.includes(null)) return "ZZ";
  const n = lookup(maps[version === 4 ? 0 : 1], key);
  return String.fromCharCode(n >> 8, n & 255);
}
const origin = process.env.COUNTING_ORIGIN;
if (!origin.startsWith("https://") || new URL(origin).origin !== origin)
  throw Error("Invalid COUNTING_ORIGIN");
const { images, referringHost } = require("./images.cjs");
const send = require("./redis-wire.cjs")(process.env.COUNTING_REDIS_SOCKET || dir + "/redis.sock");
const src = fs
  .readFileSync(__dirname + "/../shared/requests.lua", "utf8")
  .trim();
const sha = crypto.createHash("sha1").update(src).digest("hex");
async function store(...args) {
  try {
    return JSON.parse(await send("EVALSHA", sha, 0, ...args));
  } catch (e) {
    if (e.message !== "NOSCRIPT") throw e;
    return JSON.parse(await send("EVAL", src, 0, ...args));
  }
}
async function profile(kind) {
  const rows = Object.values(await store("profile", stack, kind))
      .reverse()
      .map((x) => JSON.parse(x)),
    n = rows.length;
  if (!n) return null;
  const hist = Array(16).fill(0),
    trend = [],
    cols = {},
    phases = {};
  rows.forEach(({ t }, i) => {
    const v = JSON.parse(t),
      g = (trend[i >> 3] ??= {});
    hist[Math.max(0, Math.min(15, Math.floor(Math.log2(v.total)) + 5))]++;
    for (const [k, x] of Object.entries(v)) {
      (cols[k] ??= []).push(x);
      g[k] = (g[k] || 0) + x / 8;
    }
  });
  trend.length = n >> 3;
  for (const g of trend) for (const k in g) g[k] = +g[k].toFixed(4);
  for (const [k, a] of Object.entries(cols)) {
    const m = a.length;
    if (m < 3) continue;
    a.sort((x, y) => x - y);
    phases[k] = [
      +(a.reduce((x, y) => x + y, 0) / m).toFixed(4),
      ...[0.5, 0.95, 0.99, 1].map((q) => a[Math.ceil(q * m) - 1]),
      m,
    ];
  }
  return {
    n,
    errors: rows.filter((x) => x.status >= 400).length,
    workers: new Set(rows.map((x) => x.worker)).size,
    span: (rows.at(-1).at - rows[0].at) / 1000,
    phases,
    hist,
    trend,
  };
}
function classify(q, url, ip, country) {
  const get = (k, n = 256) => String(q.headers[k] || "").slice(0, n);
  const ua = get("user-agent", 4096),
    lang = get("accept-language"),
    site = get("sec-fetch-site");
  const host = referringHost(q.headers.referer);
  const pick = (s, r, f = "其他") =>
    Object.entries(r).find(([, re]) => re.test(s))?.[0] || f;
  const medium = url.searchParams.get("utm_medium") || "";
  const traffic = /prefetch|prerender/i.test(
    get("sec-purpose") + " " + get("purpose"),
  )
    ? "prefetch"
    : /googleimageproxy|yahoo(mail)?proxy|imageproxy|mailproxy|outlook-iOS-Android|thunderbirdproxy|gmx.com\/proxy/i.test(
          ua,
        )
      ? "proxy"
      : /bot|crawl|spider|slurp|headless|preview|lighthouse|uptime|monitor|curl|wget|python-|go-http-client|counting-validation|httpclient|facebookexternalhit|scrapy|postmanruntime|node-fetch|axios|playwright|puppeteer|feedfetcher/i.test(
            ua,
          )
        ? "bot"
        : ua
          ? "ordinary"
          : "unknown";
  const auto = ["proxy", "bot", "prefetch"].includes(traffic);
  const dim = {
    traffic,
    country,
    browser: pick(ua, {
      微信: /MicroMessenger/i,
      Edge: /Edg/i,
      Opera: /OPR|Opera/i,
      三星浏览器: /SamsungBrowser/i,
      "QQ 浏览器": /QQBrowser/i,
      Firefox: /Firefox|FxiOS/i,
      Chrome: /Chrome|CriOS/i,
      Safari: /Safari/i,
      命令行: /curl|wget|python-/i,
    }),
    device: auto
      ? "自动化"
      : pick(
          ua,
          {
            平板: /iPad|Tablet/i,
            手机: /Mobile|Android|iPhone/i,
            电脑: /Macintosh|Windows|Linux/i,
          },
          "未知",
        ),
    os: pick(ua, {
      iOS: /iPad|iPhone/i,
      Android: /Android/i,
      Windows: /Windows/i,
      macOS: /Mac OS/i,
      Linux: /Linux/i,
    }),
    language:
      {
        zh: "中文",
        en: "英语",
        ja: "日语",
        fr: "法语",
        de: "德语",
        es: "西班牙语",
        ko: "韩语",
        ru: "俄语",
        nl: "荷兰语",
        id: "印尼语",
      }[lang.slice(0, 2).toLowerCase()] || (lang ? "其他" : "未提供"),
    source:
      host === url.hostname
        ? "本站"
        : host
          ? pick(
              host,
              {
                Google: /(^|\.)google\.(com|co\.uk|de|co\.jp|com\.hk)$/,
                GitHub: /(^|\.)github\.com$/,
                ChatGPT: /(^|\.)(chatgpt|openai)\.com$/,
                百度: /(^|\.)baidu\.com$/,
                Bing: /(^|\.)bing\.com$/,
                社交媒体:
                  /(^|\.)(reddit|x|youtube|facebook|instagram|weibo|linkedin)\.com$/,
              },
              "其他外链",
            )
          : "直接或未提供",
    channel: pick(
      medium,
      {
        付费推广: /^(cpc|ppc|paid|display|paid_social)$/i,
        邮件: /^(email|newsletter)$/i,
        社交: /^social(_media)?$/i,
        自然搜索: /^organic$/i,
        推荐链接: /^referral$/i,
      },
      "未标记",
    ),
    client: auto ? "疑似自动化" : ua ? "普通客户端" : "未知",
    network: ip.includes(":") ? "IPv6" : "IPv4",
    protocol: "HTTP/" + q.httpVersion,
    context: pick(
      site,
      {
        同源: /^same-origin$/,
        同站: /^same-site$/,
        跨站: /^cross-site$/,
        直接打开: /^none$/,
      },
      "未提供",
    ),
    transport:
      q.socket.encrypted || q.headers["x-forwarded-proto"] === "https"
        ? "HTTPS"
        : "未确认",
  };
  return {
    method: "GET",
    path: "/",
    host: url.hostname,
    runtime: stack,
    time_us: Date.now() * 1000,
    ip,
    ua,
    referrer_host: host,
    language: lang,
    accept: get("accept", 2048),
    encoding: get("accept-encoding"),
    platform: get("sec-ch-ua-platform"),
    brands: get("sec-ch-ua", 512),
    mobile: get("sec-ch-ua-mobile"),
    fetch_mode: get("sec-fetch-mode"),
    fetch_site: site,
    dnt: get("dnt", 4),
    gpc: get("sec-gpc", 4),
    dimensions: dim,
  };
}
function detailFor(q, url, ip, tick) {
  const country = geo(ip, q);
  tick("geo");
  const asn = asnLabel(q.geoKey);
  tick("asn");
  const detail = classify(q, url, ip, country);
  detail.dimensions.asn = asn;
  detail.view = url.searchParams.has("view");
  tick("classify");
  Object.assign(
    detail.dimensions,
    connection(asn, q.geoKey, detail.dimensions.traffic),
  );
  tick("link");
  detail.dimensions.locality = "";
  if (["CN","TW","HK","MO"].includes(country)) detail.dimensions.locality = cityLookup(q.geoKey);
  else if (country !== "ZZ" && q.geoKey && fs.existsSync(dir+"/city-index.json")) {
    try {
      const [,cc,area,place] = dashboard.city(dir,q.geoKey);
      if (cc === country && (area || place) && !(area+place).includes("|"))
        detail.dimensions.locality = [cc,area || "—",place].join("|");
    } catch { /* Optional geography must not block request logging. */ }
  }
  tick("city");
  return detail;
}
const liveKey = fs.readFileSync(dir + "/presence.key", "utf8").trim();
if (!/^[a-f0-9]{64}$/i.test(liveKey)) throw Error("Invalid presence.key");
const { mac, session } = dashboard.signing(liveKey);
function memberId(scope, ip, q) {
  return crypto
    .createHmac("sha256", liveKey)
    .update(
      [scope, ip, String(q.headers["user-agent"] || "").slice(0, 4096)].join(
        "\0",
      ),
    )
    .digest("hex")
    .slice(0, 32);
}
const atlas24 = readOptional("atlas.json") || Buffer.from("{}");
const atlasZip = require("node:zlib").gzipSync(atlas24);
const media = images({ store, origin, profile, detailFor, stack });
async function home(q, url, ip, tick, kind) {
  if (kind === "read") {
    const total = await store("read");
    tick("redis");
    return {
      runtime: "Node.js",
      database: "Redis",
      count: total,
    };
  }
  if (kind === "performance") {
    const profiles = {};
    const [count, rates] = await Promise.all([store("read"), store("rates")]);
    await Promise.all(
      [
        "page",
        "read",
        "report",
        "presence",
        "performance",
        "other",
        "image",
        "atlas",
        "telemetry",
      ].map(async (k) => {
        profiles[k] = await profile(k);
      }),
    );
    let bench = null;
    try {
      bench = JSON.parse(fs.readFileSync(dir + "/bench-shared.json", "utf8"));
    } catch {}
    tick("profile");
    return { count, rates, stats: {}, profiles, bench, tag: null };
  }
  q.member = memberId("@", ip, q);
  const { count, rows } = await media.hit(
    q,
    url,
    "@",
    detailFor(q, url, ip, tick),
    tick,
  );
  return {
    count,
    stats: media.stats(rows),
    profiles: {},
    bench: null,
    tag: null,
  };
}
function clientAddress(q) {
  const peer = (q.socket.remoteAddress || "").replace(/^::ffff:/, "");
  const tail = passenger
    ? String(q.headers["x-forwarded-for"] || "").split(",").at(-1).trim()
    : "";
  return (!peer || peer === "127.0.0.1" || peer === "::1") && net.isIP(tail)
    ? tail
    : peer;
}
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

const server = (passenger ? require("node:http") : require("node:https")).createServer(
  passenger ? {} : {
    key: fs.readFileSync(dir + "/key.pem"),
    cert: fs.readFileSync(dir + "/cert.pem"),
  },
  async (q, r) => {
    const start = performance.now(),
      t = {},
      nonce = crypto.randomBytes(16).toString("base64");
    let safePath = "/[other]", ttl = 0;

    r.setHeader(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=()",
    );
    r.setHeader("X-Frame-Options", "DENY");
    r.setHeader("Cache-Control", "private, no-store");
    let last = start,
      kind = "other",
      status = 200,
      body,
      encoding,
      type = "text/html; charset=utf-8";
    function tick(k) {
      const now = performance.now();
      t[k] = +(now - last).toFixed(4);
      last = now;
    }
    try {
      const url = new URL(q.url, origin);
      const ip = clientAddress(q);
      const api = url.pathname.startsWith("/api/data/");
      const path = api ? url.pathname.slice(9) : url.pathname;
      const live = !api &&
        q.method === "GET" && q.headers["x-counting-presence"] === "1";
      const picture =
        /^\/a\/([a-zA-Z0-9_-]{1,64})(?:\/([a-zA-Z0-9_-]{1,48}))?\.(?:gif|jpg)$/.exec(
          url.pathname,
        );
      const reportRoute = /^\/r\/([a-zA-Z0-9_-]{1,64})\/?$/.exec(path);
      const technical =
        path === "/performance" ||
        !!(reportRoute && url.searchParams.get("performance") === "1");
      if (url.origin !== origin || q.headers.host !== url.host) throw 400;
      if (picture || reportRoute || technical || url.pathname === "/")
        safePath = url.pathname;
      if (
        url.pathname !== "/error" && url.pathname !== "/api/presence" &&
        !["GET", "HEAD"].includes(q.method) &&
        !(!api && reportRoute && q.method === "POST")
      )
        throw 405;
      tick("init");
      let data;
      if (!q.socket.encrypted && q.headers["x-forwarded-proto"] !== "https") {
        if (q.method === "POST") throw 403;
        status = 308;
        body = "";
        r.setHeader("Location", url.href);
      } else if (url.pathname === "/api/presence") {
        kind="presence";safePath=url.pathname;
        if(q.method!=="POST")throw 405;
        if(q.headers.origin!==origin)throw 403;
        const tab=q.headers["x-counting-tab"]||"", action=q.headers["x-counting-presence"];
        if(!/^[a-f0-9]{32}$/.test(tab)||!["pulse","leave"].includes(action))throw 400;
        const reply=await store("visible",session(q)||memberId("@",ip,q),tab,action);
        type="application/json";
        if(action==="leave"){status=204;body=""}else body=JSON.stringify(reply);
      } else if (url.pathname === "/api/ip/credits") {
        safePath=url.pathname;
        body=dashboard.ui["credits.html"];
      } else if (url.pathname === "/api/ip") {
        safePath=url.pathname;kind="ip";type="application/json";
        r.setHeader("Link",'</api/ip/credits>; rel="describedby"');
        const minute=Math.floor(Date.now()/60000);
        if(await store("limit","ip:"+minute)>1200||await store("limit","ip:"+minute+":"+mac(ip))>60){
          r.setHeader("Retry-After",60-Math.floor(Date.now()/1000)%60);throw 429;
        }
        const target=url.search ? url.searchParams.get("ip") : ip, probe={};
        if(target&&target.length<=45&&!target.includes("%"))geo(target,probe);
        const key=probe.geoKey;
        if((url.search&&!/^\?ip=[^&;]+$/.test(url.search))||!dashboard.isPublic(key)){
          status=400;body='{"error":"expected_one_public_ip"}';
        }else{
          const [continent,country,region,city]=dashboard.city(dir,key);
          tick("city");
          const asn=asnLabel(key), network=connection(asn,key,"unknown");
          tick("link");
          const address=key.length===16?new URL("http://["+target+"]/").hostname.slice(1,-1):target;
          body=JSON.stringify({service:"Counting",ip:address,continent,country,region,city,asn,network,approximate:true});
        }
      } else if (/^\/assets\/(console|performance|locale)-[a-f0-9]{16}\.(js|css)$/.test(url.pathname)) {
        safePath=url.pathname;kind="asset";
        body=dashboard.ui[url.pathname.slice(8)];
        if(!body)throw 404;
        type=url.pathname.endsWith(".js")?"text/javascript; charset=utf-8":"text/css; charset=utf-8";
        ttl=31536000;
      } else if (url.pathname==="/world.json"||/^\/regions\/[A-Z]{2}\.json$/.test(url.pathname)){
        safePath=url.pathname;kind="atlas";type="application/json";
        if(url.pathname==="/world.json")body=readOptional("world.json")||"{}";
        else {
          const range=JSON.parse(readOptional("regions-index.json")||"{}")[url.pathname.slice(9,11)];
          body=range?dashboard.block(dir+"/regions.bin",...range):"[]";
        }
        if(body.length>2)ttl=86400;
      } else if (url.pathname === "/error") {
        kind = "telemetry";
        safePath = "/error";
        type = "application/json";
        r.setHeader("Access-Control-Allow-Origin", "*");
        r.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
        r.setHeader("Access-Control-Allow-Headers", "Content-Type");
        r.setHeader("Access-Control-Max-Age", "600");
        if (q.method === "OPTIONS") {
          status = 204;
          body = "";
        } else {
          if (q.method !== "POST") throw 405;
          if (
            q.headers["content-type"]?.split(";")[0].trim().toLowerCase() !==
            "application/json"
          )
            throw 415;
          if (Number(q.headers["content-length"]) > 4096) throw 413;
          const chunks = [];
          let bytes = 0;
          for await (const part of q) {
            bytes += part.length;
            if (bytes > 4096) throw 413;
            chunks.push(part);
          }
          let v;
          try {
            v = JSON.parse(
              new TextDecoder("utf8", { fatal: true }).decode(
                Buffer.concat(chunks),
              ),
            );
          } catch {
            throw 400;
          }
          const fields = {
            project: 64,
            token: 64,
            type: 40,
            code: 48,
            component: 48,
            release: 32,
          };
          if (
            !v ||
            typeof v !== "object" ||
            Array.isArray(v) ||
            Object.keys(v).some(
              (k) =>
                !Object.hasOwn(fields, k) &&
                k !== "line" &&
                k !== "message" &&
                k !== "stack",
            )
          )
            throw 400;
          for (const [k, max] of Object.entries(fields)) {
            if (
              !Object.hasOwn(v, k) &&
              ["code", "component", "release"].includes(k)
            ) {
              v[k] = "-";
              continue;
            }
            if (
              typeof v[k] !== "string" ||
              v[k].length > max ||
              !/^[A-Za-z0-9_.-]+$/.test(v[k])
            )
              throw 400;
          }
          if (
            v.project.includes(".") ||
            !/^[a-f0-9]{64}$/.test(v.token) ||
            ("message" in v && typeof v.message !== "string")
          )
            throw 400;
          if ("stack" in v && typeof v.stack !== "string") throw 400;
          const sample = clean25(v.message || "", v.stack || "");
          const line = "line" in v ? v.line : 0;
          if (!Number.isInteger(line) || line < 0 || line > 9999999) throw 400;
          const digest = (s) =>
            crypto.createHash("sha256").update(s).digest("hex");
          if (
            /(?:sk[-_](?:live|test|proj)[-_]|gh[pousr]_[a-z0-9]{10}|github_pat_|AKIA[A-Z0-9]{12}|xox[baprs]-|eyJ[A-Za-z0-9_-]{8}|[a-f0-9]{24}|[0-9]{11})/i.test(
              [v.type, v.code, v.component, v.release].join("|"),
            )
          )
            throw 400;
          const st = await store(
            "event",
            v.project,
            digest(v.token),
            [v.type, v.code, v.component, v.release, line].join("|"),
            digest(ip),
            sample.message || sample.stack ? JSON.stringify(sample) : "",
          );
          if (st !== 202) throw st;
          status = 202;
          body = '{"accepted":true}';
        }
      } else if (url.pathname === "/atlas24.json") {
        safePath = url.pathname;
        kind = "atlas";
        type = "application/json";
        body = atlas24;
        if(body.length>2)ttl=86400;
        if (
          /(?:^|,)\s*gzip\s*(?:,|$)/i.test(q.headers["accept-encoding"] || "")
        ) {
          body = atlasZip;
          encoding = "gzip";
        }
      } else if (picture) {
        q.point = picture[2] || "";
        const out = await media.image(q, url, ip, picture[1], tick);
        body = out.body;
        kind = out.kind;
        type = "image/gif";
        r.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      } else if (reportRoute) {
        kind = live ? "presence" : api ? "data" : "report";
        const out =
          q.method === "POST"
            ? await media.post(q, r, reportRoute[1], ip)
            : await media.dashboard(q, r, url, reportRoute[1], tick, live);
        if (out.live) {
          body = JSON.stringify(out.live);
          type = "application/json";
        } else if (out.data) data = out.data;
        else {
          if(api)throw out.status;
          if (out.json) type = "application/json";
          status = out.status;
          body = out.body;
        }
      } else if (url.pathname === "/" && live) {
        kind = "presence";
        body = JSON.stringify(await store("pulse", ""));
        type = "application/json";
      } else if(api && (technical || path==="/overview")){
        safePath=url.pathname;kind="data";
        if(technical)data=await home(q,url,ip,tick,"performance");
        else {
          const snapshot=await store("snapshot");
          data={count:snapshot.count,stats:media.stats(snapshot.rows),profiles:{},tag:null,bench:null};
        }
      } else if (url.pathname === "/" || technical) {
        kind = technical
          ? "performance"
          : q.method === "HEAD" || url.searchParams.has("read")
            ? "read"
            : "page";
        const out = technical ? {} : await home(q, url, ip, tick, kind);
        if (kind === "read") {
          body = JSON.stringify(out);
          type = "application/json";
        } else data = out;
      } else throw 404;
      if (data) {
        if(api){
          type="application/json";
          body=JSON.stringify({cityMeta:cityFile()?.m,feed:signals()?.m,stack,technical,...data});
        }else{
          if(kind==="page")session(q,r);
          body=dashboard.shell(data,technical,nonce);
        }
      }
      if(type.startsWith("text/html") && !data && typeof body==="string" && body.includes("</main>"))
        body=body.replace("</main>",dashboard.ui["locale.html"].replaceAll("__NONCE__",nonce)+"</main>");
      if(!encoding && (ttl || data) && body.length>512 && /(?:^|,)\s*gzip\s*(?:,|$)/i.test(q.headers["accept-encoding"]||"")){
        body=require("node:zlib").gzipSync(body,{level:1}); encoding="gzip";
      }
      tick("render");
    } catch (e) {
      status = Number.isInteger(e) ? e : 503;
      body = '{"error":"unavailable"}';
      type = "application/json";
    }
    t.total = +(performance.now() - start).toFixed(4);
    const before = performance.now();
    try {
      const request_id = crypto.randomBytes(16).toString("hex"),
        at = Date.now();
      const detail = q.detail || {
        ip: clientAddress(q),
        ua: String(q.headers["user-agent"] || "").slice(0, 4096),
        referrer_host: referringHost(q.headers.referer),
        language: String(q.headers["accept-language"] || "").slice(0, 512),
      };
      const entry = {
        ...detail,
        request_id,
        at_ms: at - Math.floor(t.total),
        stack,
        method: q.method,
        path: safePath,
        kind,
        status,
        bytes: q.method === "HEAD" ? 0 : Buffer.byteLength(body),
        protocol: "HTTP/" + q.httpVersion,
        worker,
        t,
      };
      const pixel = status === 200 && q.pixel;
      const saved = await store(
        pixel ? "pixel" : "log",
        stack,
        kind,
        JSON.stringify(entry),
        JSON.stringify({ at, status, worker, t: JSON.stringify(t) }),
        pixel || "",
        pixel ? memberId(q.pixelTag, detail.ip, q) : "",
        q.point || "",
        pixel ? memberId("new-project", detail.ip, q) : "",
      );
      if (pixel && saved !== 200) {
        status = saved;
        body = "";
      }
      r.setHeader("X-Counting-Id", request_id);
    } catch {
      r.removeHeader("Location");
      r.writeHead(503, { "X-Request-Lost": "1" });
      r.end();
      return;
    }
    t.ledgercommit = +(performance.now() - before).toFixed(4);
    t.full = +(performance.now() - start).toFixed(4);
    r.setHeader(
      "Cache-Control",
      ttl && status===200 ? "public, max-age="+ttl+(ttl===31536000?", immutable":"") : "private, no-store, no-cache, max-age=0, must-revalidate, no-transform",
    );
    r.setHeader("Referrer-Policy", "same-origin");
    r.setHeader("X-Content-Type-Options", "nosniff");
    r.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; connect-src 'self'; img-src 'self' data:; script-src 'nonce-" +
        nonce +
        "'; style-src 'self' 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    );
    r.setHeader("X-Instance", worker);
    r.setHeader(
      "Server-Timing",
      Object.entries(t)
        .map(([k, v]) => k + ";dur=" + v)
        .join(", "),
    );
    r.setHeader("Content-Type", type);
    r.setHeader("Vary", "Accept-Encoding");
    if (encoding) r.setHeader("Content-Encoding", encoding);
    r.setHeader("Content-Length", Buffer.byteLength(body));
    r.writeHead(status);
    r.end(body);
  },
);
if (passenger) server.listen(3000, "127.0.0.1");
else server.listen(Number(new URL(origin).port || 443), "127.0.0.1", () =>
  console.log("Counting " + origin),
);
