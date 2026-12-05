//! The touchscreen, read straight from evdev (no libinput): a single
//! contact, as absolute `ABS_X`/`ABS_Y` + `BTN_TOUCH` or the first
//! multi-touch slot. Positions are normalised to 0..1 of the screen.

use anyhow::{Context, Result, anyhow};
use evdev::{AbsoluteAxisCode as Abs, Device, EventSummary, KeyCode};
use std::path::PathBuf;
use std::sync::mpsc::Sender;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Touch {
    Down { x: f32, y: f32 },
    Move { x: f32, y: f32 },
    Up,
}

/// How the panel is mounted relative to the screen.
#[derive(Clone, Copy, Debug, Default)]
pub struct Orientation {
    pub swap_xy: bool,
    pub invert_x: bool,
    pub invert_y: bool,
}

impl Orientation {
    pub fn from_env() -> Self {
        let on = |k: &str| std::env::var(k).is_ok_and(|v| v == "1" || v == "true");
        Self {
            swap_xy: on("TOUCH_SWAP_XY"),
            invert_x: on("TOUCH_INVERT_X"),
            invert_y: on("TOUCH_INVERT_Y"),
        }
    }

    pub fn apply(&self, x: f32, y: f32) -> (f32, f32) {
        let (x, y) = if self.swap_xy { (y, x) } else { (x, y) };
        (
            if self.invert_x { 1.0 - x } else { x },
            if self.invert_y { 1.0 - y } else { y },
        )
    }
}

#[derive(Clone, Copy, Debug)]
struct Range {
    min: i32,
    max: i32,
}

impl Range {
    fn norm(&self, v: i32) -> f32 {
        let span = (self.max - self.min).max(1) as f32;
        ((v - self.min) as f32 / span).clamp(0.0, 1.0)
    }
}

fn is_touchscreen(dev: &Device) -> bool {
    let keys = dev.supported_keys();
    let abs = dev.supported_absolute_axes();
    keys.is_some_and(|k| k.contains(KeyCode::BTN_TOUCH))
        && abs.is_some_and(|a| a.contains(Abs::ABS_X) || a.contains(Abs::ABS_MT_POSITION_X))
}

/// The touchscreen: `path` if given, else the first device that looks like one.
pub fn find(path: Option<PathBuf>) -> Result<(PathBuf, Device)> {
    if let Some(p) = path {
        let dev = Device::open(&p).with_context(|| format!("cannot open {}", p.display()))?;
        return Ok((p, dev));
    }
    evdev::enumerate()
        .find(|(_, d)| is_touchscreen(d))
        .ok_or_else(|| anyhow!("no touchscreen found under /dev/input"))
}

/// Folds evdev events into touches (pure: tested without a device).
#[derive(Debug)]
pub struct Tracker {
    x: Range,
    y: Range,
    orientation: Orientation,
    raw: (i32, i32),
    touching: bool,
    reported: Option<(i32, i32)>,
}

impl Tracker {
    fn new(x: Range, y: Range, orientation: Orientation) -> Self {
        Self {
            x,
            y,
            orientation,
            raw: (0, 0),
            touching: false,
            reported: None,
        }
    }

    fn pos(&self) -> (f32, f32) {
        self.orientation
            .apply(self.x.norm(self.raw.0), self.y.norm(self.raw.1))
    }

    /// One evdev event in; a touch out at each `SYN_REPORT` that changed something.
    pub fn feed(&mut self, event: EventSummary) -> Option<Touch> {
        match event {
            EventSummary::AbsoluteAxis(_, Abs::ABS_X | Abs::ABS_MT_POSITION_X, v) => {
                self.raw.0 = v;
                None
            }
            EventSummary::AbsoluteAxis(_, Abs::ABS_Y | Abs::ABS_MT_POSITION_Y, v) => {
                self.raw.1 = v;
                None
            }
            EventSummary::Key(_, KeyCode::BTN_TOUCH, v) => {
                self.touching = v != 0;
                None
            }
            EventSummary::Synchronization(..) => {
                let (x, y) = self.pos();
                match (self.touching, self.reported) {
                    (true, None) => {
                        self.reported = Some(self.raw);
                        Some(Touch::Down { x, y })
                    }
                    (true, Some(prev)) if prev != self.raw => {
                        self.reported = Some(self.raw);
                        Some(Touch::Move { x, y })
                    }
                    (false, Some(_)) => {
                        self.reported = None;
                        Some(Touch::Up)
                    }
                    _ => None,
                }
            }
            _ => None,
        }
    }
}

/// An open touchscreen, grabbed (the console does not see its touches).
struct Opened {
    dev: Device,
    tracker: Tracker,
    label: String,
}

fn open(path: Option<PathBuf>, orientation: Orientation) -> Result<Opened> {
    let (path, mut dev) = find(path)?;
    let name = format!("{} ({})", dev.name().unwrap_or("?"), path.display());
    let mut x = None;
    let mut y = None;
    for (axis, info) in dev.get_absinfo()? {
        let r = Range {
            min: info.minimum(),
            max: info.maximum(),
        };
        match axis {
            Abs::ABS_X => x = Some(r),
            Abs::ABS_Y => y = Some(r),
            Abs::ABS_MT_POSITION_X if x.is_none() => x = Some(r),
            Abs::ABS_MT_POSITION_Y if y.is_none() => y = Some(r),
            _ => {}
        }
    }
    let (x, y) = x.zip(y).ok_or_else(|| anyhow!("{name}: no X/Y axes"))?;
    if let Err(e) = dev.grab() {
        eprintln!("touch: cannot grab {name}: {e}");
    }
    Ok(Opened {
        dev,
        tracker: Tracker::new(x, y, orientation),
        label: format!("{name} x={}..{} y={}..{}", x.min, x.max, y.min, y.max),
    })
}

