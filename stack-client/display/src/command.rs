//! Commands as a display sends them: absolute values only (never a
//! toggle), one fresh `requestId` each, only for a control the device
//! offers, and critical ones behind a confirmation (and the PIN if set).
//! The platform checks all of it again: this is so the UI never offers
//! what would be refused.

use crate::contract::{CommandRequest, Control, Device, DisplayInfo};
use crate::model::same_value;
use serde_json::{Map, Value};

/// What the user asked for on a device.
#[derive(Clone, Debug, PartialEq)]
pub enum Intent {
    /// The primary toggle, as the state it should end in.
    Primary { on: bool },
    /// A control set to a value.
    Set { property: String, value: Value },
}

/// May the display send to this device, and how.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Gate {
    Send,
    /// A critical device: confirm first, and enter the PIN if one is set.
    Confirm {
        pin: bool,
    },
    /// Refused here, with the platform's code for it.
    Refuse(&'static str),
}

pub fn gate(device: &Device, display: &DisplayInfo, has_pin: bool) -> Gate {
    if !display.allow_control {
        Gate::Refuse("FORBIDDEN_CONTROL")
    } else if device.critical && !display.allow_critical {
        Gate::Refuse("FORBIDDEN_CRITICAL")
    } else if device.critical {
        Gate::Confirm { pin: has_pin }
    } else {
        Gate::Send
    }
}

fn numeric(value: &Value, min: f64, max: f64, step: Option<f64>) -> Option<Value> {
    let v = value.as_f64()?;
    if !v.is_finite() || min > max {
        return None;
    }
    let mut v = v.clamp(min, max);
    if let Some(step) = step.filter(|s| *s > 0.0) {
        v = (min + ((v - min) / step).round() * step).clamp(min, max);
    }
    let whole = step.is_none_or(|s| s.fract() == 0.0) && min.fract() == 0.0;
    Some(if whole {
        Value::from(v.round() as i64)
    } else {
        serde_json::Number::from_f64(v).map(Value::Number)?
    })
}

/// The command for `intent`, or `None` when the device does not offer it
/// (fail closed: nothing is guessed).
pub fn build(device: &Device, intent: &Intent) -> Option<CommandRequest> {
    // A second value sent with the first: the light's "on" with a colour.
    let mut also = None;
    let (property, value) = match intent {
        Intent::Primary { on } => {
            let p = device.primary.as_ref()?;
            (
                p.property.clone(),
                if *on { p.on.clone() } else { p.off.clone() },
            )
        }
        Intent::Set { property, value } => {
            let control = device
                .controls
                .iter()
                .find(|c| c.property() == Some(property.as_str()))?;
            let value = match control {
                Control::Binary { on, off, .. } => [on, off]
                    .into_iter()
                    .find(|v| same_value(v, value))?
                    .clone(),
                Control::Numeric { min, max, step, .. } => numeric(value, *min, *max, *step)?,
                Control::Enum { values, .. } => {
                    values.iter().find(|v| same_value(v, value))?.clone()
                }
                Control::Color { presets, .. } => {
                    let preset = swatch(value, presets)?;
                    // On a wall display, a colour tapped on a light that is
                    // off means "this colour, now". Never on a critical
                    // device: its confirmation would not say it.
                    also = device
                        .primary
                        .as_ref()
                        .filter(|_| !device.critical)
                        .map(|p| (p.property.clone(), p.on.clone()));
                    serde_json::json!({ "hex": preset })
                }
                Control::Unknown => return None,
            };
            (property.clone(), value)
        }
    };
    let mut command = Map::new();
    command.insert(property, value);
    if let Some((property, value)) = also {
        command.entry(property).or_insert(value);
    }
    Some(CommandRequest {
        request_id: uuid::Uuid::new_v4().to_string(),
        device_id: device.id.clone(),
        command,
    })
}

/// The swatch a colour value names: only `{"hex": …}` (any case) with one
/// of the control's presets, nothing else.
fn swatch<'a>(value: &Value, presets: &'a [String]) -> Option<&'a str> {
    let object = value.as_object().filter(|o| o.len() == 1)?;
    let hex = object.get("hex")?.as_str()?;
    presets
        .iter()
        .find(|p| p.eq_ignore_ascii_case(hex))
        .map(String::as_str)
}

