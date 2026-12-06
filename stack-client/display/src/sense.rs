//! What a device's on/off readings mean (a door open or closed, someone
//! there or not, a leak, smoke) and how loud the map says it. The same
//! table as the web's (`web/src/components/device/readings.ts`, `BINARY`).

use crate::contract::Reading;
use crate::model::same_value;
use serde_json::Value;

/// How a device looks on the map: the colour of its glow and ring.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tone {
    /// Nothing going on (closed, nobody, OK, off): no glow.
    Calm,
    /// Switched on.
    On,
    /// Open.
    Warning,
    /// Someone there, a vibration.
    Info,
    /// Smoke, a leak, gas, tampering.
    Danger,
    Offline,
}

/// A binary reading known by name or class: its words (translation keys)
/// when active and when not, and the tone when active.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Meaning {
    pub active: &'static str,
    pub idle: &'static str,
    pub tone: Tone,
    /// Which one names the device when it has several (lowest first).
    rank: u8,
}

const fn m(active: &'static str, idle: &'static str, tone: Tone, rank: u8) -> Meaning {
    Meaning {
        active,
        idle,
        tone,
        rank,
    }
}

const OPEN: Meaning = m("state.open", "state.closed", Tone::Warning, 0);
const PRESENCE: Meaning = m("state.detected", "state.clear", Tone::Info, 1);
const LEAK: Meaning = m("state.leak", "state.dry", Tone::Danger, 2);
const ALARM: Meaning = m("state.alarm", "state.ok", Tone::Danger, 3);
const VIBRATION: Meaning = m("state.detected", "state.clear", Tone::Info, 4);
const TAMPER: Meaning = m("state.tampered", "state.ok", Tone::Danger, 5);

/// What an on/off reading means, if it is one the display knows. Only
/// binary readings: `moisture` or `gas` on a numeric sensor is a measure
/// (soil %, m³), not an alarm.
pub fn meaning(r: &Reading) -> Option<Meaning> {
    if r.kind != "binary" {
        return None;
    }
    let by_name = match r.property.as_str() {
        "contact" => Some(OPEN),
        "occupancy" | "presence" | "motion" => Some(PRESENCE),
        "water_leak" | "moisture" => Some(LEAK),
        "smoke" | "gas" | "carbon_monoxide" | "alarm" | "sos" => Some(ALARM),
        "vibration" => Some(VIBRATION),
        "tamper" => Some(TAMPER),
        _ => None,
    };
    by_name.or_else(|| match r.device_class.as_deref()? {
        "door" | "window" | "opening" | "garage_door" => Some(OPEN),
        "motion" | "occupancy" | "presence" => Some(PRESENCE),
        "moisture" => Some(LEAK),
        "smoke" | "gas" | "carbon_monoxide" | "safety" => Some(ALARM),
        "vibration" => Some(VIBRATION),
        "tamper" => Some(TAMPER),
        _ => None,
    })
}

/// Someone there: occupancy, presence, motion (not a vibration).
pub fn is_presence(r: &Reading) -> bool {
    meaning(r) == Some(PRESENCE)
}

/// What the security lens shows: a door or window, a leak, smoke or gas
/// (as the web's; a tamper switch is not).
pub fn is_security(r: &Reading) -> bool {
    matches!(meaning(r), Some(m) if m == OPEN || m == LEAK || m == ALARM)
}

/// Whether an on/off reading is on (open, detected…): its own `on` or
/// `off` value when the platform sends it and the value is one of them.
/// Otherwise (a platform from before them, or a value of another type, as
/// `true` for "ON"), as usual: never "OK" for smoke that is `true`. Without
/// them, zigbee2mqtt's `contact` is open when `false`.
pub fn is_active(r: &Reading, v: &Value) -> bool {
    if r.on.as_ref().is_some_and(|on| matches(v, on)) {
        return true;
    }
    if r.off.as_ref().is_some_and(|off| matches(v, off)) {
        return false;
    }
    match v {
        Value::Bool(closed) if r.property == "contact" && r.on.is_none() => !closed,
        _ => truthy(v),
    }
}

