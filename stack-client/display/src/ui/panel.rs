//! The quick panel of a device (its primary toggle, controls and
//! readings) and the confirmation, with PIN keypad, for critical actions.

use super::icons;
use super::theme::{self, Theme};
use crate::command::Intent;
use crate::contract::{Control, Device, Reading};
use crate::i18n::I18n;
use crate::model::{HomeState, Status, same_value};
use crate::sense::{self, Tone};
use egui::{Align2, Color32, RichText, Sense, Ui, Vec2, vec2};
use serde_json::Value;
use std::collections::HashMap;

pub const WIDTH: f32 = 300.0;
/// Colour swatches per row: the web's six colours, then its whites.
const SWATCHES_PER_ROW: usize = 6;
const SWATCH_GAP: f32 = 8.0;
/// A swatch is never smaller than a fingertip.
const SWATCH_MIN: f32 = 36.0;

#[derive(Debug, PartialEq)]
pub enum PanelAction {
    None,
    Close,
    Intent(Intent),
}

/// The hex of a colour on its way to `property` (tapped, not yet reported):
/// the bulb reports its own format, so this is the only one shown as picked.
fn sending_hex<'a>(state: &'a HomeState, d: &'a Device, property: &str) -> Option<&'a str> {
    state.value(d, property)?.get("hex")?.as_str()
}

/// Round colour swatches, `SWATCHES_PER_ROW` to a row; the one `sending` is
/// ringed. Returns the preset tapped.
fn swatches<'a>(
    ui: &mut Ui,
    theme: &Theme,
    presets: &'a [String],
    sending: Option<&str>,
    enabled: bool,
) -> Option<&'a str> {
    let gap_total = SWATCH_GAP * (SWATCHES_PER_ROW - 1) as f32;
    let size =
        ((ui.available_width() - gap_total) / SWATCHES_PER_ROW as f32).clamp(SWATCH_MIN, 44.0);
    let mut tapped = None;
    for row in presets.chunks(SWATCHES_PER_ROW) {
        ui.horizontal(|ui| {
            ui.spacing_mut().item_spacing.x = SWATCH_GAP;
            for preset in row {
                // A colour the platform got wrong is skipped, never guessed.
                let Some(fill) = theme::hex(preset) else {
                    continue;
                };
                let sense = if enabled {
                    Sense::click()
                } else {
                    Sense::hover()
                };
                let (rect, resp) = ui.allocate_exact_size(Vec2::splat(size), sense);
                let ringed = sending.is_some_and(|h| h.eq_ignore_ascii_case(preset));
                let edge = if ringed {
                    egui::Stroke::new(3.0, theme.text)
                } else {
                    // Thin, so that the whites show on a light theme.
                    egui::Stroke::new(1.0, theme.muted)
                };
                let pressed = resp.is_pointer_button_down_on();
                let r = size / 2.0 - if pressed { 3.0 } else { 1.0 };
                let painter = ui.painter();
                painter.circle(rect.center(), r, fill, edge);
                if !enabled {
                    painter.circle_filled(rect.center(), r, theme.surface.gamma_multiply(0.6));
                }
                if resp.clicked() {
                    tapped = Some(preset.as_str());
                }
            }
        });
    }
    tapped
}

/// What the popover of a tapped marker asks for.
#[derive(Debug, PartialEq)]
pub enum PeekAction {
    None,
    Intent(Intent),
    /// The side panel, with everything.
    Details,
}

/// The popover's width (points).
pub const PEEK_WIDTH: f32 = 250.0;

/// What the primary button reads as, by device kind and its on/off values.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Flavor {
    Switch,
    Lock,
    Cover,
}

pub fn flavor(d: &Device) -> Flavor {
    // The words follow what the button sends: a plug with a child lock is
    // a "lock" to the platform, and its button still sends ON/OFF.
    match d.primary.as_ref().map(|p| p.on.as_str().unwrap_or("")) {
        Some(on) if on.eq_ignore_ascii_case("lock") => Flavor::Lock,
        Some(on) if on.eq_ignore_ascii_case("open") => Flavor::Cover,
        Some(_) => Flavor::Switch,
        None if d.kind == "lock" => Flavor::Lock,
        None if matches!(d.kind.as_str(), "cover" | "blind" | "curtain") => Flavor::Cover,
        None => Flavor::Switch,
    }
}

