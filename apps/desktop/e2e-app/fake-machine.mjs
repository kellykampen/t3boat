// A stand-in for the sandbox behind Boat for the real-app E2E (OSS-63): T3's server and the
// watchdog on one port. It answers only while the (fake) sandbox runs, as `$HOME/sandbox-state`
// says; while stopped it answers 502, as Boat's gateway does. Every request is logged.
// Usage: node fake-machine.mjs <port>
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";

const port = Number(process.argv[2]);
const home = process.env.HOME;
const running = () => {
  try { return readFileSync(`${home}/sandbox-state`, "utf8").trim() === "running"; } catch { return false; }
};
const log = (line) => appendFileSync(`${home}/machine-requests.log`, `${new Date().toISOString()} ${line}\n`);
const json = (res, body) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };

const status = {
  phase: "active", busy: true, workingThreads: 0, workingSubagents: 0, waitingThreads: 0, cpuBusy: false,
  agentsUnknown: false, keepAwakeSecs: 0, keepAwakeForever: false, idleSecs: 0, sleepAfterSecs: 180, manifest: null,
};

const server = createServer((req, res) => {
  const path = req.url.split("?")[0];
  log(`${req.method} ${path} ${running() ? "" : "(stopped: 502)"}`);
  if (!running()) { res.writeHead(502); return res.end("sandbox not running"); }
  if (path === "/.well-known/t3/environment") {
    return json(res, { environmentId: "env_e2e", label: "e2e-skiff", serverVersion: "0.0.21", platform: { os: "linux", arch: "x64" } });
  }
  // The watchdog: busy, so the app defers any T3 upgrade; activity is acknowledged.
  if (path === "/status" || path === "/activity" || path === "/keep-awake") return json(res, status);
  res.writeHead(404); res.end();
});

// WebSockets (dictation): accepted while running, so a delivery shows as 101 through the proxy.
server.on("upgrade", (req, socket) => {
  const path = req.url.split("?")[0];
  log(`UPGRADE ${path} ${running() ? "" : "(stopped: 502)"}`);
  if (!running()) { socket.end("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n"); return; }
  const accept = createHash("sha1").update(req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  log(`DELIVERED ${path}`);
  socket.on("error", () => {});
});

server.listen(port, "127.0.0.1", () => console.log(`fake machine on ${port}`));