/// A stored value against a declared one, whatever the types: the
/// platform stores a payload parsed (`1`, `true`) that a config declares
/// as text ("1", "true").
fn matches(v: &Value, want: &Value) -> bool {
    if same_value(v, want) {
        return true;
    }
    match (v, want) {
        (Value::Number(n), Value::String(s)) | (Value::String(s), Value::Number(n)) => {
            s.trim().parse::<f64>().ok() == n.as_f64()
        }
        (Value::Bool(b), Value::String(s)) | (Value::String(s), Value::Bool(b)) => s
            .trim()
            .eq_ignore_ascii_case(if *b { "true" } else { "false" }),
        _ => false,
    }
}

/// The usual "on": true, a number but 0, "on", "detected"…
pub fn truthy(v: &Value) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0),
        Value::String(s) => matches!(
            s.to_ascii_lowercase().as_str(),
            "on" | "true" | "1" | "detected" | "alarm"
        ),
        _ => false,
    }
}

/// The word (translation key) for an on/off reading's value: "Open",
/// "Clear"… for the known ones, else "Yes" or "No". None for a value that
/// is not on/off.
pub fn word(r: &Reading, v: &Value) -> Option<&'static str> {
    let known = r.kind == "binary"
        || r.on.as_ref().is_some_and(|on| matches(v, on))
        || r.off.as_ref().is_some_and(|off| matches(v, off));
    if !known && !v.is_boolean() {
        return None;
    }
    let active = is_active(r, v);
    Some(match meaning(r) {
        Some(m) if active => m.active,
        Some(m) => m.idle,
        None if active => "value.yes",
        None => "value.no",
    })
}

/// A device's main on/off state now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Sense {
    /// The translation key of its word ("state.open").
    pub word: &'static str,
    pub active: bool,
    /// Its tone when active, `Calm` when not.
    pub tone: Tone,
}

