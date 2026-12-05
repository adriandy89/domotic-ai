//! Hub mode: the home's own broker (the edge engine with
//! `DISPLAY_HUB_ENABLED`), so the display keeps working without internet.
//! States arrive normalized on `edge/display/state/{protocol}/{uniqueId}`
//! (retained), commands go to `edge/display/{displayId}/cmd` and are
//! answered on `edge/display/{displayId}/res/{requestId}`. The hub counts as
//! healthy only while connected, with its retained `hub/status` saying
//! online (an LWT turns it offline when the engine dies, even if the broker
//! lives on) AND its broker enforcing this display's ACL (see `AclProbe`).

use crate::app::log;
use crate::config::{Connection, HubConfig};
use crate::contract::{CommandRequest, CommandResponse};
use rumqttc::{Client, Event, Incoming, MqttOptions, Outgoing, QoS};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// How long a command waits for the hub's answer.
pub const ANSWER_WAIT: Duration = Duration::from_secs(8);
const KEEP_ALIVE: Duration = Duration::from_secs(5);
const BACKOFF_FIRST: Duration = Duration::from_secs(1);
const BACKOFF_MAX: Duration = Duration::from_secs(30);
/// A device's state is small; anything past this is not the hub's.
const MAX_PACKET: usize = 64 * 1024;

/// Where states come from and commands go, right now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Path {
    Hub,
    Cloud,
    /// Read-only: shown from the cache, commands off.
    None,
}

/// One active path at a time: the hub when healthy (never in `Cloud`),
/// else the platform (never in `Hub`).
pub fn path(mode: Connection, hub_healthy: bool, cloud_online: bool) -> Path {
    match mode {
        Connection::Hub if hub_healthy => Path::Hub,
        Connection::Hub => Path::None,
        Connection::Auto if hub_healthy => Path::Hub,
        Connection::Auto | Connection::Cloud if cloud_online => Path::Cloud,
        Connection::Auto | Connection::Cloud => Path::None,
    }
}

pub struct Topics {
    base: String,
    display: String,
}

impl Topics {
    pub fn new(home_unique_id: &str, display_id: &str) -> Self {
        Self {
            base: format!("home/id/{home_unique_id}/edge/display"),
            display: display_id.to_string(),
        }
    }

    pub fn status(&self) -> String {
        format!("{}/hub/status", self.base)
    }

    pub fn subscriptions(&self) -> [String; 3] {
        [
            self.status(),
            format!("{}/state/#", self.base),
            format!("{}/{}/res/+", self.base, self.display),
        ]
    }

    pub fn cmd(&self) -> String {
        format!("{}/{}/cmd", self.base, self.display)
    }

    /// Readable by this display, never writable: see `AclProbe`.
    pub fn probe(&self) -> String {
        format!("{}/{}/res/acl-probe", self.base, self.display)
    }
}

/// Whether the hub's broker enforces this display's ACL, learnt once per
/// session. The display publishes to its own answer topic, which it may read
/// but not write: with the ACL the broker drops it, without one it comes
/// back, and then anyone holding this display's password (it crosses the
/// LAN in clear) could command every device of the home directly. Such a
/// hub is not used. The probe is the session's first publish (commands wait
/// for a healthy hub), and mosquitto sends a PUBLISH it delivers to the
/// sender before its PUBACK: an ack with no echo means it was dropped.
#[derive(Debug, Default)]
pub struct AclProbe {
    pkid: Option<u16>,
    acked: bool,
    echoed: bool,
}

impl AclProbe {
    pub fn sent(&mut self, pkid: u16) {
        self.pkid.get_or_insert(pkid);
    }

    pub fn acked(&mut self, pkid: u16) {
        if self.pkid == Some(pkid) {
            self.acked = true;
        }
    }

    /// It came back, now or later: the ACL is off.
    pub fn echoed(&mut self) {
        self.echoed = true;
    }