/// Compares a typed PIN without stopping at the first wrong digit.
pub fn pin_matches(typed: &str, pin: &str) -> bool {
    typed.len() == pin.len()
        && typed
            .bytes()
            .zip(pin.bytes())
            .fold(0u8, |acc, (a, b)| acc | (a ^ b))
            == 0
}

/// Wrong PINs slow down the next tries: three free, then a wait of 30 s
/// that doubles with each new failure, up to 5 minutes. A right PIN resets it.
#[derive(Debug, Default)]
pub struct PinGuard {
    failures: u32,
    until: f64,
}

const PIN_FREE_TRIES: u32 = 3;
const PIN_WAIT_S: f64 = 30.0;
const PIN_WAIT_MAX_S: f64 = 300.0;

impl PinGuard {
    /// After a restart: the tries already failed keep counting, and a wait
    /// that was due starts again in full (no clock to trust at boot).
    pub fn restore(failures: u32, now: f64) -> Self {
        let mut g = Self::default();
        if failures >= PIN_FREE_TRIES {
            g.failures = failures - 1;
            g.failed(now);
        } else {
            g.failures = failures;
        }
        g
    }

    pub fn failures(&self) -> u32 {
        self.failures
    }

    /// Seconds left before the PIN can be tried again, if any.
    pub fn wait(&self, now: f64) -> Option<f64> {
        (now < self.until).then_some(self.until - now)
    }

    pub fn failed(&mut self, now: f64) {
        self.failures += 1;
        if self.failures >= PIN_FREE_TRIES {
            let doublings = (self.failures - PIN_FREE_TRIES).min(8) as i32;
            self.until = now + (PIN_WAIT_S * 2f64.powi(doublings)).min(PIN_WAIT_MAX_S);
        }
    }

