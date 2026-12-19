"use strict";
const gif = Buffer.from(
  "47494638396101000100800000000000ffffff21f90401000000002c00000000010001000002024401003b",
  "hex",
);
function domain(host) {
  return (
    host.length <= 253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) &&
    !/\.(local|localhost|internal|lan|home|invalid)$/.test(host)
  );
}
function referringHost(raw) {
  if (!raw || raw.length > 4096 || /[\x00-\x20\x7f\\]/.test(raw)) return "";
  try {
    const u = new URL(raw),
      host = u.hostname.replace(/\.+$/, "");
    return /^https?:$/.test(u.protocol) &&
      !u.username &&
      !u.password &&
      domain(host)
      ? host
      : "";
  } catch {
    return "";
  }
}
function images({ store, origin, profile, detailFor, stack }) {
  const gate = require("./access.cjs")(store, origin);
  async function hit(q, url, tag, detail, tick) {
    detail.path = url.pathname;
    q.detail = detail;
    const d = new Date(),
      day = d.toISOString();
    const dims = {
      ...detail.dimensions,
      day: day.slice(0, 10),
      hour: day.slice(11, 13),
      weekday: String(d.getUTCDay() || 7),
    };
    if (tag !== "@") {
      q.pixelTag = tag;
      q.pixel = JSON.stringify(dims);
      return;
    }
    const out = await store(
      "hit",
      tag,
      detail.referrer_host || "none",
      JSON.stringify(dims),
      q.member,
    );
    tick("redis");
    return out;
  }
  function stats(rows) {
    const out = {},
      cut = new Date(Date.now() - 518400000).toISOString().slice(0, 10);
    for (let i = 0; i < rows.length; i += 2) {
      const [k, label] = rows[i].split("|"),
        n = Number(rows[i + 1]);
      if (k === "day" && label < cut) continue;
      const l =
        n < 3 && !["hour", "weekday", "day"].includes(k) ? "低频合计" : label;
      const group = (out[k] ??= {});
      group[l] = (group[l] || 0) + n;
    }
    return out;
  }
  async function image(q, url, ip, tag, tick) {
    const head = q.method === "HEAD";
    if (!head) await hit(q, url, tag, detailFor(q, url, ip, tick), tick);
    return {
      kind: head
        ? "image-head"
        : "image:" + tag + ":~" + (q.detail.referrer_host || "none"),
      body: gif,
    };
  }
  async function dashboard(q, r, url, tag, tick, live) {
    const point = url.searchParams.get("point") || "";
    if (point && !/^[a-zA-Z0-9_-]{1,48}$/.test(point)) throw 400;
    const ref = url.searchParams.get("source") || "";
    if (ref && ref !== "none" && !domain(ref)) throw 400;
    const { rows, error, refs, ...rest } = await store(
      live ? "live" : "report",
      tag,
      ref,
      gate.token(q, tag),
      point,
    );
    if (error === 401 || rest.protected)
      r.setHeader("X-Robots-Tag", "noindex, nofollow");
    if (error === 401) return gate.locked(tag, 401);
    if (error) throw error;
    if (live) return { live: rest };
    tick("report");
    const profiles = {
      page:
        rest.allCount && url.searchParams.get("performance") === "1"
          ? await profile(
              "image:" +
                tag +
                (point ? ":!" + point : "") +
                (ref ? ":~" + ref : ""),
            )
          : null,
    };
    tick("profile");
    return {
      data: {
        ...rest,
        tag,
        ref,
        refs: Array.isArray(refs) ? refs : [],
        stats: stats(rows),
        profiles,
        bench: null,
      },
    };
  }
  return { stats, hit, image, dashboard, post: gate.post };
}
module.exports = { images, referringHost };