/// The status text: "On", "Locked", "Open", "Offline", "Alert".
pub fn status_text(i18n: &I18n, d: &Device, status: Status) -> Option<String> {
    let key = match (status, flavor(d)) {
        (Status::Offline, _) => "state.offline",
        (Status::Alert, _) => "state.alert",
        (Status::On, Flavor::Lock) => "state.locked",
        (Status::Off, Flavor::Lock) => "state.unlocked",
        (Status::On, Flavor::Cover) => "state.open",
        (Status::Off, Flavor::Cover) => "state.closed",
        (Status::On, Flavor::Switch) => "state.on",
        (Status::Off, Flavor::Switch) => "state.off",
        (Status::Neutral, _) => return None,
    };
    Some(i18n.t(key).to_string())
}

/// What a device's state says in words, and its tone: "Encendido",
/// "Abierto", "Detectado", "¡Fuga!", "Sin conexión"… As the web's pill.
pub fn state_word(i18n: &I18n, state: &HomeState, d: &Device) -> Option<(String, Tone)> {
    let status = state.status(d);
    match status {
        // The danger's own word ("¡Fuga!") rather than "Alerta".
        Status::Alert => {
            let word = state
                .sense(d)
                .filter(|s| s.tone == Tone::Danger)
                .map_or("state.alert", |s| s.word);
            Some((i18n.t(word).to_string(), Tone::Danger))
        }
        Status::Neutral => state.sense(d).map(|s| (i18n.t(s.word).to_string(), s.tone)),
        _ => status_text(i18n, d, status).map(|t| (t, state.tone(d))),
    }
}

/// The colour of a state's words: grey when calm or offline (as its ring),
/// else its tone's.
pub fn word_color(theme: &Theme, tone: Tone) -> Color32 {
    match tone {
        Tone::Calm | Tone::Offline => theme.muted,
        t => theme.tone(t),
    }
}

/// A state in a tinted pill ("Cerrado", "Detectado"), as on the web, and
/// "Enviando…" beside it while a command is on its way. Painted, so the
/// pill is as tall as its text and not a touch target.
pub fn state_line(ui: &mut Ui, theme: &Theme, word: Option<(&str, Color32)>, note: Option<&str>) {
    const PAD: Vec2 = vec2(10.0, 4.0);
    let font = egui::FontId::proportional(15.0);
    let p = ui.painter();
    let pill = word.map(|(w, c)| (p.layout_no_wrap(w.to_string(), font.clone(), c), c));
    let note = note.map(|n| p.layout_no_wrap(n.to_string(), font.clone(), theme.muted));
    let pill_w = pill.as_ref().map_or(0.0, |(g, _)| g.size().x + 2.0 * PAD.x);
    let gap = if pill.is_some() && note.is_some() {
        10.0
    } else {
        0.0
    };
    let note_w = note.as_ref().map_or(0.0, |g| g.size().x);
    let h = ui.text_style_height(&egui::TextStyle::Body).max(15.0) + 2.0 * PAD.y;
    let (rect, _) = ui.allocate_exact_size(vec2(pill_w + gap + note_w, h), Sense::hover());
    let p = ui.painter();
    if let Some((g, c)) = pill {
        let r = egui::Rect::from_min_size(rect.min, vec2(pill_w, h));
        p.rect_filled(r, h / 2.0, c.gamma_multiply(0.16));
        p.galley(r.center() - g.size() / 2.0, g, c);
    }
    if let Some(g) = note {
        let at = egui::pos2(
            rect.left() + pill_w + gap,
            rect.center().y - g.size().y / 2.0,
        );
        p.galley(at, g, theme.muted);
    }
}

/// The label of the action that turns the primary state to `on`.
/// A value about to be sent, in words when it is a known command.
pub fn value_text(i18n: &I18n, v: &Value) -> String {
    let key = match v.as_str().map(str::to_ascii_uppercase).as_deref() {
        Some("LOCK") => "action.lock",
        Some("UNLOCK") => "action.unlock",
        Some("ON") => "action.on",
        Some("OFF") => "action.off",
        Some("OPEN") => "action.open",
        Some("CLOSE") => "action.close",
        _ => return show_value(i18n, v),
    };
    i18n.t(key).to_string()
}

pub fn action_text(i18n: &I18n, d: &Device, on: bool) -> String {
    let key = match (flavor(d), on) {
        (Flavor::Lock, true) => "action.lock",
        (Flavor::Lock, false) => "action.unlock",
        (Flavor::Cover, true) => "action.open",
        (Flavor::Cover, false) => "action.close",
        (Flavor::Switch, true) => "action.on",
        (Flavor::Switch, false) => "action.off",
    };
    i18n.t(key).to_string()
}