    pub fn passed(&mut self) {
        *self = Self::default();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contract::Snapshot;
    use serde_json::json;

    fn snapshot() -> Snapshot {
        let path = format!(
            "{}/contract/fixtures/snapshot.v1.json",
            env!("CARGO_MANIFEST_DIR")
        );
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    fn device(s: &Snapshot, kind: &str) -> Device {
        s.devices.iter().find(|d| d.kind == kind).unwrap().clone()
    }

    #[test]
    fn the_primary_toggle_sends_the_absolute_state() {
        let s = snapshot();
        let light = device(&s, "light");
        let off = build(&light, &Intent::Primary { on: false }).unwrap();
        assert_eq!(off.command, *json!({"state": "OFF"}).as_object().unwrap());
        assert_eq!(off.device_id, light.id);
        let on = build(&light, &Intent::Primary { on: true }).unwrap();
        assert_eq!(on.command["state"], json!("ON"));
        assert_ne!(on.request_id, off.request_id);
        assert!(uuid::Uuid::parse_str(&on.request_id).is_ok());
    }

    #[test]
    fn numeric_values_are_clamped_and_rounded() {
        let s = snapshot();
        let light = device(&s, "light");
        let set = |v: Value| {
            build(
                &light,
                &Intent::Set {
                    property: "brightness".into(),
                    value: v,
                },
            )
            .map(|c| c.command["brightness"].clone())
        };
        assert_eq!(set(json!(120.4)), Some(json!(120)));
        assert_eq!(set(json!(999)), Some(json!(254)));
        assert_eq!(set(json!(-3)), Some(json!(0)));
        assert_eq!(set(json!("bright")), None);
    }

    #[test]
    fn what_the_device_does_not_offer_is_not_built() {
        let s = snapshot();
        let light = device(&s, "light");
        let sensor = device(&s, "sensor");
        assert_eq!(build(&sensor, &Intent::Primary { on: true }), None);
        assert_eq!(
            build(
                &light,
                &Intent::Set {
                    property: "color".into(),
                    value: json!("red")
                }
            ),
            None
        );
    }

    #[test]
    fn a_colour_is_one_of_the_swatches_and_turns_the_light_on() {
        let s = snapshot();
        let light = device(&s, "light");
        let set = |v: Value| {
            build(
                &light,
                &Intent::Set {
                    property: "color".into(),
                    value: v,
                },
            )
            .map(|c| c.command)
        };
        assert_eq!(
            set(json!({"hex": "#FF0018"})),
            json!({"color": {"hex": "#FF0018"}, "state": "ON"})
                .as_object()
                .cloned()
        );
        // Any case; sent as the swatch reads.
        assert_eq!(
            set(json!({"hex": "#ff0018"})).unwrap()["color"],
            json!({"hex": "#FF0018"})
        );
        for bad in [
            json!({"hex": "#123456"}),
            json!({"hex": "#FF0018", "x": 0.3}),
            json!({"hex": 7}),
            json!({"x": 0.3, "y": 0.3}),
            json!("#FF0018"),
            json!("red"),
        ] {
            assert_eq!(set(bad.clone()), None, "{bad}");
        }
    }

    #[test]
    fn a_colour_light_without_a_switch_only_changes_its_colour() {
        let s = snapshot();
        let mut light = device(&s, "light");
        light.primary = None;
        let req = build(
            &light,
            &Intent::Set {
                property: "color".into(),
                value: json!({"hex": "#0000F9"}),
            },
        )
        .unwrap();
        assert_eq!(
            req.command,
            *json!({"color": {"hex": "#0000F9"}}).as_object().unwrap()
        );
    }

    #[test]
    fn a_critical_device_with_a_colour_sends_only_what_it_confirms() {
        let s = snapshot();
        let mut light = device(&s, "light");
        light.critical = true;
        let req = build(
            &light,
            &Intent::Set {
                property: "color".into(),
                value: json!({"hex": "#FF0018"}),
            },
        )
        .unwrap();
        assert_eq!(
            req.command,
            *json!({"color": {"hex": "#FF0018"}}).as_object().unwrap()
        );
    }

    #[test]
    fn critical_devices_need_permission_and_confirmation() {
        let s = snapshot();
        let lock = device(&s, "lock");
        let light = device(&s, "light");
        let mut d = s.display.clone();
        assert_eq!(gate(&light, &d, true), Gate::Send);
        assert_eq!(gate(&lock, &d, true), Gate::Confirm { pin: true });
        assert_eq!(gate(&lock, &d, false), Gate::Confirm { pin: false });
        d.allow_critical = false;
        assert_eq!(gate(&lock, &d, true), Gate::Refuse("FORBIDDEN_CRITICAL"));
        assert_eq!(gate(&light, &d, true), Gate::Send);
        d.allow_control = false;
        assert_eq!(gate(&light, &d, true), Gate::Refuse("FORBIDDEN_CONTROL"));
    }

    #[test]
    fn the_pin_must_match_exactly() {
        assert!(pin_matches("0420", "0420"));
        assert!(!pin_matches("0421", "0420"));
        assert!(!pin_matches("042", "0420"));
        assert!(!pin_matches("04200", "0420"));
    }

    #[test]
    fn wrong_pins_make_the_next_try_wait_longer_and_longer() {
        let mut g = PinGuard::default();
        g.failed(0.0);
        g.failed(1.0);
        assert_eq!(g.wait(1.0), None, "two mistakes are free");
        g.failed(2.0);
        assert_eq!(g.wait(2.0), Some(30.0));
        assert_eq!(g.wait(32.0), None);
        g.failed(40.0);
        assert_eq!(g.wait(40.0), Some(60.0));
        for i in 0..20 {
            g.failed(100.0 + i as f64);
        }
        assert_eq!(g.wait(119.0), Some(300.0), "never more than 5 minutes");
        g.passed();
        assert_eq!(g.wait(119.0), None);
    }

    #[test]
    fn a_restart_does_not_give_free_tries_back() {
        let g = PinGuard::restore(2, 0.0);
        assert_eq!(g.wait(0.0), None, "two mistakes are still free");
        let mut g = PinGuard::restore(3, 10.0);
        assert_eq!(g.failures(), 3);
        assert_eq!(g.wait(10.0), Some(30.0), "the wait starts again in full");
        g.failed(50.0);
        assert_eq!(g.wait(50.0), Some(60.0));
        let g = PinGuard::restore(4, 0.0);
        assert_eq!(g.wait(0.0), Some(60.0));
    }
}
