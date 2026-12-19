const net = require("node:net");
const Parser = require("redis-parser");
module.exports = function socketClient(path) {
  let current;
  function connect() {
    const s = net.createConnection(path);
    const q = [];
    const next = (err, val) => {
      const h = q.shift();
      if (!h) {
        s.destroy();
        return;
      }
      if (err) h.reject(new Error(String(err.message).split(" ")[0]));
      else h.resolve(val);
    };
    const parser = new Parser({
      returnReply: (v) => next(null, v),
      returnError: (e) => next(e),
      returnFatalError: () => s.destroy(),
    });
    s.on("data", (b) => parser.execute(b));
    s.on("error", () => s.destroy());
    s.setTimeout(5000, () => s.destroy());
    s.on("close", () => {
      if (current?.s === s) current = null;
      for (const h of q.splice(0)) h.reject(Error("Redis transport"));
    });
    return { s, q };
  }
  return function send(...argv) {
    return new Promise((resolve, reject) => {
      if (!current || current.s.destroyed) current = connect();
      let payload = "*" + argv.length + "\r\n";
      for (const arg of argv) {
        const s = String(arg);
        payload += "$" + Buffer.byteLength(s) + "\r\n" + s + "\r\n";
      }
      current.q.push({ resolve, reject });
      current.s.write(payload);
    });
  };
};