/// A value in words: "Sí"/"No", "Bajo", 21.5. Never a symbol the
/// display's font lacks (it has no "✔").
pub fn show_value(i18n: &I18n, v: &Value) -> String {
    match v {
        Value::Number(n) => match n.as_f64() {
            Some(f) if f.fract() == 0.0 => format!("{f:.0}"),
            Some(f) => format!("{f:.1}"),
            None => n.to_string(),
        },
        Value::String(s) => i18n.value(s),
        Value::Bool(b) => i18n
            .t(if *b { "value.yes" } else { "value.no" })
            .to_string(),
        Value::Null => "—".into(),
        other => other.to_string(),
    }
}

/// A reading's value as shown in the panel: an on/off one in its words
/// ("Cerrado", "Detectado", "Sí"), else the value with its unit.
pub fn reading_text(i18n: &I18n, r: &Reading, v: Option<&Value>) -> String {
    let Some(v) = v else {
        return "—".into();
    };
    if let Some(word) = sense::word(r, v) {
        return i18n.t(word).to_string();
    }
    match r.unit.as_deref() {
        Some(u) if !u.is_empty() => format!("{} {u}", show_value(i18n, v)),
        _ => show_value(i18n, v),
    }
}

#[allow(clippy::too_many_arguments)]
pub fn show(
    ui: &mut Ui,
    d: &Device,
    state: &HomeState,
    theme: &Theme,
    i18n: &I18n,
    can_control: bool,
    drafts: &mut HashMap<String, f64>,
    error: Option<&str>,
) -> PanelAction {
    let mut action = PanelAction::None;
    let status = state.status(d);
    ui.horizontal(|ui| {
        let (rect, _) = ui.allocate_exact_size(vec2(36.0, 36.0), Sense::hover());
        icons::device(
            ui.painter(),
            &d.kind,
            rect.center(),
            14.0,
            word_color(theme, state.tone(d)),
            (flavor(d) == Flavor::Lock && status == Status::Off) || state.tone(d) == Tone::Warning,
        );
        ui.vertical(|ui| {
            ui.label(RichText::new(&d.name).size(18.0).strong());
            let word = state_word(i18n, state, d);
            let pending = state.is_pending(&d.id);
            if word.is_some() || pending {
                state_line(
                    ui,
                    theme,
                    word.as_ref()
                        .map(|(w, tone)| (w.as_str(), word_color(theme, *tone))),
                    pending.then(|| i18n.t("panel.sending")),
                );
            }
        });
        ui.with_layout(egui::Layout::right_to_left(egui::Align::TOP), |ui| {
            let (rect, resp) = ui.allocate_exact_size(vec2(40.0, 40.0), Sense::click());
            let c = rect.center();
            let s = egui::Stroke::new(2.5, theme.muted);
            ui.painter()
                .line_segment([c - vec2(8.0, 8.0), c + vec2(8.0, 8.0)], s);
            ui.painter()
                .line_segment([c + vec2(-8.0, 8.0), c + vec2(8.0, -8.0)], s);
            if resp.clicked() {
                action = PanelAction::Close;
            }
        });
    });
    ui.separator();
    // Up here, not after the controls: a long panel scrolls, and a refusal
    // below the fold is never seen.
    if let Some(e) = error {
        ui.label(RichText::new(e).color(theme.alert));
    }
    if !can_control {
        ui.label(RichText::new(i18n.t("panel.readonly")).color(theme.muted));
    }

    let enabled = can_control && d.online;
    if let Some(intent) = primary_button(ui, d, state, theme, i18n, enabled) {
        action = PanelAction::Intent(intent);
    }

    for control in &d.controls {
        match control {
            Control::Numeric {
                property,
                min,
                max,
                step,
                unit,
            } => {
                ui.label(RichText::new(i18n.label("control", property)).color(theme.muted));
                let current = state
                    .value(d, property)
                    .and_then(Value::as_f64)
                    .unwrap_or(*min);
                let draft = drafts.entry(property.clone()).or_insert(current);
                let mut slider = egui::Slider::new(draft, *min..=*max);
                if let Some(s) = step {
                    slider = slider.step_by(*s);
                }
                let suffix = unit.as_ref().map(|u| format!(" {u}")).unwrap_or_default();
                if !suffix.is_empty() {
                    slider = slider.suffix(suffix.clone());
                }
                // The rail takes what the value box leaves: a box with a unit
                // ("326 mired") must not push the panel off the screen.
                let width = slider_width(ui, &[*min, *max], &suffix);
                let resp = ui
                    .scope(|ui| {
                        ui.spacing_mut().slider_width = width;
                        ui.add_enabled(enabled, slider)
                    })
                    .inner;
                if resp.drag_stopped() || (resp.changed() && !resp.dragged()) {
                    action = PanelAction::Intent(Intent::Set {
                        property: property.clone(),
                        value: Value::from(*draft),
                    });
                } else if !resp.dragged() && !resp.has_focus() {
                    // Follow the device while the finger is not on it.
                    *draft = current;
                }
            }
            Control::Binary { property, on, off } => {
                let is_on = state.value(d, property).is_some_and(|v| same_value(v, on));
                ui.horizontal(|ui| {
                    ui.label(i18n.label("control", property));
                    let mut value = is_on;
                    if ui
                        .add_enabled(enabled, egui::Checkbox::without_text(&mut value))
                        .changed()
                    {
                        action = PanelAction::Intent(Intent::Set {
                            property: property.clone(),
                            value: if value { on.clone() } else { off.clone() },
                        });
                    }
                });
            }
            Control::Enum { property, values } => {
                ui.label(RichText::new(i18n.label("control", property)).color(theme.muted));
                let current = state.value(d, property);
                ui.horizontal_wrapped(|ui| {
                    for v in values {
                        let selected = current.is_some_and(|c| same_value(c, v));
                        let button = egui::Button::selectable(selected, show_value(i18n, v));
                        if ui.add_enabled(enabled, button).clicked() && !selected {
                            action = PanelAction::Intent(Intent::Set {
                                property: property.clone(),
                                value: v.clone(),
                            });
                        }
                    }
                });
            }
            Control::Color { property, presets } => {
                ui.label(RichText::new(i18n.label("control", property)).color(theme.muted));
                if let Some(preset) =
                    swatches(ui, theme, presets, sending_hex(state, d, property), enabled)
                {
                    action = PanelAction::Intent(Intent::Set {
                        property: property.clone(),
                        value: serde_json::json!({ "hex": preset }),
                    });
                }
            }
            Control::Unknown => {}
        }
    }

    if !d.readings.is_empty() {
        ui.separator();
        egui::Grid::new(("readings", &d.id))
            .num_columns(2)
            .spacing(vec2(16.0, 6.0))
            .show(ui, |ui| {
                for r in &d.readings {
                    ui.label(RichText::new(i18n.label("reading", &r.property)).color(theme.muted));
                    let value = reading_text(i18n, r, state.value(d, &r.property));
                    ui.label(RichText::new(value).strong());
                    ui.end_row();
                }
            });
    }
    action
}

