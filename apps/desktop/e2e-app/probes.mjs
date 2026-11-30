// OSS-63: what T3 Code sends a sleeping machine on its own (the preview tunnel probe, device and
// preview streams, sockets the proxy does not know) must never wake it; a person's action must.
// Talks to the real app's proxy on its real port with T3 Code's own authorization.
import { request } from "node:http";
import { appendFileSync, readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

export const PORT = 47801;
const TOKEN = "e2e-client-token";
const LOG = `${process.env.HOME}/boat-calls.log`;

/** Opens a WebSocket as T3 Code does; resolves with the HTTP answer (101 if it opened). */
export function open(path, { auth = true } = {}) {
  return new Promise((resolve, reject) => {
    const headers = {
      Host: `localhost:${PORT}`,
      Connection: "Upgrade",
      Upgrade: "websocket",
      "Sec-WebSocket-Version": "13",
      "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
    };
    if (auth) headers.Authorization = `DPoP ${TOKEN}`;
    const req = request({ host: "127.0.0.1", port: PORT, path, headers, timeout: 180_000 });
    req.on("upgrade", (res, socket) => { socket.destroy(); resolve({ status: 101, headers: res.headers }); });
    req.on("response", (res) => { res.resume(); resolve({ status: res.statusCode, headers: res.headers }); });
    req.on("timeout", () => req.destroy(new Error(`${path} timed out`)));
    req.on("error", reject);
    req.end();
  });
}

export const boatCalls = () => readFileSync(LOG, "utf8").split("\n").filter(Boolean);
export const resumes = () => boatCalls().filter((l) => /^(--\S+ )*resume /.test(l));
export const mark = (line) => appendFileSync(LOG, `## ${line}\n`);

function expect(cond, msg) {
  if (!cond) throw new Error(msg);
}

/** Probes for `seconds` as an open T3 Code would: the tunnel every 5 s, streams every 15 s. */
export async function idleProbes(seconds) {
  const until = Date.now() + seconds * 1000;
  let tunnel = 0, streams = 0, round = 0;
  while (Date.now() < until) {
    const t = await open("/api/preview/tunnel?port=5173");
    expect(t.status === 403, `tunnel probe ${tunnel}: HTTP ${t.status}, want 403`);
    expect(t.headers["x-t3-tunnel-port-refused"] === "1", `tunnel probe ${tunnel}: no x-t3-tunnel-port-refused header`);
    tunnel++;
    if (round++ % 3 === 0) {
      for (const path of ["/api/device-hub/stream", "/api/preview-stream/frames", "/ws/unknown-new-socket"]) {
        const s = await open(path);
        expect(s.status === 503, `${path}: HTTP ${s.status}, want 503`);
        streams++;
      }
    }
    expect(resumes().length === 0, `woken by background traffic: ${resumes().join(" | ")}`);
    await new Promise((r) => setTimeout(r, 5000));
  }
  const unauth = await open("/api/preview/tunnel?port=5173", { auth: false });
  expect(unauth.status === 401, `unauthorized tunnel: HTTP ${unauth.status}, want 401`);
  console.log(`  ✓ ${tunnel} tunnel probes refused (403 + x-t3-tunnel-port-refused) and ${streams} stream/unknown sockets answered 503 over ${seconds} s; no resume`);
}

/** Dictation, opened by a person: exactly one wake, and the socket reaches the machine. */
export async function intentionalWake() {
  mark("intentional: dictation opened by a person");
  const started = Date.now();
  const v = await open("/ws/voice");
  expect(v.status === 101, `voice: HTTP ${v.status}, want 101 from the woken machine`);
  expect(resumes().length === 1, `want exactly one resume for the intentional open, got ${resumes().length}`);
  console.log(`  ✓ one intentional open (dictation): exactly one resume, delivered to the machine (101) after ${((Date.now() - started) / 1000).toFixed(1)} s`);
}