/// Of a device's readings and their values, the one that names its state: a
/// danger going on first, else the first known one by rank (a door before
/// its tamper switch).
pub fn sense<'a>(
    readings: impl Iterator<Item = (&'a Reading, Option<&'a Value>)>,
) -> Option<Sense> {
    let mut best: Option<(Meaning, bool)> = None;
    for (r, v) in readings {
        let (Some(m), Some(v)) = (meaning(r), v) else {
            continue;
        };
        let active = is_active(r, v);
        let danger = |m: Meaning, active: bool| active && m.tone == Tone::Danger;
        let better = match best {
            None => true,
            Some((b, b_active)) => match (danger(m, active), danger(b, b_active)) {
                (true, false) => true,
                (false, true) => false,
                _ => m.rank < b.rank,
            },
        };
        if better {
            best = Some((m, active));
        }
    }
    best.map(|(m, active)| Sense {
        word: if active { m.active } else { m.idle },
        active,
        tone: if active { m.tone } else { Tone::Calm },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn reading(property: &str, class: Option<&str>, on: Option<Value>) -> Reading {
        Reading {
            property: property.into(),
            kind: "binary".into(),
            unit: None,
            device_class: class.map(Into::into),
            off: on.as_ref().map(|v| match v {
                Value::Bool(b) => json!(!b),
                _ => json!("OFF"),
            }),
            on,
        }
    }

    #[test]
    fn a_zigbee_door_is_open_when_its_contact_is_false() {
        // With the platform's `on`, and without (an older platform).
        for on in [Some(json!(false)), None] {
            let door = reading("contact", None, on);
            assert!(is_active(&door, &json!(false)));
            assert!(!is_active(&door, &json!(true)));
            assert_eq!(word(&door, &json!(false)), Some("state.open"));
            assert_eq!(word(&door, &json!(true)), Some("state.closed"));
        }
    }

    #[test]
    fn an_ha_door_is_open_on_its_payload() {
        let door = reading("front", Some("door"), Some(json!("ON")));
        assert!(is_active(&door, &json!("ON")));
        assert!(!is_active(&door, &json!("OFF")));
        assert_eq!(word(&door, &json!("ON")), Some("state.open"));
        assert_eq!(meaning(&door).unwrap().tone, Tone::Warning);
    }

    #[test]
    fn a_value_of_another_type_than_on_still_counts_and_fails_safe() {
        // A platform that sent "ON" for a sensor that stores `true`: smoke
        // going on must never read as "OK".
        let smoke = reading("smoke", None, Some(json!("ON")));
        assert!(is_active(&smoke, &json!(true)));
        assert!(is_active(&smoke, &json!("ON")));
        assert!(!is_active(&smoke, &json!("OFF")));
        assert!(!is_active(&smoke, &json!(false)));
        assert_eq!(word(&smoke, &json!(true)), Some("state.alarm"));
        // Stored parsed (`1`, `true`) against declared text ("1", "true"),
        // including a sensor that is on at "0".
        let leak = reading("water_leak", None, Some(json!("1")));
        assert!(is_active(&leak, &json!(1)));
        assert!(!is_active(&leak, &json!(0)));
        let mut inverted = reading("water_leak", None, Some(json!("0")));
        inverted.off = Some(json!("1"));
        assert!(is_active(&inverted, &json!(0)));
        assert!(!is_active(&inverted, &json!(1)));
        let gas = reading("gas", None, Some(json!("TRUE")));
        assert!(is_active(&gas, &json!(true)));
        // An HA door without declared payloads stores "ON"/"OFF": in words.
        let door = reading("front", Some("door"), None);
        assert_eq!(word(&door, &json!("ON")), Some("state.open"));
        assert_eq!(word(&door, &json!("OFF")), Some("state.closed"));
    }

    #[test]
    fn known_binaries_have_their_words_and_others_say_yes_or_no() {
        let cases = [
            ("occupancy", "state.detected", "state.clear", Tone::Info),
            ("presence", "state.detected", "state.clear", Tone::Info),
            ("water_leak", "state.leak", "state.dry", Tone::Danger),
            ("smoke", "state.alarm", "state.ok", Tone::Danger),
            ("vibration", "state.detected", "state.clear", Tone::Info),
            ("tamper", "state.tampered", "state.ok", Tone::Danger),
        ];
        for (property, active, idle, tone) in cases {
            let r = reading(property, None, Some(json!(true)));
            assert_eq!(word(&r, &json!(true)), Some(active), "{property}");
            assert_eq!(word(&r, &json!(false)), Some(idle), "{property}");
            assert_eq!(meaning(&r).unwrap().tone, tone, "{property}");
        }
        let low = reading("battery_low", None, Some(json!(true)));
        assert_eq!(meaning(&low), None);
        assert_eq!(word(&low, &json!(true)), Some("value.yes"));
        assert_eq!(word(&low, &json!(false)), Some("value.no"));
    }

    #[test]
    fn a_numeric_or_text_value_has_no_on_off_word() {
        let mut soil = reading("moisture", None, None);
        soil.kind = "numeric".into();
        assert_eq!(meaning(&soil), None);
        assert_eq!(word(&soil, &json!(42)), None);
        let mut state = reading("motion_state", None, None);
        state.kind = "enum".into();
        assert_eq!(word(&state, &json!("small")), None);
    }

    #[test]
    fn a_danger_names_the_device_else_the_first_known_reading() {
        let door = reading("contact", None, Some(json!(false)));
        let tamper = reading("tamper", None, Some(json!(true)));
        let (closed, open) = (json!(true), json!(false));
        let (calm, tampered) = (json!(false), json!(true));

        let s = sense([(&tamper, Some(&calm)), (&door, Some(&closed))].into_iter()).unwrap();
        assert_eq!(
            (s.word, s.active, s.tone),
            ("state.closed", false, Tone::Calm)
        );

        let s = sense([(&tamper, Some(&calm)), (&door, Some(&open))].into_iter()).unwrap();
        assert_eq!((s.word, s.tone), ("state.open", Tone::Warning));

        let s = sense([(&door, Some(&open)), (&tamper, Some(&tampered))].into_iter()).unwrap();
        assert_eq!((s.word, s.tone), ("state.tampered", Tone::Danger));

        // No value yet, or nothing known: nothing to say.
        assert_eq!(sense([(&door, None)].into_iter()), None);
        let low = reading("battery_low", None, None);
        assert_eq!(sense([(&low, Some(&tampered))].into_iter()), None);
    }
}
