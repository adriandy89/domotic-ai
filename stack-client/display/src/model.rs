//! The home as the display knows it: the snapshot, then live data from the
//! stream, plus the values of commands still on their way (optimistic, for
//! a few seconds or until the device reports).

use crate::contract::{Device, Snapshot, StreamEvent};
use crate::sense::{self, Sense, Tone};
use serde_json::{Map, Value};
use std::collections::HashMap;
use std::time::{Duration, Instant};

/// How long a sent value is shown before the device's own report.
pub const PENDING_FOR: Duration = Duration::from_secs(10);
/// Once the platform took the command, how long to wait for the report.
const REPORT_WAIT: Duration = Duration::from_secs(5);

/// What a marker shows.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    On,
    Off,
    /// A safety reading is active (smoke, leak, gas, tamper…).
    Alert,
    Offline,
    /// No primary state (a sensor) or a value it does not know.
    Neutral,
}

/// What applying a stream event did.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Applied {
    Nothing,
    Changed,
    /// The model changed on the platform: fetch the snapshot again.
    Refetch,
}

/// Whether two device values are the same (`"ON"` and `"on"` are).
pub fn same_value(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::String(x), Value::String(y)) => x.eq_ignore_ascii_case(y),
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        _ => a == b,
    }
}

struct Pending {
    values: Map<String, Value>,
    until: Instant,
    /// The last command that set values here: only its refusal clears them.
    request_id: String,
    /// Still on its way to the platform: shown however long that takes.
    in_flight: bool,
}

pub struct HomeState {
    pub snapshot: Snapshot,
    index: HashMap<String, usize>,
    pending: HashMap<String, Pending>,
}

impl HomeState {
    pub fn new(snapshot: Snapshot) -> Self {
        let index = snapshot
            .devices
            .iter()
            .enumerate()
            .map(|(i, d)| (d.id.clone(), i))
            .collect();
        Self {
            snapshot,
            index,
            pending: HashMap::new(),
        }
    }

    /// A new snapshot (same home): keeps the commands on their way, and
    /// any device data newer than the snapshot's (a report that arrived on
    /// the stream while the snapshot was on its way).
    pub fn replace(&mut self, snapshot: Snapshot) {
        let pending = std::mem::take(&mut self.pending);
        let old = std::mem::replace(self, Self::new(snapshot));
        for d in old.snapshot.devices {
            if let Some(&i) = self.index.get(&d.id) {
                let new = &mut self.snapshot.devices[i];
                // Both are ISO-8601 UTC (`toISOString`): they sort as text.
                if d.updated_at.is_some() && d.updated_at > new.updated_at {
                    new.data = d.data;
                    new.updated_at = d.updated_at;
                }
            }
        }
        self.pending = pending
            .into_iter()
            .filter(|(id, _)| self.index.contains_key(id))
            .collect();
    }

    pub fn device(&self, id: &str) -> Option<&Device> {
        self.index.get(id).map(|&i| &self.snapshot.devices[i])
    }

    pub fn devices(&self) -> &[Device] {
        &self.snapshot.devices
    }

    /// The device the hub calls `(protocol, unique_id)`.
    pub fn device_id_for(&self, protocol: &str, unique_id: &str) -> Option<String> {
        self.snapshot
            .devices
            .iter()
            .find(|d| d.protocol == protocol && d.unique_id == unique_id)
            .map(|d| d.id.clone())
    }

    pub fn apply(&mut self, event: &StreamEvent) -> Applied {
        match event {
            StreamEvent::SensorData {
                device_id,
                timestamp,
                data,
            } => {
                let Some(&i) = self.index.get(device_id) else {
                    return Applied::Nothing;
                };
                let device = &mut self.snapshot.devices[i];
                for (k, v) in data {
                    device.data.insert(k.clone(), v.clone());
                }
                if let Some(t) = timestamp.as_str() {
                    device.updated_at = Some(t.to_string());
                }
                // A report of what was sent confirms it. Another value does
                // not undo it at once: some devices echo their old state
                // first (Tuya), and the button would flick back and forth.
                // The device's word stands once the wait is over (`expire`).
                if let Some(p) = self.pending.get_mut(device_id) {
                    p.values
                        .retain(|k, sent| !data.get(k).is_some_and(|v| same_value(v, sent)));
                    if p.values.is_empty() {
                        self.pending.remove(device_id);
                    }
                }
                Applied::Changed
            }
            StreamEvent::Availability { device_id, online } => {
                let Some(&i) = self.index.get(device_id) else {
                    return Applied::Nothing;
                };
                self.snapshot.devices[i].online = *online;
                Applied::Changed
            }
            StreamEvent::HomeStatus { connected } => {
                self.snapshot.home.connected = *connected;
                Applied::Changed
            }
            StreamEvent::ModelChanged {} => Applied::Refetch,
            StreamEvent::Ping { .. } | StreamEvent::Other => Applied::Nothing,
        }
    }

