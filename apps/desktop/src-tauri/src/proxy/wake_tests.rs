//! What may wake a sleeping machine, driven through the proxy's real routes over real sockets,
//! with T3 Code's own authorization (`DPoP <token>`). Boat is a fake CLI that logs every call:
//! a `resume` in its log is a wake. The machine's T3 server is a fake that answers WebSocket
//! upgrades as a stopped sandbox's gateway or as T3 refusing a port.

#![cfg(unix)]

use super::router;
use crate::boat::Boat;
use crate::machine::{MachineRuntime, Power, Shared};
use crate::store::{Machine, Settings};
use crate::t3desktop::T3Desktop;
use axum::http::{HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::routing::any;
use std::collections::HashSet;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::Error as WsError;

const CLIENT_TOKEN: &str = "client-token-under-test";
const REFUSED: &str = "x-t3-tunnel-port-refused";

/// Logs each call; `info` answers the state in `$dir/state`; `resume` fails, so a wake attempt
/// ends quickly and shows in the log.
const FAKE_BOAT: &str = r#"#!/bin/sh
d="$(dirname "$0")"
[ "$1" = "--json" ] && shift
echo "$*" >> "$d/log"
case "$1" in
  info) echo "{\"sandbox\":{\"id\":\"$2\",\"state\":\"$(cat "$d/state")\"}}" ;;
  list) echo '{"sandboxes":[{"id":"bx_test","state":"stopped"}]}' ;;
  resume) echo 'resume refused by the test' >&2; exit 1 ;;
  *) exit 1 ;;
esac
"#;

/// How the fake machine answers a WebSocket upgrade.
#[derive(Clone, Copy)]
enum Upstream {
    /// Boat's gateway for a sandbox that stopped: nothing behind it.
    GatewayDown,
    /// T3 on the machine: nothing listens on the tunnel's port.
    PortRefused,
}

struct Harness {
    machine: Arc<MachineRuntime>,
    proxy: u16,
    dir: PathBuf,
    upstream: Arc<Mutex<Upstream>>,
}

impl Harness {
    async fn new(name: &str, power: Power) -> Self {
        let dir = std::env::temp_dir().join(format!("t3boat-wake-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let bin = dir.join("boat");
        std::fs::write(&bin, FAKE_BOAT).unwrap();
        std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::fs::write(dir.join("state"), "stopped").unwrap();

        let upstream = Arc::new(Mutex::new(Upstream::GatewayDown));
        let mode = upstream.clone();
        let fake_machine = axum::Router::new().fallback(any(move || {
            let mode = *mode.lock().unwrap();
            async move {
                match mode {
                    Upstream::GatewayDown => StatusCode::BAD_GATEWAY.into_response(),
                    Upstream::PortRefused => (StatusCode::FORBIDDEN, [(REFUSED, "1")], "nothing listens").into_response(),
                }
            }
        }));
        let upstream_port = serve(fake_machine).await;

        let (events, _rx) = tokio::sync::mpsc::unbounded_channel();
        let shared = Arc::new(Shared {
            boat: Boat::at(bin),
            t3: T3Desktop::at(dir.join("t3")),
            settings: RwLock::new(Settings::default()),
            events,
            http: reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).build().unwrap(),
            saving: Mutex::new(HashSet::new()),
        });
        let record = Machine {
            id: "bx_test".into(),
            sandbox_id: "bx_test".into(),
            name: "test".into(),
            size: "default".into(),
            upstream_url: format!("http://127.0.0.1:{upstream_port}"),
            upstream_token: "upstream-token".into(),
            watchdog_url: "http://127.0.0.1:9".into(),
            watchdog_secret: "secret".into(),
            local_port: 0,
            t3_version: "0".into(),
            provision_revision: "0".into(),
            environment_id: "env".into(),
            client_tokens: vec![CLIENT_TOKEN.into()],
            link_tokens: vec![],
            created_at: 0,
            next_due_at: None,
            connect: false,
            tailscale: false,
            tailnet_url: None,
            saved_stop: None,
        };
        let machine = Arc::new(MachineRuntime::new(shared, record, dir.join("machine")));
        machine.set_power_for_test(power);
        let proxy = serve(router(machine.clone())).await;
        Self { machine, proxy, dir, upstream }
    }

    fn boat_calls(&self) -> Vec<String> {
        read_log(&self.dir)
    }

    fn woke(&self) -> bool {
        self.boat_calls().iter().any(|c| c.starts_with("resume"))
    }

    /// Opens a socket on the proxy as T3 Code does; the HTTP answer if it was refused.
    async fn open(&self, path: &str) -> Result<(), (StatusCode, HeaderMap)> {
        let mut req = format!("ws://localhost:{}{path}", self.proxy).into_client_request().unwrap();
        req.headers_mut()
            .insert("authorization", HeaderValue::from_str(&format!("DPoP {CLIENT_TOKEN}")).unwrap());
        match tokio_tungstenite::connect_async(req).await {
            Ok(_) => Ok(()),
            Err(WsError::Http(res)) => {
                let mut headers = HeaderMap::new();
                for (k, v) in res.headers() {
                    headers.insert(k.clone(), v.clone());
                }
                Err((StatusCode::from_u16(res.status().as_u16()).unwrap(), headers))
            }
            Err(e) => panic!("connecting to {path}: {e}"),
        }
    }
}

fn read_log(dir: &Path) -> Vec<String> {
    std::fs::read_to_string(dir.join("log")).unwrap_or_default().lines().map(str::to_owned).collect()
}

async fn serve(app: axum::Router) -> u16 {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move { axum::serve(listener, app).await });
    port
}