/// The device's main button ("Turn on", "Lock"…), full width; the intent
/// when tapped. Nothing for a device without one (a sensor).
fn primary_button(
    ui: &mut Ui,
    d: &Device,
    state: &HomeState,
    theme: &Theme,
    i18n: &I18n,
    enabled: bool,
) -> Option<Intent> {
    let primary = d.primary.as_ref()?;
    let is_on = state
        .value(d, &primary.property)
        .is_some_and(|v| same_value(v, &primary.on));
    let label = action_text(i18n, d, !is_on);
    let fill = if is_on { theme.raised } else { theme.accent };
    let button = egui::Button::new(RichText::new(label).size(18.0))
        .fill(fill)
        .min_size(vec2(ui.available_width(), 52.0));
    ui.add_enabled(enabled, button)
        .clicked()
        .then_some(Intent::Primary { on: !is_on })
}

/// A tapped marker's popover, as on the web: the name and state, the main
/// button (or the main value of a sensor), then the way to every detail.
pub fn peek(
    ui: &mut Ui,
    d: &Device,
    state: &HomeState,
    theme: &Theme,
    i18n: &I18n,
    can_control: bool,
    error: Option<&str>,
) -> PeekAction {
    let mut action = PeekAction::None;
    ui.set_width(PEEK_WIDTH);
    ui.label(RichText::new(&d.name).size(17.0).strong());
    let word = state_word(i18n, state, d);
    let pending = state.is_pending(&d.id);
    if word.is_some() || pending {
        state_line(
            ui,
            theme,
            word.as_ref()
                .map(|(w, tone)| (w.as_str(), word_color(theme, *tone))),
            pending.then(|| i18n.t("panel.sending")),
        );
    }
    if let Some(e) = error {
        ui.label(RichText::new(e).color(theme.alert));
    }
    ui.add_space(4.0);
    match d.primary {
        Some(_) => {
            if let Some(intent) = primary_button(ui, d, state, theme, i18n, can_control && d.online)
            {
                action = PeekAction::Intent(intent);
            }
        }
        None => {
            if let Some(chip) = state.chip(d) {
                ui.label(RichText::new(chip).size(22.0).strong());
            }
        }
    }
    ui.add_space(2.0);
    let details = egui::Button::new(RichText::new(i18n.t("panel.details")).size(16.0))
        .fill(theme.surface)
        .stroke(egui::Stroke::new(1.0, theme.muted.gamma_multiply(0.6)))
        .min_size(vec2(ui.available_width(), 44.0));
    if ui.add(details).clicked() {
        action = PeekAction::Details;
    }
    action
}