    /// Shows `command`'s values on `device_id` until it reports them (or 10 s),
    /// on top of those of earlier commands still on their way.
    pub fn set_pending(
        &mut self,
        device_id: &str,
        request_id: &str,
        command: &Map<String, Value>,
        now: Instant,
    ) {
        let Some(&i) = self.index.get(device_id) else {
            return;
        };
        // What the device already has is not waited for: the hub passes on
        // only what changes, so it would never be reported. It still takes
        // the place of an earlier value on its way.
        let data = &self.snapshot.devices[i].data;
        let (has, new): (Vec<_>, Vec<_>) = command
            .iter()
            .map(|(k, v)| (k.clone(), v.clone()))
            .partition(|(k, v)| data.get(k).is_some_and(|d| same_value(d, v)));
        let p = self
            .pending
            .entry(device_id.to_string())
            .or_insert_with(|| Pending {
                values: Map::new(),
                until: now,
                request_id: String::new(),
                in_flight: false,
            });
        for (k, _) in has {
            p.values.remove(&k);
        }
        p.values.extend(new);
        if p.values.is_empty() {
            self.pending.remove(device_id);
            return;
        }
        p.until = now + PENDING_FOR;
        p.request_id = request_id.to_string();
        p.in_flight = true;
    }

    /// The platform took `request_id`: the device's report should follow.
    /// A colour is done here: sent as `{"hex"}`, the bulb reports it in its
    /// own format, so no report could confirm it (and an echo of the old one
    /// must not).
    pub fn sent(&mut self, device_id: &str, request_id: &str, now: Instant) {
        if let Some(p) = self.pending.get_mut(device_id)
            && p.request_id == request_id
        {
            p.in_flight = false;
            p.until = p.until.max(now + REPORT_WAIT);
            p.values.retain(|_, v| !v.is_object());
            if p.values.is_empty() {
                self.pending.remove(device_id);
            }
        }
    }

    /// Drops a refused command's values at once, unless a newer command
    /// has set values since.
    pub fn clear_pending(&mut self, device_id: &str, request_id: &str) {
        if self
            .pending
            .get(device_id)
            .is_some_and(|p| p.request_id == request_id)
        {
            self.pending.remove(device_id);
        }
    }

    /// Drops values sent too long ago; true when something changed.
    pub fn expire(&mut self, now: Instant) -> bool {
        let before = self.pending.len();
        self.pending.retain(|_, p| p.in_flight || p.until > now);
        before != self.pending.len()
    }

    pub fn is_pending(&self, device_id: &str) -> bool {
        self.pending.contains_key(device_id)
    }

    /// The value shown: one on its way first, then the last reported.
    pub fn value<'a>(&'a self, device: &'a Device, property: &str) -> Option<&'a Value> {
        self.pending
            .get(&device.id)
            .and_then(|p| p.values.get(property))
            .or_else(|| device.data.get(property))
    }

    pub fn status(&self, device: &Device) -> Status {
        if !device.online {
            return Status::Offline;
        }
        // A safety reading going on: smoke, a leak, gas, tampering.
        let alert = device.readings.iter().any(|r| {
            sense::meaning(r).is_some_and(|m| m.tone == Tone::Danger)
                && self
                    .value(device, &r.property)
                    .is_some_and(|v| sense::is_active(r, v))
        });
        if alert {
            return Status::Alert;
        }
        let Some(primary) = &device.primary else {
            return Status::Neutral;
        };
        match self.value(device, &primary.property) {
            Some(v) if same_value(v, &primary.on) => Status::On,
            Some(v) if same_value(v, &primary.off) => Status::Off,
            _ => Status::Neutral,
        }
    }

    /// What its on/off readings say: open, someone there, smoke…
    pub fn sense(&self, device: &Device) -> Option<Sense> {
        sense::sense(
            device
                .readings
                .iter()
                .map(|r| (r, self.value(device, &r.property))),
        )
    }

