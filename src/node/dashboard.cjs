"use strict";
const fs = require("node:fs");
const crypto = require("node:crypto");
const ui = require("../shared/ui.json");

function block(path, offset, size) {
  if (!Number.isSafeInteger(size) || size < 1 || size > 1048576) throw 503;
  const fd = fs.openSync(path, "r");
  try {
    const buf = Buffer.alloc(size);
    if (fs.readSync(fd, buf, 0, size, offset) !== size) throw 503;
    return buf;
  } finally { fs.closeSync(fd); }
}

function city(dir, key) {
  const index = JSON.parse(fs.readFileSync(dir + "/city-index.json", "utf8"));
  if (!/^city-[0-9a-f]{12}$/.test(index.prefix)) throw 503;
  const base = dir + "/" + index.prefix;
  const v = key.length === 4 ? 4 : 6;
  const i = index[v].findIndex(([end]) => key.compare(Buffer.from(end, "hex")) <= 0);
  if (i < 0) throw 503;
  const width = key.length + 4, size = index[v][i][1];
  const fd = fs.openSync(base + "-" + v + "-" + i + ".bin", "r");
  try {
    if (fs.fstatSync(fd).size !== size || size % width) throw 503;
    const row = Buffer.alloc(width);
    const read = pos => {
      if (fs.readSync(fd, row, 0, width, pos * width) !== width) throw 503;
    };
    let lo = 0, hi = size / width - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      read(mid);
      if (row.subarray(0, key.length).compare(key) < 0) lo = mid + 1;
      else hi = mid;
    }
    read(lo);
    const offset = row.readUInt32BE(key.length), dict = base + "-labels.bin";
    const length = block(dict, offset, 2).readUInt16BE();
    return JSON.parse(block(dict, offset + 2, length).toString());
  } finally { fs.closeSync(fd); }
}

function isPublic(key) {
  if (!key) return false;
  if (key.length === 16)
    return (key[0] & 224) === 32 && key.readUInt32BE() !== 0x20010db8 &&
      (key.readUInt32BE() >>> 12) !== 0x3fff0 && (key.readUInt32BE() >>> 8) !== 0x200100;
  const [a,b,c] = key;
  return a > 0 && a < 224 && a !== 10 && a !== 127 &&
    !(a === 100 && b >= 64 && b <= 127) && !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && (b === 168 || (b === 0 && [0,2].includes(c)))) &&
    !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
    !(a === 203 && b === 0 && c === 113);
}

function shell(data, technical, nonce) {
  const {tag,point,protected:secured} = data;
  const values = {
    NONCE: nonce, TITLE: tag ? tag + (point ? " / " + point : "") : technical ? "性能监控" : "访问概览",
    CAPTION: technical ? "请求耗时、服务吞吐与运行状态" : tag ? "图片访问与来源统计 · " + (secured ? "私密报告" : "公开报告") : "首页访问统计 · 每 12 秒更新在线趋势与地区分布",
    RUNTIME: technical ? "B / Node.js × Redis" : tag ? (secured ? "密码保护 · 已解锁" : "公开报告") : "实时统计",
    MODE: tag ? (secured ? "report secured" : "report") : "overview",
    NAV: tag ? "图片报告" : technical ? "请求分类" : "", CHANNELS: tag ? "" : "hidden",
  };
  return ui[technical ? "performance.html" : "console.html"].replace(/__([A-Z]+)__/g, (_, k) => values[k]);
}

function signing(key) {
  const mac = value => crypto.createHmac("sha256",key).update(value).digest("hex");
  function session(q,r) {
    const m = /(?:^|;\s*)__Host-Counting-Live=([a-f0-9]{32})\.([a-f0-9]{64})(?:;|$)/.exec(q.headers.cookie || "");
    if (m && crypto.timingSafeEqual(Buffer.from(m[2]), Buffer.from(mac("live:"+m[1]))))
      return mac("member:"+m[1]).slice(0,32);
    if (r) {
      const id = crypto.randomBytes(16).toString("hex");
      r.setHeader("Set-Cookie","__Host-Counting-Live="+id+"."+mac("live:"+id)+"; Path=/; Secure; HttpOnly; SameSite=Strict");
    }
  }
  return {mac,session};
}
module.exports = {block,city,isPublic,shell,signing,ui};