/// A critical action waiting for "yes" (and the PIN).
#[derive(Debug, Clone)]
pub struct Confirm {
    pub device_id: String,
    pub intent: Intent,
    pub action: String,
    pub name: String,
    pub need_pin: bool,
    pub typed: String,
    pub wrong: bool,
    /// When it was asked (`Frame::time`): it expires, a PIN typed and left
    /// there must not wait for the next person.
    pub opened: f64,
}

#[derive(Debug, PartialEq)]
pub enum ConfirmAction {
    None,
    Cancel,
    /// "Yes" (with the typed PIN, to be checked by the caller).
    Accept,
}

fn keypad(ui: &mut Ui, c: &mut Confirm, i18n: &I18n) {
    egui::Grid::new("pin-keypad")
        .spacing(vec2(6.0, 6.0))
        .show(ui, |ui| {
            for row in [
                ["1", "2", "3"],
                ["4", "5", "6"],
                ["7", "8", "9"],
                ["C", "0", "<"],
            ] {
                for key in row {
                    let label = match key {
                        "C" => i18n.t("pin.clear").to_string(),
                        k => k.to_string(),
                    };
                    // The clear key's word is smaller, so all the keys keep one width.
                    let size = if key == "C" { 14.0 } else { 20.0 };
                    let b = egui::Button::new(RichText::new(label).size(size))
                        .min_size(vec2(76.0, 50.0));
                    if ui.add(b).clicked() {
                        c.wrong = false;
                        match key {
                            "C" => c.typed.clear(),
                            "<" => {
                                c.typed.pop();
                            }
                            k if c.typed.len() < 8 => c.typed.push_str(k),
                            _ => {}
                        }
                    }
                }
                ui.end_row();
            }
        });
}