/// T3 Code's tunnel probe against a sleeping machine, retried as T3 Code retries it: refused as
/// T3 refuses a port nothing listens on, every time, and the machine stays asleep and unused.
#[tokio::test]
async fn a_sleeping_machine_refuses_tunnel_retries_without_waking() {
    let h = Harness::new("tunnel-asleep", Power::Stopped).await;
    for attempt in 0..5 {
        let (status, headers) = h.open("/api/preview/tunnel?port=5173").await.expect_err("the tunnel opened");
        assert_eq!(status, StatusCode::FORBIDDEN, "attempt {attempt}");
        assert_eq!(headers[REFUSED], "1", "attempt {attempt}: T3 Code needs the refusal header to stop retrying");
    }
    assert!(!h.woke(), "boat calls: {:?}", h.boat_calls());
    assert!(h.boat_calls().is_empty(), "not even a status check: {:?}", h.boat_calls());
    assert_eq!(h.machine.power(), Power::Stopped);
    assert!(!h.machine.used_for_test(), "a refused probe is not use");
}

/// The same path as a plain request (no upgrade) never reaches the waking fallback.
#[tokio::test]
async fn a_plain_tunnel_request_does_not_wake() {
    let h = Harness::new("tunnel-plain", Power::Stopped).await;
    let res = reqwest::Client::new()
        .get(format!("http://localhost:{}/api/preview/tunnel?port=5173", h.proxy))
        .header("authorization", format!("DPoP {CLIENT_TOKEN}"))
        .send()
        .await
        .unwrap();
    assert!(!res.status().is_success(), "{}", res.status());
    assert!(!h.woke(), "boat calls: {:?}", h.boat_calls());
}

/// Device and preview streams, and any socket T3 adds later, reconnect on their own: while the
/// machine sleeps each answers 503 and nothing wakes it.
#[tokio::test]
async fn sleeping_streams_and_unknown_sockets_do_not_wake() {
    let h = Harness::new("streams-asleep", Power::Stopped).await;
    for path in ["/api/device-hub/stream", "/api/preview-stream/frames", "/ws/some-new-socket"] {
        for _ in 0..3 {
            let (status, _) = h.open(path).await.expect_err("the socket opened");
            assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{path}");
        }
    }
    assert!(!h.woke(), "boat calls: {:?}", h.boat_calls());
    assert!(!h.machine.used_for_test());
}

/// The race: Boat last said running, but the machine stopped before the proxy reached it. The
/// gateway's failure reaches T3 Code as it was, its retries too, and none of them wakes the
/// machine. Once the poll sees it stopped, the tunnel refuses itself.
#[tokio::test]
async fn a_machine_that_stops_between_poll_and_relay_is_not_woken_by_retries() {
    let h = Harness::new("race", Power::Running).await;
    for path in ["/api/preview/tunnel?port=5173", "/ws/some-new-socket", "/api/device-hub/stream"] {
        let (status, _) = h.open(path).await.expect_err("the socket opened");
        assert_eq!(status, StatusCode::BAD_GATEWAY, "{path}");
    }
    for _ in 0..3 {
        let (status, _) = h.open("/api/preview/tunnel?port=5173").await.expect_err("the tunnel opened");
        assert_eq!(status, StatusCode::BAD_GATEWAY);
    }
    assert!(!h.woke(), "boat calls: {:?}", h.boat_calls());
    assert!(!h.machine.used_for_test(), "failed relays are not use");

    // The run loop's poll notices the stop.
    h.machine.set_power_for_test(Power::Stopped);
    let (status, headers) = h.open("/api/preview/tunnel?port=5173").await.expect_err("the tunnel opened");
    assert_eq!((status, &headers[REFUSED]), (StatusCode::FORBIDDEN, &HeaderValue::from_static("1")));
    assert!(!h.woke(), "boat calls: {:?}", h.boat_calls());
}

