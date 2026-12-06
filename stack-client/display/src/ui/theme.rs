//! Colours from the snapshot's palette (`palette.ui`, `palette.rooms`…),
//! with built-in values for a key it lacks.

use crate::contract::Palette;
use crate::sense::Tone;
use egui::Color32;

pub fn lerp(a: Color32, b: Color32, t: f32) -> Color32 {
    let m = |x: u8, y: u8| (x as f32 + (y as f32 - x as f32) * t).round() as u8;
    Color32::from_rgb(m(a.r(), b.r()), m(a.g(), b.g()), m(a.b(), b.b()))
}

pub fn hex(s: &str) -> Option<Color32> {
    let s = s.strip_prefix('#')?;
    if s.len() != 6 {
        return None;
    }
    let v = u32::from_str_radix(s, 16).ok()?;
    Some(Color32::from_rgb((v >> 16) as u8, (v >> 8) as u8, v as u8))
}

#[derive(Clone, Debug)]
pub struct Theme {
    pub background: Color32,
    pub surface: Color32,
    pub text: Color32,
    pub muted: Color32,
    pub accent: Color32,
    pub on: Color32,
    pub off: Color32,
    pub alert: Color32,
    pub offline: Color32,
    /// Open (a door, a window).
    pub warning: Color32,
    /// Someone there: the web's "occupied".
    pub info: Color32,
    pub wall: Color32,
    pub glass: Color32,
    /// Buttons and rails on a surface: a step lighter than it.
    pub raised: Color32,
    palette: Palette,
}

impl Default for Theme {
    fn default() -> Self {
        Self::new(&Palette::default())
    }
}

impl Theme {
    pub fn new(p: &Palette) -> Self {
        let ui = |k: &str, d: Color32| p.ui.get(k).and_then(|v| hex(v)).unwrap_or(d);
        let part = |k: &str, d: Color32| p.parts.get(k).and_then(|v| hex(v)).unwrap_or(d);
        let surface = ui("surface", Color32::from_rgb(0x1e, 0x23, 0x2b));
        let text = ui("text", Color32::from_rgb(0xf1, 0xf3, 0xf5));
        Self {
            raised: lerp(surface, text, 0.14),
            background: ui("background", Color32::from_rgb(0x14, 0x17, 0x1c)),
            surface: ui("surface", Color32::from_rgb(0x1e, 0x23, 0x2b)),
            text: ui("text", Color32::from_rgb(0xf1, 0xf3, 0xf5)),
            muted: ui("muted", Color32::from_rgb(0x8b, 0x94, 0x9e)),
            accent: ui("accent", Color32::from_rgb(0x4f, 0x8c, 0xff)),
            on: ui("on", Color32::from_rgb(0xf5, 0xc0, 0x4a)),
            off: ui("off", Color32::from_rgb(0x6b, 0x72, 0x80)),
            alert: ui("alert", Color32::from_rgb(0xe5, 0x48, 0x4d)),
            offline: ui("offline", Color32::from_rgb(0x4b, 0x55, 0x63)),
            warning: ui("warning", Color32::from_rgb(0xf5, 0x9e, 0x0b)),
            info: ui("info", Color32::from_rgb(0x0e, 0xa5, 0xe9)),
            wall: part("wall", Color32::from_rgb(0xe9, 0xe4, 0xda)),
            glass: part("glass", Color32::from_rgb(0xa9, 0xd6, 0xef)),
            palette: p.clone(),
        }
    }

    /// A marker's ring and glow. Calm is grey: only what is going on stands
    /// out.
    pub fn tone(&self, t: Tone) -> Color32 {
        match t {
            Tone::Calm => self.off,
            Tone::On => self.on,
            Tone::Warning => self.warning,
            Tone::Info => self.info,
            Tone::Danger => self.alert,
            Tone::Offline => self.offline,
        }
    }

    pub fn room(&self, kind: &str) -> Color32 {
        self.palette
            .rooms
            .get(kind)
            .or_else(|| self.palette.rooms.get("other"))
            .and_then(|v| hex(v))
            .unwrap_or(Color32::from_rgb(0x4a, 0x50, 0x5c))
    }

    pub fn floor(&self, kind: &str) -> Color32 {
        self.palette
            .floors
            .get(kind)
            .and_then(|v| hex(v))
            .unwrap_or(Color32::from_rgb(0x9d, 0x9d, 0x9a))
    }

    pub fn part(&self, role: &str) -> Color32 {
        self.palette
            .parts
            .get(role)
            .or_else(|| self.palette.parts.get("body"))
            .and_then(|v| hex(v))
            .unwrap_or(Color32::from_rgb(0xcf, 0xc8, 0xbd))
    }

    /// egui's own widgets in these colours, with finger-sized spacing.
    pub fn apply(&self, ctx: &egui::Context) {
        let mut style = (*ctx.global_style()).clone();
        let v = &mut style.visuals;
        *v = egui::Visuals::dark();
        v.panel_fill = self.background;
        v.window_fill = self.surface;
        v.extreme_bg_color = self.background;
        v.override_text_color = Some(self.text);
        v.selection.bg_fill = self.accent;
        v.widgets.inactive.weak_bg_fill = self.raised;
        v.widgets.inactive.bg_fill = self.raised;
        let hovered = lerp(self.raised, self.text, 0.1);
        v.widgets.hovered.weak_bg_fill = hovered;
        v.widgets.hovered.bg_fill = hovered;
        v.widgets.active.weak_bg_fill = self.accent;
        v.widgets.active.bg_fill = self.accent;
        style.spacing.item_spacing = egui::vec2(10.0, 10.0);
        style.spacing.button_padding = egui::vec2(14.0, 10.0);
        style.spacing.interact_size = egui::vec2(48.0, 40.0);
        style.spacing.slider_width = 200.0;
        style.interaction.tooltip_delay = f32::INFINITY;
        ctx.set_global_style(style);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hex_colours_parse_or_are_none() {
        assert_eq!(hex("#4f8cff"), Some(Color32::from_rgb(0x4f, 0x8c, 0xff)));
        assert_eq!(hex("4f8cff"), None);
        assert_eq!(hex("#fff"), None);
        assert_eq!(hex("#zzzzzz"), None);
    }

    #[test]
    fn unknown_room_kinds_use_other() {
        let mut p = Palette::default();
        p.rooms.insert("other".into(), "#010203".into());
        assert_eq!(Theme::new(&p).room("sauna"), Color32::from_rgb(1, 2, 3));
    }
}