    /// How it looks on the map: the colour of its glow and ring.
    pub fn tone(&self, device: &Device) -> Tone {
        match self.status(device) {
            Status::Offline => Tone::Offline,
            Status::Alert => Tone::Danger,
            Status::On => Tone::On,
            Status::Off | Status::Neutral => match self.sense(device) {
                Some(s) if s.active => s.tone,
                _ => Tone::Calm,
            },
        }
    }

    /// A short measure for the popover and the cards: the first reading
    /// with a number (`21.5 °C`), or nothing. States are words of their own
    /// (`sense`), and a text ("small") is not a measure.
    pub fn chip(&self, device: &Device) -> Option<String> {
        // Housekeeping values are for the panel, not the map.
        const NOT_ON_THE_MAP: [&str; 3] = ["battery", "linkquality", "voltage"];
        device
            .readings
            .iter()
            // An on/off reading stored as 1/0 is a state, not a measure.
            .filter(|r| r.kind != "binary" && !NOT_ON_THE_MAP.contains(&r.property.as_str()))
            .find_map(|r| {
                // A number, or one sent as text ("21.5").
                let f = match self.value(device, &r.property)? {
                    Value::Number(n) => n.as_f64()?,
                    Value::String(s) => s.trim().parse::<f64>().ok().filter(|f| f.is_finite())?,
                    _ => return None,
                };
                let text = if f.fract() == 0.0 {
                    format!("{f:.0}")
                } else {
                    format!("{f:.1}")
                };
                Some(match &r.unit {
                    Some(u) if !u.is_empty() => format!("{text} {u}"),
                    _ => text,
                })
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn state() -> HomeState {
        let path = format!(
            "{}/contract/fixtures/snapshot.v1.json",
            env!("CARGO_MANIFEST_DIR")
        );
        let snap: Snapshot = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        HomeState::new(snap)
    }

    fn id_of(s: &HomeState, kind: &str) -> String {
        s.devices()
            .iter()
            .find(|d| d.kind == kind)
            .unwrap()
            .id
            .clone()
    }

    fn data(device_id: &str, v: Value) -> StreamEvent {
        StreamEvent::SensorData {
            device_id: device_id.into(),
            timestamp: json!("2026-12-05T10:00:05.000Z"),
            data: v.as_object().unwrap().clone(),
        }
    }

    #[test]
    fn live_data_changes_the_marker() {
        let mut s = state();
        let light = id_of(&s, "light");
        assert_eq!(s.status(s.device(&light).unwrap()), Status::On);
        assert_eq!(
            s.apply(&data(&light, json!({"state": "OFF"}))),
            Applied::Changed
        );
        let d = s.device(&light).unwrap();
        assert_eq!(s.status(d), Status::Off);
        assert_eq!(d.updated_at.as_deref(), Some("2026-12-05T10:00:05.000Z"));
    }

    #[test]
    fn availability_home_status_and_model_changes() {
        let mut s = state();
        let light = id_of(&s, "light");
        s.apply(&StreamEvent::Availability {
            device_id: light.clone(),
            online: false,
        });
        assert_eq!(s.status(s.device(&light).unwrap()), Status::Offline);
        s.apply(&StreamEvent::HomeStatus { connected: false });
        assert!(!s.snapshot.home.connected);
        assert_eq!(s.apply(&StreamEvent::ModelChanged {}), Applied::Refetch);
        assert_eq!(s.apply(&StreamEvent::Other), Applied::Nothing);
    }

    #[test]
    fn events_of_unknown_devices_are_ignored() {
        let mut s = state();
        assert_eq!(
            s.apply(&data("ghost", json!({"state": "ON"}))),
            Applied::Nothing
        );
    }

    #[test]
    fn a_sent_value_shows_until_the_device_reports_or_it_expires() {
        let mut s = state();
        let light = id_of(&s, "light");
        let now = Instant::now();
        s.set_pending(
            &light,
            "r1",
            json!({"state": "OFF"}).as_object().unwrap(),
            now,
        );
        assert_eq!(s.status(s.device(&light).unwrap()), Status::Off);
        assert!(s.is_pending(&light));
        // The device confirms it: done.
        s.apply(&data(&light, json!({"state": "off"})));
        assert!(!s.is_pending(&light));
        assert_eq!(s.status(s.device(&light).unwrap()), Status::Off);
        s.apply(&data(&light, json!({"state": "ON"})));
        s.set_pending(
            &light,
            "r2",
            json!({"state": "OFF"}).as_object().unwrap(),
            now,
        );
        s.sent(&light, "r2", now);
        assert!(!s.expire(now + Duration::from_secs(5)));
        assert!(s.expire(now + PENDING_FOR + Duration::from_millis(1)));
        assert_eq!(s.status(s.device(&light).unwrap()), Status::On);
    }

    #[test]
    fn an_echo_of_the_old_value_does_not_undo_a_command() {
        // A Tuya bulb answers a set with its old state, then the new one: the
        // button must not flick back and forth as if sent twice.
        let mut s = state();
        let light = id_of(&s, "light");
        let now = Instant::now();
        s.apply(&data(&light, json!({"state": "OFF"})));
        s.set_pending(
            &light,
            "r1",
            json!({"state": "ON"}).as_object().unwrap(),
            now,
        );
        s.sent(&light, "r1", now);
        s.apply(&data(&light, json!({"state": "OFF", "brightness": 10})));
        assert_eq!(
            s.status(s.device(&light).unwrap()),
            Status::On,
            "the old value echoed"
        );
        assert!(s.is_pending(&light));
        s.apply(&data(&light, json!({"state": "ON"})));
        assert!(!s.is_pending(&light), "confirmed");
        assert_eq!(s.status(s.device(&light).unwrap()), Status::On);
    }

    #[test]
    fn a_colour_is_done_once_the_platform_takes_it() {
        // Sent as a swatch's hex, reported in the bulb's own format: no report
        // can confirm it, and an echo of the old colour must not either.
        let mut s = state();
        let light = id_of(&s, "light");
        let now = Instant::now();
        s.apply(&data(&light, json!({"state": "OFF"})));
        s.set_pending(
            &light,
            "r1",
            json!({"color": {"hex": "#FF0018"}, "state": "ON"})
                .as_object()
                .unwrap(),
            now,
        );
        s.apply(&data(&light, json!({"color": {"x": 0.45, "y": 0.41}})));
        assert_eq!(
            s.value(s.device(&light).unwrap(), "color"),
            Some(&json!({"hex": "#FF0018"})),
            "still on its way"
        );
        s.sent(&light, "r1", now);
        assert_eq!(
            s.value(s.device(&light).unwrap(), "color"),
            Some(&json!({"x": 0.45, "y": 0.41})),
            "taken: the colour is done"
        );
        assert!(s.is_pending(&light), "the light was off: its ON is awaited");
        s.apply(&data(&light, json!({"state": "ON"})));
        assert!(!s.is_pending(&light));
    }

    #[test]
    fn a_value_the_device_already_has_is_not_waited_for() {
        let mut s = state();
        let light = id_of(&s, "light");
        let now = Instant::now();
        s.apply(&data(&light, json!({"state": "ON"})));
        s.set_pending(
            &light,
            "r1",
            json!({"state": "ON"}).as_object().unwrap(),
            now,
        );
        assert!(!s.is_pending(&light));
        // It also replaces an earlier value still on its way.
        s.set_pending(
            &light,
            "r2",
            json!({"state": "OFF"}).as_object().unwrap(),
            now,
        );
        assert!(s.is_pending(&light));
        s.set_pending(
            &light,
            "r3",
            json!({"state": "ON"}).as_object().unwrap(),
            now,
        );
        assert!(!s.is_pending(&light));
        assert_eq!(s.status(s.device(&light).unwrap()), Status::On);
    }

    #[test]
    fn a_device_that_did_not_change_shows_its_real_value_once_the_wait_is_over() {
        let mut s = state();
        let light = id_of(&s, "light");
        let now = Instant::now();
        s.apply(&data(&light, json!({"state": "OFF"})));
        s.set_pending(
            &light,
            "r1",
            json!({"state": "ON"}).as_object().unwrap(),
            now,
        );
        s.sent(&light, "r1", now);
        s.apply(&data(&light, json!({"state": "OFF"})));
        assert!(s.expire(now + PENDING_FOR + Duration::from_millis(1)));
        assert_eq!(s.status(s.device(&light).unwrap()), Status::Off);
    }

    #[test]
    fn a_command_still_on_its_way_keeps_its_value_then_waits_for_the_report() {
        let mut s = state();
        let light = id_of(&s, "light");
        let now = Instant::now();
        s.set_pending(
            &light,
            "r1",
            json!({"state": "OFF"}).as_object().unwrap(),
            now,
        );
        let late = now + PENDING_FOR * 3;
        assert!(!s.expire(late), "the POST is still on its way");
        s.sent(&light, "r1", late);
        assert!(!s.expire(late + Duration::from_secs(4)));
        assert!(s.expire(late + Duration::from_secs(6)));
    }

    #[test]
    fn commands_on_their_way_add_up_and_only_the_last_one_clears_them() {
        let mut s = state();
        let light = id_of(&s, "light");
        let now = Instant::now();
        s.set_pending(
            &light,
            "r1",
            json!({"state": "ON"}).as_object().unwrap(),
            now,
        );
        s.set_pending(
            &light,
            "r2",
            json!({"brightness": 40}).as_object().unwrap(),
            now,
        );
        let d = s.device(&light).unwrap();
        assert_eq!(s.value(d, "state"), Some(&json!("ON")), "kept");
        assert_eq!(s.value(d, "brightness"), Some(&json!(40)));
        s.clear_pending(&light, "r1");
        assert!(s.is_pending(&light), "an older refusal clears nothing");
        s.clear_pending(&light, "r2");
        assert!(!s.is_pending(&light));
    }

    #[test]
    fn a_snapshot_older_than_a_report_does_not_undo_it() {
        let mut s = state();
        let light = id_of(&s, "light");
        let before = s.snapshot.clone();
        s.apply(&StreamEvent::SensorData {
            device_id: light.clone(),
            timestamp: json!("2099-01-01T00:00:00.000Z"),
            data: json!({"state": "OFF"}).as_object().unwrap().clone(),
        });
        s.replace(before.clone());
        assert_eq!(s.status(s.device(&light).unwrap()), Status::Off);
        // A newer snapshot wins.
        let mut newer = before;
        let i = newer.devices.iter().position(|d| d.id == light).unwrap();
        newer.devices[i].updated_at = Some("2099-01-02T00:00:00.000Z".into());
        newer.devices[i].data.insert("state".into(), json!("ON"));
        s.replace(newer);
        assert_eq!(s.status(s.device(&light).unwrap()), Status::On);
    }

    #[test]
    fn an_active_safety_reading_is_an_alert() {
        let mut s = state();
        let sensor = id_of(&s, "sensor");
        let d = s.device(&sensor).unwrap().clone();
        let Some(reading) = d.readings.first() else {
            return;
        };
        let mut snap = s.snapshot.clone();
        let i = snap.devices.iter().position(|x| x.id == sensor).unwrap();
        snap.devices[i].readings[0].property = "water_leak".into();
        snap.devices[i].readings[0].kind = "binary".into();
        snap.devices[i]
            .data
            .insert("water_leak".into(), json!(true));
        s.replace(snap);
        assert_eq!(s.status(s.device(&sensor).unwrap()), Status::Alert);
        let _ = reading;
    }

    #[test]
    fn a_numeric_moisture_or_gas_reading_is_a_measure_not_an_alert() {
        let mut s = state();
        let sensor = id_of(&s, "sensor");
        let mut snap = s.snapshot.clone();
        let i = snap.devices.iter().position(|x| x.id == sensor).unwrap();
        let d = &mut snap.devices[i];
        if d.readings.is_empty() {
            return;
        }
        d.readings[0].property = "soil".into();
        d.readings[0].kind = "numeric".into();
        d.readings[0].device_class = Some("moisture".into());
        d.data.insert("soil".into(), json!(42));
        s.replace(snap);
        assert_ne!(s.status(s.device(&sensor).unwrap()), Status::Alert);
    }

    const WINDOW: &str = "6f1d3c2a-0b7e-4c1a-9d55-2b8f0e6a1c04";

    #[test]
    fn a_window_says_open_or_closed_and_glows_only_when_open() {
        let mut s = state();
        let d = s.device(WINDOW).unwrap();
        // zigbee2mqtt: `contact: false` is open.
        assert_eq!(s.status(d), Status::Neutral);
        assert_eq!(s.sense(d).map(|x| x.word), Some("state.open"));
        assert_eq!(s.tone(d), Tone::Warning);
        s.apply(&data(WINDOW, json!({"contact": true})));
        let d = s.device(WINDOW).unwrap();
        assert_eq!(s.sense(d).map(|x| x.word), Some("state.closed"));
        assert_eq!(s.tone(d), Tone::Calm);
    }

    #[test]
    fn someone_there_glows_and_a_radar_state_is_no_chip() {
        let mut s = state();
        let mut snap = s.snapshot.clone();
        let d = snap.devices.iter_mut().find(|d| d.id == WINDOW).unwrap();
        d.kind = "motion".into();
        d.readings = serde_json::from_value(json!([
            {"property": "presence", "type": "binary", "on": true, "off": false},
            {"property": "motion_state", "type": "enum"},
            {"property": "battery_low", "type": "binary", "on": true, "off": false}
        ]))
        .unwrap();
        d.data = json!({"presence": true, "motion_state": "small", "battery_low": true})
            .as_object()
            .unwrap()
            .clone();
        s.replace(snap);
        let d = s.device(WINDOW).unwrap();
        assert_eq!(s.sense(d).map(|x| x.word), Some("state.detected"));
        assert_eq!(s.tone(d), Tone::Info, "a low battery does not glow");
        assert_eq!(s.chip(d), None, "\"small\" is not a measure");
    }

    #[test]
    fn the_tone_follows_offline_alarm_and_on_first() {
        let mut s = state();
        let light = id_of(&s, "light");
        assert_eq!(s.tone(s.device(&light).unwrap()), Tone::On);
        s.apply(&data(&light, json!({"state": "OFF"})));
        assert_eq!(s.tone(s.device(&light).unwrap()), Tone::Calm);
        let sensor = id_of(&s, "sensor");
        assert_eq!(s.tone(s.device(&sensor).unwrap()), Tone::Calm);
        s.apply(&StreamEvent::Availability {
            device_id: WINDOW.into(),
            online: false,
        });
        assert_eq!(s.tone(s.device(WINDOW).unwrap()), Tone::Offline);
    }

    #[test]
    fn smoke_is_an_alert_on_the_platform_s_own_value() {
        let mut s = state();
        let mut snap = s.snapshot.clone();
        let d = snap.devices.iter_mut().find(|d| d.id == WINDOW).unwrap();
        d.readings = serde_json::from_value(json!([
            {"property": "smoke", "type": "binary", "on": true, "off": false}
        ]))
        .unwrap();
        d.data = json!({"smoke": false}).as_object().unwrap().clone();
        s.replace(snap);
        assert_ne!(s.status(s.device(WINDOW).unwrap()), Status::Alert);
        assert_eq!(
            s.sense(s.device(WINDOW).unwrap()).map(|x| x.word),
            Some("state.ok")
        );
        s.apply(&data(WINDOW, json!({"smoke": true})));
        let d = s.device(WINDOW).unwrap();
        assert_eq!(s.status(d), Status::Alert);
        assert_eq!(s.tone(d), Tone::Danger);
        assert_eq!(s.sense(d).map(|x| x.word), Some("state.alarm"));
    }

    #[test]
    fn a_number_sent_as_text_is_a_measure_and_an_on_off_one_never_is() {
        let mut s = state();
        let mut snap = s.snapshot.clone();
        let d = snap.devices.iter_mut().find(|d| d.id == WINDOW).unwrap();
        d.readings = serde_json::from_value(json!([
            {"property": "occupancy", "type": "binary"},
            {"property": "temperature", "type": "numeric", "unit": "°C"}
        ]))
        .unwrap();
        d.data = json!({"occupancy": 1, "temperature": "21.5"})
            .as_object()
            .unwrap()
            .clone();
        s.replace(snap);
        let d = s.device(WINDOW).unwrap();
        assert_eq!(s.chip(d).as_deref(), Some("21.5 °C"));
        assert_eq!(s.sense(d).map(|x| x.word), Some("state.detected"));
    }

    #[test]
    fn the_chip_shows_the_first_reading_with_its_unit() {
        let s = state();
        let sensor = s.device(&id_of(&s, "sensor")).unwrap();
        if let Some(r) = sensor.readings.first()
            && sensor.data.get(&r.property).is_some_and(|v| v.is_number())
        {
            let chip = s.chip(sensor).unwrap();
            assert!(chip.ends_with(r.unit.as_deref().unwrap_or("")), "{chip}");
        }
        assert!(same_value(&json!("ON"), &json!("on")));
        assert!(same_value(&json!(1), &json!(1.0)));
    }

    #[test]
    fn battery_is_not_a_chip_on_the_map() {
        let s = state();
        let lock = s.device(&id_of(&s, "lock")).unwrap();
        assert!(lock.readings.iter().any(|r| r.property == "battery"));
        assert_eq!(s.chip(lock), None);
    }
}