/// A modal over everything: the question, and a keypad when a PIN is set.
/// `wait`: seconds before a PIN can be tried again, after too many wrong ones.
pub fn confirm(
    ctx: &egui::Context,
    c: &mut Confirm,
    theme: &Theme,
    i18n: &I18n,
    wait: Option<f64>,
) -> ConfirmAction {
    let screen = ctx.content_rect();
    let mut out = ConfirmAction::None;
    egui::Area::new(egui::Id::unique("display-confirm-dim"))
        .order(egui::Order::Foreground)
        .fixed_pos(screen.min)
        .show(ctx, |ui| {
            let resp = ui.allocate_rect(screen, Sense::click());
            ui.painter()
                .rect_filled(screen, 0.0, Color32::from_black_alpha(170));
            if resp.clicked() {
                out = ConfirmAction::Cancel;
            }
        });
    egui::Area::new(egui::Id::unique("display-confirm"))
        .order(egui::Order::Tooltip)
        .anchor(Align2::CENTER_CENTER, vec2(0.0, 0.0))
        .show(ctx, |ui| {
            egui::Frame::popup(ui.style())
                .fill(theme.surface)
                .inner_margin(18.0)
                .show(ui, |ui| {
                    // Landscape: the question and its buttons left, the keypad right.
                    ui.horizontal_top(|ui| {
                        ui.vertical(|ui| {
                            ui.set_width(230.0);
                            ui.label(RichText::new(i18n.t("confirm.title")).size(20.0).strong());
                            ui.label(
                                i18n.tf(
                                    "confirm.body",
                                    &[("action", &c.action), ("name", &c.name)],
                                ),
                            );
                            if c.need_pin {
                                ui.add_space(4.0);
                                ui.label(RichText::new(i18n.t("pin.title")).color(theme.muted));
                                // Drawn: the fonts have no "●".
                                let (row, _) =
                                    ui.allocate_exact_size(vec2(230.0, 26.0), Sense::hover());
                                for i in 0..c.typed.len() {
                                    ui.painter().circle_filled(
                                        row.left_center() + vec2(8.0 + i as f32 * 22.0, 0.0),
                                        7.0,
                                        theme.text,
                                    );
                                }
                                if let Some(w) = wait {
                                    let seconds = (w.ceil() as u64).to_string();
                                    ui.label(
                                        RichText::new(
                                            i18n.tf("pin.locked", &[("seconds", &seconds)]),
                                        )
                                        .color(theme.alert),
                                    );
                                } else if c.wrong {
                                    ui.label(RichText::new(i18n.t("pin.wrong")).color(theme.alert));
                                }
                            }
                            ui.add_space(8.0);
                            let ready = !c.need_pin || (c.typed.len() >= 4 && wait.is_none());
                            let yes =
                                egui::Button::new(RichText::new(i18n.t("confirm.yes")).size(17.0))
                                    .fill(theme.alert)
                                    .min_size(vec2(230.0, 48.0));
                            if ui.add_enabled(ready, yes).clicked() {
                                out = ConfirmAction::Accept;
                            }
                            let no =
                                egui::Button::new(RichText::new(i18n.t("confirm.no")).size(17.0))
                                    .min_size(vec2(230.0, 48.0));
                            if ui.add(no).clicked() {
                                out = ConfirmAction::Cancel;
                            }
                        });
                        if c.need_pin {
                            ui.add_space(12.0);
                            keypad(ui, c, i18n);
                        }
                    });
                });
        });
    out
}

/// The slider rail's width in `ui`: the room left by its value box at its
/// widest (the range's ends with the unit), never under 60 points.
fn slider_width(ui: &Ui, ends: &[f64], suffix: &str) -> f32 {
    let style = ui.style();
    let font = style.drag_value_text_style.resolve(style);
    let text = ends
        .iter()
        .map(|v| {
            ui.painter()
                .layout_no_wrap(format!("{v}{suffix}"), font.clone(), Color32::WHITE)
                .size()
                .x
        })
        .fold(0.0, f32::max);
    let spacing = &style.spacing;
    let value_box = (text + 2.0 * spacing.button_padding.x).max(spacing.interact_size.x);
    (ui.available_width() - value_box - spacing.item_spacing.x).clamp(60.0, spacing.slider_width)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contract::Snapshot;

    fn devices() -> Vec<Device> {
        let path = format!(
            "{}/contract/fixtures/snapshot.v1.json",
            env!("CARGO_MANIFEST_DIR")
        );
        let s: Snapshot = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        s.devices
    }

    #[test]
    fn locks_read_as_locked_and_unlocked() {
        let i18n = I18n::new("es");
        let lock = devices().into_iter().find(|d| d.kind == "lock").unwrap();
        assert_eq!(flavor(&lock), Flavor::Lock);
        assert_eq!(
            status_text(&i18n, &lock, Status::On).as_deref(),
            Some("Cerrada")
        );
        assert_eq!(action_text(&i18n, &lock, false), "Abrir");
        let light = devices().into_iter().find(|d| d.kind == "light").unwrap();
        assert_eq!(flavor(&light), Flavor::Switch);
        assert_eq!(action_text(&i18n, &light, true), "Encender");
        assert_eq!(status_text(&i18n, &light, Status::Neutral), None);
    }

    #[test]
    fn the_words_follow_what_the_button_sends() {
        // A plug with a child lock: the platform calls it a lock, its button
        // sends ON/OFF. "Cerrar" would switch on a water heater.
        let i18n = I18n::new("es");
        let mut plug = devices().into_iter().find(|d| d.kind == "lock").unwrap();
        let primary = plug.primary.as_mut().unwrap();
        primary.on = Value::from("ON");
        primary.off = Value::from("OFF");
        assert_eq!(flavor(&plug), Flavor::Switch);
        assert_eq!(action_text(&i18n, &plug, true), "Encender");
        // Without a button, the kind still names it.
        plug.primary = None;
        assert_eq!(flavor(&plug), Flavor::Lock);
    }
}
