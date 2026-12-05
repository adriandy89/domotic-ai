//! When the screen is on. The off button or a quiet spell turns it off;
//! the first touch while off only wakes it (that whole touch is swallowed,
//! so waking never presses a button by accident).

use crate::touch::Touch;
use std::time::{Duration, Instant};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    /// Hand the touch to the UI.
    Pass,
    /// Drop it (waking, or the rest of the waking touch).
    Swallow,
    /// It woke the screen: turn it on and redraw.
    Wake,
}

#[derive(Debug)]
pub struct Power {
    on: bool,
    idle: Option<Duration>,
    last: Instant,
    swallowing: bool,
}

impl Power {
    pub fn new(idle: Option<Duration>, now: Instant) -> Self {
        Self {
            on: true,
            idle,
            last: now,
            swallowing: false,
        }
    }

    pub fn is_on(&self) -> bool {
        self.on
    }

    pub fn touch(&mut self, touch: Touch, now: Instant) -> Outcome {
        if !self.on {
            if let Touch::Down { .. } = touch {
                self.on = true;
                self.swallowing = true;
                self.last = now;
                return Outcome::Wake;
            }
            return Outcome::Swallow;
        }
        self.last = now;
        if self.swallowing {
            if touch == Touch::Up {
                self.swallowing = false;
            }
            return Outcome::Swallow;
        }
        Outcome::Pass
    }

    /// The off button.
    pub fn off(&mut self) {
        self.on = false;
        self.swallowing = false;
    }

    /// Whether the quiet spell is over (the caller then turns it off).
    pub fn idle_over(&self, now: Instant) -> bool {
        self.on
            && self
                .idle
                .is_some_and(|d| now.saturating_duration_since(self.last) >= d)
    }

    /// When to check `idle_over` next.
    pub fn deadline(&self) -> Option<Instant> {
        if self.on {
            self.idle.map(|d| self.last + d)
        } else {
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DOWN: Touch = Touch::Down { x: 0.5, y: 0.5 };
    const MOVE: Touch = Touch::Move { x: 0.6, y: 0.5 };

    #[test]
    fn the_waking_touch_is_swallowed_whole() {
        let t0 = Instant::now();
        let mut p = Power::new(None, t0);
        p.off();
        assert_eq!(p.touch(MOVE, t0), Outcome::Swallow);
        assert_eq!(p.touch(DOWN, t0), Outcome::Wake);
        assert!(p.is_on());
        assert_eq!(p.touch(MOVE, t0), Outcome::Swallow);
        assert_eq!(p.touch(Touch::Up, t0), Outcome::Swallow);
        assert_eq!(p.touch(DOWN, t0), Outcome::Pass);
    }

    #[test]
    fn a_quiet_spell_ends_it_and_touches_restart_the_timer() {
        let t0 = Instant::now();
        let mut p = Power::new(Some(Duration::from_secs(60)), t0);
        assert!(!p.idle_over(t0 + Duration::from_secs(59)));
        p.touch(DOWN, t0 + Duration::from_secs(50));
        assert!(!p.idle_over(t0 + Duration::from_secs(100)));
        assert!(p.idle_over(t0 + Duration::from_secs(110)));
        assert_eq!(p.deadline(), Some(t0 + Duration::from_secs(110)));
        p.off();
        assert!(!p.idle_over(t0 + Duration::from_secs(999)));
        assert_eq!(p.deadline(), None);
    }

    #[test]
    fn never_idle_when_unset() {
        let t0 = Instant::now();
        let p = Power::new(None, t0);
        assert!(!p.idle_over(t0 + Duration::from_secs(86_400)));
    }
}
