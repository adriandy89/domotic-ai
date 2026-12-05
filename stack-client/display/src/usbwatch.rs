//! `domotic-display touch-watch`: the root helper for touch controllers that
//! drop off the USB bus (see docs/status/2026-12-05-display-spike.md). When no
//! touchscreen shows up for a while, it re-enumerates the USB hub named in
//! `TOUCH_USB_RESET` (sysfs `authorized` 0 → 1). Never a guessed device:
//! without that setting it only watches and logs.

use crate::{config, touch};
use anyhow::{Result, bail};
use std::time::{Duration, Instant};

/// How long the touchscreen may be missing before a reset.
const GRACE_S: f64 = 20.0;
/// After a reset, wait this long before the next (doubling, up to `MAX_WAIT_S`).
const FIRST_WAIT_S: f64 = 60.0;
const MAX_WAIT_S: f64 = 900.0;
const POLL: Duration = Duration::from_secs(5);

#[derive(Debug, PartialEq)]
pub enum Step {
    Wait,
    Reset,
}

/// When to reset: pure, so tested without a device.
#[derive(Debug, Default)]
pub struct Watch {
    missing_since: Option<f64>,
    resets: u32,
    next_allowed: f64,
}

impl Watch {
    pub fn tick(&mut self, now: f64, present: bool) -> Step {
        if present {
            *self = Self::default();
            return Step::Wait;
        }
        let since = *self.missing_since.get_or_insert(now);
        if now - since < GRACE_S || now < self.next_allowed {
            return Step::Wait;
        }
        let wait = (FIRST_WAIT_S * 2f64.powi(self.resets.min(8) as i32)).min(MAX_WAIT_S);
        self.resets += 1;
        self.next_allowed = now + wait;
        Step::Reset
    }
}

/// A USB device name in sysfs (`1-1`, `1-1.4`, `usb1`): nothing that could
/// leave `/sys/bus/usb/devices`.
pub fn usb_path(raw: &str) -> Result<String> {
    let port = |s: &str| !s.is_empty() && s.len() <= 3 && s.bytes().all(|b| b.is_ascii_digit());
    let ok = match raw.split_once('-') {
        Some((bus, ports)) => port(bus) && ports.split('.').all(port),
        None => raw.strip_prefix("usb").is_some_and(port),
    };
    if ok {
        Ok(raw.to_string())
    } else {
        bail!("TOUCH_USB_RESET must be a USB device such as 1-1 or 1-1.4, not {raw:?}")
    }
}

fn reset(path: &str) -> Result<()> {
    let file = format!("/sys/bus/usb/devices/{path}/authorized");
    std::fs::write(&file, "0")?;
    std::thread::sleep(Duration::from_secs(1));
    std::fs::write(&file, "1")?;
    Ok(())
}

pub fn run() -> Result<()> {
    let vars = config::vars()?;
    let target = match vars.get("TOUCH_USB_RESET").map(|s| s.trim()) {
        None | Some("") => None,
        Some(raw) => Some(usb_path(raw)?),
    };
    match &target {
        Some(p) => eprintln!("touch-watch: resetting USB {p} when the touchscreen is missing"),
        None => eprintln!("touch-watch: no TOUCH_USB_RESET, only watching"),
    }
    let start = Instant::now();
    let mut watch = Watch::default();
    let mut was_present = None;
    loop {
        let present = touch::find(None).is_ok();
        if was_present != Some(present) {
            eprintln!(
                "touch-watch: touchscreen {}",
                if present { "present" } else { "missing" }
            );
            was_present = Some(present);
        }
        if watch.tick(start.elapsed().as_secs_f64(), present) == Step::Reset {
            match &target {
                Some(p) => match reset(p) {
                    Ok(()) => eprintln!("touch-watch: USB {p} re-enumerated"),
                    Err(e) => eprintln!("touch-watch: cannot reset USB {p}: {e:#}"),
                },
                None => eprintln!("touch-watch: still no touchscreen (set TOUCH_USB_RESET)"),
            }
        }
        std::thread::sleep(POLL);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_touchscreen_gets_a_reset_after_the_grace_then_less_often() {
        let mut w = Watch::default();
        assert_eq!(w.tick(0.0, false), Step::Wait);
        assert_eq!(w.tick(19.0, false), Step::Wait);
        assert_eq!(w.tick(20.0, false), Step::Reset);
        assert_eq!(w.tick(25.0, false), Step::Wait, "not again right away");
        assert_eq!(w.tick(80.0, false), Step::Reset, "60 s later");
        assert_eq!(w.tick(150.0, false), Step::Wait);
        assert_eq!(w.tick(200.0, false), Step::Reset, "120 s later");
        for i in 0..20 {
            w.tick(1000.0 + i as f64 * 1000.0, false);
        }
        let last = w.next_allowed;
        assert_eq!(w.tick(last, false), Step::Reset);
        assert_eq!(w.next_allowed - last, MAX_WAIT_S, "never more than 15 min");
    }

    #[test]
    fn a_present_touchscreen_starts_over() {
        let mut w = Watch::default();
        w.tick(0.0, false);
        assert_eq!(w.tick(20.0, false), Step::Reset);
        assert_eq!(w.tick(30.0, true), Step::Wait);
        assert_eq!(w.tick(35.0, false), Step::Wait, "a new grace");
        assert_eq!(w.tick(55.0, false), Step::Reset);
    }

    #[test]
    fn only_usb_device_names_are_accepted() {
        for ok in ["1-1", "1-1.4", "2-1.2.3", "usb1"] {
            assert_eq!(usb_path(ok).unwrap(), ok);
        }
        for bad in [
            "",
            "1",
            "1-",
            "-1",
            "1-1/../../x",
            "../1-1",
            "1-1 ",
            "usb",
            "usbx",
            "1-1.a",
            "1-1..2",
        ] {
            assert!(usb_path(bad).is_err(), "{bad:?}");
        }
    }
}