/// A running machine's own refusal keeps its header through the proxy: without it T3 Code
/// cannot tell "nothing listens" from a failure, and retries forever.
#[tokio::test]
async fn the_machines_tunnel_refusal_reaches_t3_code_with_its_header() {
    let h = Harness::new("refusal", Power::Running).await;
    *h.upstream.lock().unwrap() = Upstream::PortRefused;
    let (status, headers) = h.open("/api/preview/tunnel?port=5173").await.expect_err("the tunnel opened");
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(headers[REFUSED], "1");
    assert!(!h.woke());
}

/// Dictation is opened by a person: it still wakes a sleeping machine.
#[tokio::test]
async fn voice_still_wakes_a_sleeping_machine() {
    let h = Harness::new("voice", Power::Stopped).await;
    let (status, _) = h.open("/ws/voice").await.expect_err("the fake Boat refuses to resume");
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert!(h.woke(), "voice must wake: boat calls {:?}", h.boat_calls());
}

/// Without T3 Code's token nothing gets as far as the machine, asleep or not.
#[tokio::test]
async fn an_unauthorized_tunnel_is_refused_before_anything_else() {
    let h = Harness::new("unauthorized", Power::Stopped).await;
    let req = format!("ws://localhost:{}/api/preview/tunnel", h.proxy).into_client_request().unwrap();
    match tokio_tungstenite::connect_async(req).await {
        Err(WsError::Http(res)) => assert_eq!(res.status().as_u16(), 401),
        other => panic!("expected 401, got {:?}", other.map(|_| ())),
    }
    assert!(!h.woke());
}

/// A wake is logged by its path alone: a query can carry tokens.
#[test]
fn a_wake_reason_never_carries_the_query() {
    assert_eq!(super::wake_reason("/api/preview/tunnel?port=1&token=secret"), "a request to /api/preview/tunnel");
    assert_eq!(super::wake_reason("/ws/voice"), "a request to /ws/voice");
    // Routes that carry their token in the path keep only the route.
    for (target, logged) in [
        ("/api/attachments/upload/tok-secret", "a request to /api/attachments/upload/…"),
        (&format!("{}tok-secret/a.png?x=1", super::assets::ROUTE), &format!("a request to {}…", super::assets::ROUTE)),
    ] {
        let reason = super::wake_reason(target);
        assert_eq!(reason, *logged);
        assert!(!reason.contains("tok-secret"));
    }
}

/// The same race on the HTTP relay: Boat last said running, the machine's gateway answers 502,
/// the relay asks Boat again and hears "stopped". A stream read T3 Code repeats on its own is
/// answered 503 and never resumes the machine, however often it is retried.
#[tokio::test]
async fn the_relay_retry_after_a_stop_does_not_wake_for_background_reads() {
    let h = Harness::new("relay-race", Power::Running).await;
    let client = reqwest::Client::new();
    for attempt in 0..3 {
        h.machine.set_power_for_test(Power::Running);
        let res = client
            .get(format!("http://localhost:{}/api/preview-stream/snapshot.jpg", h.proxy))
            .header("authorization", format!("DPoP {CLIENT_TOKEN}"))
            .send()
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::SERVICE_UNAVAILABLE, "attempt {attempt}");
    }
    let infos = h.boat_calls().iter().filter(|c| c.starts_with("info bx_test")).count();
    assert!(infos >= 3, "the relay re-checked Boat after each 502: {:?}", h.boat_calls());
    assert!(!h.woke(), "boat calls: {:?}", h.boat_calls());
    assert_eq!(h.machine.power(), Power::Stopped, "the re-check recorded the stop");
    assert!(!h.machine.used_for_test(), "background reads are not use");
}

/// The contrast: on the same race, explicit work from T3 Code (an authorized request with no
/// route of its own) still wakes the machine, once.
#[tokio::test]
async fn the_relay_retry_after_a_stop_still_wakes_for_explicit_work() {
    let h = Harness::new("relay-race-work", Power::Running).await;
    let res = reqwest::Client::new()
        .post(format!("http://localhost:{}/api/some-command", h.proxy))
        .header("authorization", format!("DPoP {CLIENT_TOKEN}"))
        .body("{}")
        .send()
        .await
        .unwrap();
    // The fake Boat refuses the resume, so the request ends 503 after the attempt.
    assert_eq!(res.status(), StatusCode::SERVICE_UNAVAILABLE);
    let resumes = h.boat_calls().iter().filter(|c| c.starts_with("resume")).count();
    assert_eq!(resumes, 1, "boat calls: {:?}", h.boat_calls());
}