/// How long to wait before looking for the touchscreen again.
const REOPEN_EVERY: std::time::Duration = std::time::Duration::from_secs(2);

/// Reads the touchscreen on its own thread and sends each touch through
/// `send` (wrapped by `wrap`). USB touch controllers drop off the bus and
/// come back (as another `eventN`): the thread then looks for one again
/// every 2 s, for as long as the app runs. Returns the first device found,
/// or why there is none yet.
pub fn spawn<T: Send + 'static>(
    path: Option<PathBuf>,
    orientation: Orientation,
    send: Sender<T>,
    wrap: fn(Touch) -> T,
) -> Result<String> {
    let first = open(path.clone(), orientation);
    let label = match &first {
        Ok(o) => o.label.clone(),
        Err(e) => format!("none yet ({e:#})"),
    };
    let mut current = first.ok();
    std::thread::Builder::new()
        .name("touch".into())
        .spawn(move || {
            loop {
                let Some(mut o) = current.take() else {
                    std::thread::sleep(REOPEN_EVERY);
                    // A fixed path may change after a replug: then any touchscreen.
                    current = open(path.clone(), orientation)
                        .or_else(|_| open(None, orientation))
                        .ok();
                    if let Some(o) = &current {
                        eprintln!("touch: using {}", o.label);
                    }
                    continue;
                };
                let lost = match o.dev.fetch_events() {
                    Ok(events) => {
                        for ev in events {
                            if let Some(t) = o.tracker.feed(ev.destructure())
                                && send.send(wrap(t)).is_err()
                            {
                                return; // the app is gone
                            }
                        }
                        false
                    }
                    Err(e) => {
                        eprintln!("touch: {} lost: {e}", o.label);
                        true
                    }
                };
                if lost {
                    // A finger on the glass when it went: lift it.
                    if o.tracker.touching && send.send(wrap(Touch::Up)).is_err() {
                        return;
                    }
                } else {
                    current = Some(o);
                }
            }
        })?;
    Ok(label)
}

#[cfg(test)]
mod tests {
    use super::*;
    use evdev::{AbsoluteAxisEvent, KeyEvent, SynchronizationCode, SynchronizationEvent};

    fn abs(code: Abs, v: i32) -> EventSummary {
        EventSummary::AbsoluteAxis(AbsoluteAxisEvent::new(code, v), code, v)
    }
    fn key(v: i32) -> EventSummary {
        EventSummary::Key(KeyEvent::new(KeyCode::BTN_TOUCH, v), KeyCode::BTN_TOUCH, v)
    }
    fn syn() -> EventSummary {
        let c = SynchronizationCode::SYN_REPORT;
        EventSummary::Synchronization(SynchronizationEvent::new(c, 0), c, 0)
    }
    fn tracker(o: Orientation) -> Tracker {
        let r = Range { min: 0, max: 1000 };
        Tracker::new(r, r, o)
    }

    #[test]
    fn a_tap_is_down_then_up() {
        let mut t = tracker(Orientation::default());
        assert_eq!(t.feed(abs(Abs::ABS_X, 250)), None);
        assert_eq!(t.feed(abs(Abs::ABS_Y, 500)), None);
        assert_eq!(t.feed(key(1)), None);
        assert_eq!(t.feed(syn()), Some(Touch::Down { x: 0.25, y: 0.5 }));
        assert_eq!(t.feed(key(0)), None);
        assert_eq!(t.feed(syn()), Some(Touch::Up));
        assert_eq!(t.feed(syn()), None);
    }

    #[test]
    fn a_drag_moves_only_when_the_position_changes() {
        let mut t = tracker(Orientation::default());
        t.feed(key(1));
        t.feed(syn());
        assert_eq!(t.feed(syn()), None);
        t.feed(abs(Abs::ABS_X, 1000));
        assert_eq!(t.feed(syn()), Some(Touch::Move { x: 1.0, y: 0.0 }));
    }

    #[test]
    fn the_orientation_swaps_and_inverts() {
        let mut t = tracker(Orientation {
            swap_xy: true,
            invert_x: true,
            invert_y: false,
        });
        t.feed(abs(Abs::ABS_X, 200));
        t.feed(abs(Abs::ABS_Y, 900));
        t.feed(key(1));
        let Some(Touch::Down { x, y }) = t.feed(syn()) else {
            panic!("no touch");
        };
        assert!((x - 0.1).abs() < 1e-6 && (y - 0.2).abs() < 1e-6);
    }

    #[test]
    fn positions_outside_the_range_are_clamped() {
        let r = Range { min: 100, max: 200 };
        assert_eq!(r.norm(50), 0.0);
        assert_eq!(r.norm(250), 1.0);
    }
}
