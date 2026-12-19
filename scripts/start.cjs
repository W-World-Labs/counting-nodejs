// Local development launcher. Private state stays outside the checkout.
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { execFileSync, spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
process.umask(0o077);
const home = path.resolve(
  process.env.COUNTING_DATA || path.join(os.homedir(), ".counting-local"),
);
const socket = path.join(home, "redis.sock");
if (Buffer.byteLength(socket) > 100)
  throw Error("Choose a shorter COUNTING_DATA path");
fs.mkdirSync(home, { mode: 0o700, recursive: true });
const stat = fs.lstatSync(home);
if (!stat.isDirectory() || stat.uid !== process.getuid() || stat.mode & 0o077)
  throw Error("Choose a private directory (mode 0700)");
process.env.COUNTING_DATA = home;
delete process.env.COUNTING_PASSENGER;
delete process.env.COUNTING_REDIS_SOCKET;
process.env.COUNTING_ORIGIN =
  "https://127.0.0.1:" + Number(process.env.PORT || 8443);
function file(n) {
  return path.join(home, n);
}
if (!fs.existsSync(file("presence.key")))
  fs.writeFileSync(file("presence.key"), randomBytes(32).toString("hex"), {
    flag: "wx",
  });
if (!fs.existsSync(file("cert.pem")) || !fs.existsSync(file("key.pem"))) {
  fs.writeFileSync(
    file("local.cnf"),
    "[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=localhost\n[ext]\nsubjectAltName=IP:127.0.0.1,DNS:localhost\n",
  );
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "30",
      "-config",
      file("local.cnf"),
      "-keyout",
      file("key.pem"),
      "-out",
      file("cert.pem"),
    ],
    { stdio: "ignore" },
  );
}
if (fs.existsSync(socket))
  throw Error("Redis socket exists. Check for another running instance.");
const redis = spawn(
  process.env.REDIS_SERVER || "redis-server",
  [
    "--port",
    "0",
    "--unixsocket",
    socket,
    "--unixsocketperm",
    "700",
    "--dir",
    home,
    "--appendonly",
    "yes",
    "--appendfsync",
    "everysec",
    "--maxmemory",
    "256mb",
    "--maxmemory-policy",
    "noeviction",
    "--loglevel",
    "warning",
  ],
  { stdio: "inherit" },
);
let stopping = false;
function stop() {
  stopping = true;
  redis.kill("SIGTERM");
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
process.on("exit", stop);
redis.on("error", () => {
  console.error("Cannot launch redis-server. Check REDIS_SERVER.");
  process.exit(1);
});
redis.on("exit", () => process.exit(stopping ? process.exitCode || 0 : 1));
async function main() {
  for (let i = 0; i < 300 && !fs.existsSync(socket); i++)
    await new Promise((r) => setTimeout(r, 50));
  if (!fs.existsSync(socket)) throw Error("Redis did not start");
  const send = require("../src/node/redis-wire.cjs")(socket);
  for (const key of ["ready", "active"])
    await send("SETNX", "count:r1:" + key, "1");
  require("../src/node/server.cjs");
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
  stop();
});
