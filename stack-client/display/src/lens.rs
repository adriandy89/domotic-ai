//! The 3D view's lenses: each room's floor tinted by what goes on in it,
//! someone there or something open or alarming. As the web's
//! (`web/src/lib/home3d/lenses.ts`); a device tints the room it stands in
//! (`Device::room`), and its legend never says all is calm while something
//! goes on anywhere in the home.

use crate::contract::Device;
use crate::model::{HomeState, Status};
use crate::sense;
use crate::ui::panel::{Flavor, flavor};
use crate::ui::theme::Theme;
use egui::Color32;
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Lens {
    #[default]
    Off,
    Presence,
    Security,
}

impl Lens {
    pub const ALL: [Lens; 3] = [Lens::Off, Lens::Presence, Lens::Security];

    /// How it is saved.
    pub fn key(self) -> &'static str {
        match self {
            Lens::Off => "off",
            Lens::Presence => "presence",
            Lens::Security => "security",
        }
    }

    /// A saved one; anything else is no lens.
    pub fn from_key(key: &str) -> Self {
        Self::ALL
            .into_iter()
            .find(|l| l.key() == key)
            .unwrap_or_default()
    }

    /// Its name's translation key.
    pub fn label(self) -> &'static str {
        match self {
            Lens::Off => "lens.off",
            Lens::Presence => "lens.presence",
            Lens::Security => "lens.security",
        }
    }
}

/// A lens on the home now.
#[derive(Debug, Default, PartialEq)]
pub struct LensView {
    /// The rooms to tint, by id, and with what.
    pub rooms: BTreeMap<String, Color32>,
    /// Devices of the home that report what the lens shows: with none it has
    /// nothing to say.
    pub sources: usize,
    /// Devices where it is going on but in no room (outside the rooms of
    /// the layout, or not placed in it): no floor to tint, and yet all is
    /// not calm.
    pub elsewhere: usize,
}

/// The colour a lens tints a room with.
pub fn color(lens: Lens, theme: &Theme) -> Color32 {
    match lens {
        Lens::Off => Color32::TRANSPARENT,
        Lens::Presence => theme.info,
        Lens::Security => theme.alert,
    }
}

pub fn view(lens: Lens, state: &HomeState, theme: &Theme) -> LensView {
    let mut out = LensView::default();
    if lens == Lens::Off {
        return out;
    }
    for d in state.devices() {
        let (source, on) = match lens {
            Lens::Off => (false, false),
            Lens::Presence => readings(state, d, sense::is_presence),
            Lens::Security => {
                let (source, on) = readings(state, d, sense::is_security);
                // An unlocked lock: its main button is off.
                let lock = d.primary.is_some() && flavor(d) == Flavor::Lock;
                (
                    source || lock,
                    on || (lock && state.status(d) == Status::Off),
                )
            }
        };
        out.sources += usize::from(source);
        match (&d.room, on) {
            (Some(room), true) => {
                out.rooms.insert(room.id.clone(), color(lens, theme));
            }
            (None, true) => out.elsewhere += 1,
            (_, false) => {}
        }
    }
    out
}

/// Whether the device has readings `of` the kind, and whether one is on.
fn readings(
    state: &HomeState,
    d: &Device,
    of: fn(&crate::contract::Reading) -> bool,
) -> (bool, bool) {
    let mut source = false;
    let mut on = false;
    for r in d.readings.iter().filter(|r| of(r)) {
        source = true;
        on |= state
            .value(d, &r.property)
            .is_some_and(|v| sense::is_active(r, v));
    }
    (source, on)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contract::{Room, Snapshot};
    use serde_json::json;

    const LOCK: &str = "6f1d3c2a-0b7e-4c1a-9d55-2b8f0e6a1c02";
    const WINDOW: &str = "6f1d3c2a-0b7e-4c1a-9d55-2b8f0e6a1c04";

    fn home(change: impl FnOnce(&mut Snapshot)) -> HomeState {
        let path = format!(
            "{}/contract/fixtures/snapshot.v1.json",
            env!("CARGO_MANIFEST_DIR")
        );
        let mut snap: Snapshot =
            serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        change(&mut snap);
        HomeState::new(snap)
    }

    fn device<'a>(snap: &'a mut Snapshot, id: &str) -> &'a mut Device {
        snap.devices.iter_mut().find(|d| d.id == id).unwrap()
    }

    fn in_kitchen(d: &mut Device) {
        d.room = Some(Room {
            id: "r2".into(),
            name: "Cocina".into(),
            order: 0,
        });
    }

    /// The window as a motion sensor in the kitchen.
    fn motion(someone: bool) -> HomeState {
        home(|s| {
            let d = device(s, WINDOW);
            in_kitchen(d);
            d.readings = serde_json::from_value(json!([
                {"property": "occupancy", "type": "binary", "on": true, "off": false},
                {"property": "vibration", "type": "binary", "on": true, "off": false}
            ]))
            .unwrap();
            d.data = json!({"occupancy": someone, "vibration": true})
                .as_object()
                .unwrap()
                .clone();
        })
    }

    #[test]
    fn presence_tints_the_rooms_where_someone_is() {
        let theme = Theme::default();
        let v = view(Lens::Presence, &motion(true), &theme);
        assert_eq!(v.rooms.get("r2"), Some(&theme.info));
        assert_eq!(v.sources, 1);
        // Nobody: calm, not "no data". A vibration is not someone.
        let v = view(Lens::Presence, &motion(false), &theme);
        assert!(v.rooms.is_empty());
        assert_eq!(v.sources, 1);
    }

    #[test]
    fn security_tints_an_open_window_and_an_unlocked_lock() {
        let theme = Theme::default();
        // The window is open (`contact: false`); the lock is locked.
        let state = home(|s| in_kitchen(device(s, WINDOW)));
        let v = view(Lens::Security, &state, &theme);
        assert_eq!(v.rooms.keys().collect::<Vec<_>>(), ["r2"]);
        assert_eq!(v.rooms["r2"], theme.alert);
        assert_eq!(v.sources, 2, "the window and the lock");

        let state = home(|s| {
            in_kitchen(device(s, WINDOW));
            device(s, WINDOW).data.insert("contact".into(), true.into());
            device(s, LOCK).data.insert("state".into(), "UNLOCK".into());
        });
        let v = view(Lens::Security, &state, &theme);
        assert_eq!(
            v.rooms.keys().collect::<Vec<_>>(),
            ["r1"],
            "the lock's room"
        );
    }

    #[test]
    fn devices_without_a_room_and_no_lens_tint_nothing() {
        let theme = Theme::default();
        // The window is open but in no room: no floor to tint, and yet the
        // legend must not say all is closed.
        let v = view(Lens::Security, &home(|_| {}), &theme);
        assert!(!v.rooms.contains_key("r2"));
        assert_eq!(v.elsewhere, 1);
        assert_eq!(view(Lens::Off, &motion(true), &theme), LensView::default());
    }

    #[test]
    fn a_saved_lens_comes_back_and_an_unknown_one_is_none() {
        for l in Lens::ALL {
            assert_eq!(Lens::from_key(l.key()), l);
        }
        assert_eq!(Lens::from_key("x-ray"), Lens::Off);
        assert_eq!(Lens::from_key(""), Lens::Off);
    }
}