    pub fn guarded(&self) -> bool {
        self.acked && !self.echoed
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct DeviceState {
    pub protocol: String,
    pub unique_id: String,
    pub data: Map<String, Value>,
    pub online: Option<bool>,
    pub updated_at: Option<String>,
}

#[derive(Debug, PartialEq)]
pub enum HubMessage {
    Status(bool),
    /// Our own ACL probe, back: the broker let it through.
    Probe,
    State(DeviceState),
    Answer(CommandResponse),
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StateWire {
    #[serde(default)]
    data: Map<String, Value>,
    online: Option<bool>,
    updated_at: Option<String>,
}

#[derive(Deserialize)]
struct StatusWire {
    status: String,
}

/// What a message from the hub means; None for anything else (or broken).
pub fn parse(topics: &Topics, topic: &str, payload: &[u8]) -> Option<HubMessage> {
    if topic == topics.probe() {
        return Some(HubMessage::Probe);
    }
    let rest = topic.strip_prefix(&topics.base)?.strip_prefix('/')?;
    if rest == "hub/status" {
        // A cleared retained status (empty) is no hub.
        if payload.is_empty() {
            return Some(HubMessage::Status(false));
        }
        let s: StatusWire = serde_json::from_slice(payload).ok()?;
        return Some(HubMessage::Status(s.status == "online"));
    }
    if let Some(id) = rest
        .strip_prefix(topics.display.as_str())
        .and_then(|r| r.strip_prefix("/res/"))
    {
        let answer: CommandResponse = serde_json::from_slice(payload).ok()?;
        return (answer.request_id == id).then_some(HubMessage::Answer(answer));
    }
    let (protocol, unique_id) = rest.strip_prefix("state/")?.split_once('/')?;
    if protocol.is_empty() || unique_id.is_empty() {
        return None;
    }
    let s: StateWire = serde_json::from_slice(payload).ok()?;
    Some(HubMessage::State(DeviceState {
        protocol: protocol.into(),
        unique_id: unique_id.into(),
        data: s.data,
        online: s.online,
        updated_at: s.updated_at,
    }))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CmdWire<'a> {
    request_id: &'a str,
    protocol: &'a str,
    unique_id: &'a str,
    command: &'a Map<String, Value>,
}

/// A command for the hub: the platform's request plus the device's MQTT identity.
pub struct HubCommand {
    pub protocol: String,
    pub unique_id: String,
    pub request: CommandRequest,
    pub asked: Instant,
}

pub fn command_payload(c: &HubCommand) -> Vec<u8> {
    serde_json::to_vec(&CmdWire {
        request_id: &c.request.request_id,
        protocol: &c.protocol,
        unique_id: &c.unique_id,
        command: &c.request.command,
    })
    .expect("a command serializes")
}

/// What the hub thread tells the app.
pub enum HubEvent {
    Healthy(bool),
    State(DeviceState),
    Done {
        device_id: String,
        request_id: String,
        result: Result<CommandResponse, String>,
    },
}

/// The live session, while there is one.
struct Live {
    client: Client,
    /// The engine's `hub/status` says online.
    online: bool,
    /// Its broker enforces this display's ACL (`AclProbe`).
    guarded: bool,
}

impl Live {
    fn healthy(&self) -> bool {
        self.online && self.guarded
    }
}

type Session = Arc<Mutex<Option<Live>>>;

/// Starts the connection and the command threads; commands go in through
/// the returned sender.
pub fn spawn<M: Send + 'static>(
    config: HubConfig,
    home_unique_id: &str,
    display_id: &str,
    tx: Sender<M>,
    wrap: fn(HubEvent) -> M,
) -> std::io::Result<Sender<HubCommand>> {
    let session: Session = Arc::new(Mutex::new(None));
    let (answers_tx, answers_rx) = mpsc::channel::<CommandResponse>();
    let (cmd_tx, cmd_rx) = mpsc::channel::<HubCommand>();
    {
        let (session, tx) = (session.clone(), tx.clone());
        let topics = Topics::new(home_unique_id, display_id);
        std::thread::Builder::new()
            .name("hub".into())
            .spawn(move || connection_thread(config, topics, session, tx, wrap, answers_tx))?;
    }
    let topics = Topics::new(home_unique_id, display_id);
    std::thread::Builder::new()
        .name("hub-commands".into())
        .spawn(move || command_thread(topics, session, cmd_rx, answers_rx, tx, wrap))?;
    Ok(cmd_tx)
}

fn connection_thread<M>(
    config: HubConfig,
    topics: Topics,
    session: Session,
    tx: Sender<M>,
    wrap: fn(HubEvent) -> M,
    answers: Sender<CommandResponse>,
) {
    let client_id = format!("display-{}", uuid::Uuid::new_v4().simple());
    let mut backoff = BACKOFF_FIRST;
    // A lost connection is logged, and the first failure; not every retry.
    let mut quiet = false;
    let mut acl_warned = false;
    let mut reported: Option<bool> = None;
    let mut report = |healthy: bool| -> bool {
        if reported != Some(healthy) {
            reported = Some(healthy);
            return tx.send(wrap(HubEvent::Healthy(healthy))).is_ok();
        }
        true
    };
    // Health after a change of the live session; false when the app is gone.
    let refresh = |session: &Session, report: &mut dyn FnMut(bool) -> bool| -> bool {
        let healthy = session.lock().unwrap().as_ref().is_some_and(Live::healthy);
        report(healthy)
    };
    loop {
        let mut opts = MqttOptions::new(&client_id, &config.host, config.port);
        opts.set_keep_alive(KEEP_ALIVE)
            .set_clean_session(true)
            .set_max_packet_size(MAX_PACKET, MAX_PACKET);
        if let (Some(u), Some(p)) = (&config.user, &config.pass) {
            opts.set_credentials(u, p);
        }
        // A fresh client per session: what was queued in a dead one dies
        // with it, so no command is ever sent late after a reconnect.
        let (client, mut connection) = Client::new(opts, 16);
        connection
            .eventloop
            .network_options
            .set_connection_timeout(5);
        let mut connected_at = None;
        let mut probe = AclProbe::default();
        let mut acl_off = false;
        for event in connection.iter() {
            match event {
                Ok(Event::Incoming(Incoming::ConnAck(_))) => {
                    connected_at = Some(Instant::now());
                    quiet = false;
                    probe = AclProbe::default();
                    for t in topics.subscriptions() {
                        let _ = client.try_subscribe(t, QoS::AtLeastOnce);
                    }
                    let _ = client.try_publish(
                        topics.probe(),
                        QoS::AtLeastOnce,
                        false,
                        br#"{"probe":"acl"}"#.to_vec(),
                    );
                    *session.lock().unwrap() = Some(Live {
                        client: client.clone(),
                        online: false,
                        guarded: false,
                    });
                    log(format!("hub: connected to {}:{}", config.host, config.port));
                }
                Ok(Event::Outgoing(Outgoing::Publish(pkid))) => probe.sent(pkid),
                Ok(Event::Incoming(Incoming::PubAck(ack))) => {
                    probe.acked(ack.pkid);
                    if let Some(live) = session.lock().unwrap().as_mut() {
                        live.guarded = probe.guarded();
                    }
                    if !refresh(&session, &mut report) {
                        return;
                    }
                }
                Ok(Event::Incoming(Incoming::Publish(p))) => {
                    match parse(&topics, &p.topic, &p.payload) {
                        Some(HubMessage::Probe) => {
                            probe.echoed();
                            if !acl_warned {
                                log("hub: its broker lets this display write what it must not \
                                     (no ACL): not used. See stack-client/edge README, \
                                     \"Display hub\"");
                                acl_warned = true;
                            }
                            *session.lock().unwrap() = None;
                            acl_off = true;
                            if !report(false) {
                                return;
                            }
                            let _ = client.try_disconnect();
                            break;
                        }
                        Some(HubMessage::Status(online)) => {
                            if let Some(live) = session.lock().unwrap().as_mut() {
                                live.online = online;
                            }
                            if !refresh(&session, &mut report) {
                                return;
                            }
                        }
                        Some(HubMessage::State(state)) => {
                            if tx.send(wrap(HubEvent::State(state))).is_err() {
                                return;
                            }
                        }
                        Some(HubMessage::Answer(a)) => {
                            let _ = answers.send(a);
                        }
                        None => {}
                    }
                }
                Ok(_) => {}
                Err(e) => {
                    *session.lock().unwrap() = None;
                    if !quiet {
                        log(format!("hub: {e}"));
                        quiet = true;
                    }
                    if !report(false) {
                        return;
                    }
                    break;
                }
            }
        }
        *session.lock().unwrap() = None;
        drop(client);
        if acl_off {
            // Until someone fixes the broker: no point in asking often.
            backoff = BACKOFF_MAX;
        } else if connected_at.is_some_and(|t| t.elapsed() > Duration::from_secs(60)) {
            backoff = BACKOFF_FIRST;
        }
        std::thread::sleep(backoff);
        backoff = (backoff * 2).min(BACKOFF_MAX);
    }
}

/// One command at a time: sent only through a healthy session, then the
/// hub's answer awaited. No answer is UNCERTAIN (it may have run).
fn command_thread<M>(
    topics: Topics,
    session: Session,
    jobs: Receiver<HubCommand>,
    answers: Receiver<CommandResponse>,
    tx: Sender<M>,
    wrap: fn(HubEvent) -> M,
) {
    for job in jobs {
        // Answers to earlier, given-up requests (or other displays') are stale.
        while answers.try_recv().is_ok() {}
        let result = run(&topics, &session, &job, &answers);
        let done = HubEvent::Done {
            device_id: job.request.device_id,
            request_id: job.request.request_id,
            result,
        };
        if tx.send(wrap(done)).is_err() {
            return;
        }
    }
}

fn run(
    topics: &Topics,
    session: &Session,
    job: &HubCommand,
    answers: &Receiver<CommandResponse>,
) -> Result<CommandResponse, String> {
    if job.asked.elapsed() >= crate::model::PENDING_FOR {
        return Err("EXPIRED".into());
    }
    let client = match session.lock().unwrap().as_ref() {
        Some(live) if live.healthy() => live.client.clone(),
        _ => return Err("NETWORK".into()),
    };
    client
        .try_publish(topics.cmd(), QoS::AtLeastOnce, false, command_payload(job))
        .map_err(|_| "NETWORK".to_string())?;
    let until = Instant::now() + ANSWER_WAIT;
    loop {
        let left = until.saturating_duration_since(Instant::now());
        match answers.recv_timeout(left) {
            Ok(a) if a.request_id == job.request.request_id => return Ok(a),
            Ok(_) => continue,
            Err(RecvTimeoutError::Timeout) => return Err("UNCERTAIN".into()),
            Err(RecvTimeoutError::Disconnected) => return Err("NETWORK".into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOME: &str = "7f9c1e2a-0000-4000-8000-00000000abcd";
    const DISPLAY: &str = "0b6f6c1e-3d4a-4c2e-9a51-6f3f0d3c8e11";

    #[test]
    fn one_path_at_a_time() {
        use Connection::*;
        assert_eq!(path(Auto, true, true), Path::Hub, "the hub first");
        assert_eq!(path(Auto, false, true), Path::Cloud);
        assert_eq!(path(Auto, false, false), Path::None);
        assert_eq!(path(Hub, true, true), Path::Hub);
        assert_eq!(path(Hub, false, true), Path::None, "never the cloud");
        assert_eq!(path(Cloud, true, true), Path::Cloud, "never the hub");
        assert_eq!(path(Cloud, true, false), Path::None);
    }

    #[test]
    fn hub_messages_are_read_and_others_ignored() {
        let t = Topics::new(HOME, DISPLAY);
        let base = format!("home/id/{HOME}/edge/display");
        assert_eq!(
            parse(&t, &t.status(), br#"{"status":"online","version":1}"#),
            Some(HubMessage::Status(true))
        );
        assert_eq!(
            parse(&t, &t.status(), br#"{"status":"offline"}"#),
            Some(HubMessage::Status(false))
        );
        assert_eq!(parse(&t, &t.status(), b""), Some(HubMessage::Status(false)));
        let state = parse(
            &t,
            &format!("{base}/state/zigbee/salon_lamp"),
            br#"{"data":{"state":"ON"},"online":null,"updatedAt":"2026-12-05T10:00:00.000Z"}"#,
        );
        let Some(HubMessage::State(s)) = state else {
            panic!("{state:?}")
        };
        assert_eq!(
            (s.protocol.as_str(), s.unique_id.as_str()),
            ("zigbee", "salon_lamp")
        );
        assert_eq!(s.data["state"], "ON");
        assert_eq!(s.online, None);
        assert_eq!(s.updated_at.as_deref(), Some("2026-12-05T10:00:00.000Z"));
        let rid = "5d0a6e1f-8b7c-4d2e-a1f3-000000000001";
        assert_eq!(
            parse(
                &t,
                &format!("{base}/{DISPLAY}/res/{rid}"),
                format!(r#"{{"requestId":"{rid}","ok":false,"code":"FORBIDDEN_CRITICAL"}}"#)
                    .as_bytes()
            ),
            Some(HubMessage::Answer(CommandResponse {
                request_id: rid.into(),
                ok: false,
                code: Some("FORBIDDEN_CRITICAL".into()),
                error: None,
            }))
        );
        for (topic, payload) in [
            // An answer filed under another request is not its answer.
            (
                format!("{base}/{DISPLAY}/res/other"),
                format!(r#"{{"requestId":"{rid}","ok":true}}"#),
            ),
            // Nor one for another display (or the old, shared place).
            (
                format!("{base}/9c1f6c1e-3d4a-4c2e-9a51-6f3f0d3c8e22/res/{rid}"),
                format!(r#"{{"requestId":"{rid}","ok":true}}"#),
            ),
            (
                format!("{base}/res/{rid}"),
                format!(r#"{{"requestId":"{rid}","ok":true}}"#),
            ),
            (format!("{base}/state/zigbee"), "{}".into()),
            (format!("{base}/state/zigbee/x"), "not json".into()),
            (
                "home/id/other/edge/display/hub/status".to_string(),
                r#"{"status":"online"}"#.into(),
            ),
            (format!("{base}/{rid}/cmd"), "{}".into()),
        ] {
            assert_eq!(parse(&t, &topic, payload.as_bytes()), None, "{topic}");
        }
        assert_eq!(parse(&t, &t.probe(), b"{}"), Some(HubMessage::Probe));
    }

    #[test]
    fn the_hub_is_used_only_when_its_broker_drops_the_probe() {
        // Acked with no echo: the ACL kept the display from writing there.
        let mut p = AclProbe::default();
        assert!(!p.guarded(), "not before the broker answered");
        p.sent(7);
        p.sent(8); // a later publish is not the probe
        p.acked(8);
        assert!(!p.guarded());
        p.acked(7);
        assert!(p.guarded());
        // Back, even late: no ACL.
        p.echoed();
        assert!(!p.guarded());
        let mut q = AclProbe::default();
        q.sent(1);
        q.echoed();
        q.acked(1);
        assert!(!q.guarded());
    }

    #[test]
    fn a_command_carries_the_device_identity_and_absolute_values() {
        let mut command = Map::new();
        command.insert("state".into(), "ON".into());
        let c = HubCommand {
            protocol: "zigbee".into(),
            unique_id: "salon_lamp".into(),
            request: CommandRequest {
                request_id: "5d0a6e1f-8b7c-4d2e-a1f3-000000000001".into(),
                device_id: "dev-1".into(),
                command,
            },
            asked: Instant::now(),
        };
        let v: Value = serde_json::from_slice(&command_payload(&c)).unwrap();
        assert_eq!(
            v,
            serde_json::json!({
                "requestId": "5d0a6e1f-8b7c-4d2e-a1f3-000000000001",
                "protocol": "zigbee",
                "uniqueId": "salon_lamp",
                "command": { "state": "ON" }
            })
        );
        assert_eq!(
            Topics::new(HOME, DISPLAY).cmd(),
            format!("home/id/{HOME}/edge/display/0b6f6c1e-3d4a-4c2e-9a51-6f3f0d3c8e11/cmd")
        );
    }

    /// Against a real hub (see docs/status, "display hub e2e"):
    /// `HUB_E2E=host:port:user:pass:home:display cargo test hub_e2e -- --ignored --nocapture`.
    /// The hub must know `zigbee/salon_lamp` (a light) and `zigbee/front_door`
    /// (a lock) and allow the display control without critical actions; the
    /// engine is stopped by the harness after the commands.
    #[test]
    #[ignore]
    fn hub_e2e() {
        let spec = std::env::var("HUB_E2E").expect("HUB_E2E");
        let p: Vec<&str> = spec.split(':').collect();
        let config = HubConfig {
            host: p[0].into(),
            port: p[1].parse().unwrap(),
            user: Some(p[2].into()),
            pass: Some(p[3].into()),
        };
        let (home, display) = (p[4], p[5]);
        let (tx, rx) = mpsc::channel::<HubEvent>();
        let cmds = spawn(config, home, display, tx, |e| e).unwrap();
        let wait = |what: &str, secs: u64, f: &mut dyn FnMut(&HubEvent) -> bool| {
            let until = Instant::now() + Duration::from_secs(secs);
            while let Ok(e) = rx.recv_timeout(until.saturating_duration_since(Instant::now())) {
                if f(&e) {
                    eprintln!("e2e: {what}");
                    return;
                }
            }
            panic!("e2e: no {what} within {secs} s");
        };
        // The retained states come before the probe's PUBACK, so before
        // the hub is healthy: either order.
        let (mut healthy, mut lamp) = (false, false);
        wait("healthy hub and the lamp's state", 15, &mut |e| {
            healthy |= matches!(e, HubEvent::Healthy(true));
            lamp |= matches!(e, HubEvent::State(s) if s.unique_id == "salon_lamp");
            healthy && lamp
        });
        let send = |unique_id: &str, key: &str, value: &str| {
            let mut command = Map::new();
            command.insert(key.into(), value.into());
            cmds.send(HubCommand {
                protocol: "zigbee".into(),
                unique_id: unique_id.into(),
                request: CommandRequest {
                    request_id: uuid::Uuid::new_v4().to_string(),
                    device_id: unique_id.into(),
                    command,
                },
                asked: Instant::now(),
            })
            .unwrap();
        };
        send("salon_lamp", "state", "ON");
        wait(
            "lamp command accepted",
            10,
            &mut |e| matches!(e, HubEvent::Done { device_id, result: Ok(r), .. } if device_id == "salon_lamp" && r.ok),
        );
        send("front_door", "state", "UNLOCK");
        wait("lock refused", 10, &mut |e| {
            matches!(e, HubEvent::Done { device_id, result: Ok(r), .. }
                if device_id == "front_door" && !r.ok && r.code.as_deref() == Some("FORBIDDEN_CRITICAL"))
        });
        eprintln!("e2e: STOP THE ENGINE NOW");
        wait("unhealthy hub (LWT)", 40, &mut |e| {
            matches!(e, HubEvent::Healthy(false))
        });
        send("salon_lamp", "state", "OFF");
        wait(
            "no command without a healthy hub",
            5,
            &mut |e| matches!(e, HubEvent::Done { result: Err(code), .. } if code == "NETWORK"),
        );
    }

    #[test]
    fn without_a_healthy_session_nothing_is_sent() {
        let (_answers_tx, answers) = mpsc::channel();
        let session: Session = Arc::new(Mutex::new(None));
        let job = HubCommand {
            protocol: "zigbee".into(),
            unique_id: "x".into(),
            request: CommandRequest {
                request_id: "r".into(),
                device_id: "dev".into(),
                command: Map::new(),
            },
            asked: Instant::now(),
        };
        let t = Topics::new(HOME, DISPLAY);
        assert_eq!(run(&t, &session, &job, &answers), Err("NETWORK".into()));
        let old = HubCommand {
            asked: Instant::now() - crate::model::PENDING_FOR,
            ..job
        };
        assert_eq!(run(&t, &session, &old, &answers), Err("EXPIRED".into()));
    }
}
