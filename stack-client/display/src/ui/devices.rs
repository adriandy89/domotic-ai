//! The devices tab: every device as a card, by room, with a row of filters.
//! A card shows the device's picture or icon, its name and state, its
//! switch (or its action, or a sensor's value) and «Details», which opens
//! the side panel. The card's body opens it too; only the switch acts.

use super::panel::{self, Flavor};
use super::plan::{Photos, draw_marker};
use super::theme::Theme;
use crate::command::Intent;
use crate::contract::{Device, Room};
use crate::i18n::I18n;
use crate::model::{HomeState, Status, same_value};
use egui::{Color32, FontId, Pos2, Rect, RichText, Sense, Stroke, Ui, pos2, vec2};
use std::collections::HashMap;

/// Narrowest a card gets: three fit beside each other on a 1024 px screen,
/// two with the side panel open.
pub const CARD_MIN: f32 = 200.0;
pub const CARD_H: f32 = 156.0;
const GAP: f32 = 10.0;
const MARGIN: f32 = 12.0;

/// The kinds of device a filter chip groups.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Category {
    Light,
    Plug,
    Cover,
    Climate,
    Media,
    Security,
    Sensor,
}

pub const CATEGORIES: [Category; 7] = [
    Category::Light,
    Category::Plug,
    Category::Cover,
    Category::Climate,
    Category::Media,
    Category::Security,
    Category::Sensor,
];

impl Category {
    fn key(self) -> &'static str {
        match self {
            Category::Light => "devices.kind.light",
            Category::Plug => "devices.kind.plug",
            Category::Cover => "devices.kind.cover",
            Category::Climate => "devices.kind.climate",
            Category::Media => "devices.kind.media",
            Category::Security => "devices.kind.security",
            Category::Sensor => "devices.kind.sensor",
        }
    }
}

/// The category of a device kind; anything unknown reads as a sensor.
pub fn category(kind: &str) -> Category {
    match kind {
        "light" => Category::Light,
        "plug" | "switch" | "outlet" => Category::Plug,
        "cover" | "blind" | "curtain" => Category::Cover,
        "climate" | "thermostat" | "heater" => Category::Climate,
        "media" | "media_player" | "tv" | "speaker" => Category::Media,
        "lock" | "alarm" | "smoke" | "leak" | "contact" | "motion" => Category::Security,
        _ => Category::Sensor,
    }
}

/// One filter at a time; `All` is none.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Filter {
    #[default]
    All,
    On,
    Alert,
    Offline,
    Kind(Category),
}

impl Filter {
    fn key(self) -> &'static str {
        match self {
            Filter::All => "devices.filter.all",
            Filter::On => "devices.filter.on",
            Filter::Alert => "devices.filter.alert",
            Filter::Offline => "devices.filter.offline",
            Filter::Kind(c) => c.key(),
        }
    }

    pub fn matches(self, state: &HomeState, d: &Device) -> bool {
        match self {
            Filter::All => true,
            // Lights, plugs…: a locked door or an open blind is not "on".
            Filter::On => {
                state.status(d) == Status::On
                    && d.primary.is_some()
                    && panel::flavor(d) == Flavor::Switch
            }
            Filter::Alert => state.status(d) == Status::Alert,
            Filter::Offline => state.status(d) == Status::Offline,
            Filter::Kind(c) => category(&d.kind) == c,
        }
    }
}

/// The chips worth showing, with how many devices each one keeps: «All»
/// always, the others only when they keep any.
pub fn chips(state: &HomeState) -> Vec<(Filter, usize)> {
    let count = |f: Filter| {
        state
            .devices()
            .iter()
            .filter(|d| f.matches(state, d))
            .count()
    };
    let mut out = vec![(Filter::All, state.devices().len())];
    for f in [Filter::On, Filter::Alert, Filter::Offline]
        .into_iter()
        .chain(CATEGORIES.into_iter().map(Filter::Kind))
    {
        let n = count(f);
        if n > 0 {
            out.push((f, n));
        }
    }
    out
}

/// A room's devices (`room` none: those in no room).
pub struct Section<'a> {
    pub room: Option<&'a Room>,
    pub devices: Vec<&'a Device>,
}

/// The devices `filter` keeps, by room: rooms in their order, devices by
/// name, the ones in no room last, empty rooms left out. When no device
/// has a room (an older platform, a home without a layout) one section
/// without a heading.
pub fn sections<'a>(state: &'a HomeState, filter: Filter) -> Vec<Section<'a>> {
    let mut devices: Vec<&Device> = state
        .devices()
        .iter()
        // A device just switched stays until it answers: its card does not
        // slide away under the finger and let the next one take its place.
        .filter(|d| filter.matches(state, d) || state.is_pending(&d.id))
        .collect();
    devices.sort_by_cached_key(|d| (sort_key(&d.name), d.id.clone()));
    if devices.is_empty() {
        return Vec::new();
    }
    if state.devices().iter().all(|d| d.room.is_none()) {
        return vec![Section {
            room: None,
            devices,
        }];
    }
    let mut out: Vec<Section> = Vec::new();
    for d in devices {
        match out
            .iter_mut()
            .find(|s| s.room.map(|r| &r.id) == d.room.as_ref().map(|r| &r.id))
        {
            Some(s) => s.devices.push(d),
            None => out.push(Section {
                room: d.room.as_ref(),
                devices: vec![d],
            }),
        }
    }
    out.sort_by_key(|s| s.room.map_or((1, 0), |r| (0, r.order)));
    out
}

/// A name as it sorts: without case or accents, so «Árbol» comes before
/// «Zona».
fn sort_key(name: &str) -> String {
    name.to_lowercase()
        .chars()
        .map(|c| match c {
            'á' | 'à' | 'ä' | 'â' | 'ã' => 'a',
            'é' | 'è' | 'ë' | 'ê' => 'e',
            'í' | 'ì' | 'ï' | 'î' => 'i',
            'ó' | 'ò' | 'ö' | 'ô' | 'õ' => 'o',
            'ú' | 'ù' | 'ü' | 'û' => 'u',
            'ç' => 'c',
            'ñ' => 'n',
            c => c,
        })
        .collect()
}

/// How many cards fit across `width`.
pub fn columns(width: f32) -> usize {
    (((width - 2.0 * MARGIN + GAP) / (CARD_MIN + GAP)).floor() as usize).clamp(1, 4)
}

/// What the tab remembers.
#[derive(Default)]
pub struct DevicesView {
    pub filter: Filter,
    /// A card to bring into sight on the next frame (its panel just opened
    /// and the grid narrowed).
    pub(crate) scroll_to: Option<String>,
    /// Where each card was drawn last frame.
    pub(crate) cards: Vec<(String, Rect)>,
}

/// The middle row of a card: its state and its control (as tall as the
/// theme's smallest button).
pub(crate) fn control_row(card: Rect) -> Rect {
    let inner = card.shrink(10.0);
    Rect::from_min_size(
        pos2(inner.left(), inner.top() + 50.0),
        vec2(inner.width(), 40.0),
    )
}

/// Where a card's switch is.
pub(crate) fn switch_rect(card: Rect) -> Rect {
    Rect::from_center_size(
        control_row(card).right_center() - vec2(28.0, 0.0),
        vec2(56.0, 32.0),
    )
}

/// Where a card's «Details» is.
pub(crate) fn details_rect(card: Rect) -> Rect {
    let inner = card.shrink(10.0);
    Rect::from_min_max(pos2(inner.left(), inner.bottom() - 40.0), inner.max)
}

#[derive(Debug, PartialEq)]
pub enum DevicesAction {
    None,
    /// The side panel, for this device.
    Details(String),
    Intent(String, Intent),
}

#[allow(clippy::too_many_arguments)]
pub fn show(
    ui: &mut Ui,
    view: &mut DevicesView,
    state: &HomeState,
    theme: &Theme,
    photos: &Photos,
    i18n: &I18n,
    selected: Option<&str>,
    can_control: bool,
    errors: &HashMap<String, (String, f64)>,
    t: f64,
) -> DevicesAction {
    let mut action = DevicesAction::None;
    let full = ui.available_rect_before_wrap();
    view.cards.clear();

    // The filters, dragged sideways when they do not fit.
    let chips_rect = Rect::from_min_size(full.min, vec2(full.width(), 52.0));
    let mut row = ui.new_child(
        egui::UiBuilder::new()
            .max_rect(chips_rect.shrink2(vec2(MARGIN, 8.0)))
            .layout(egui::Layout::left_to_right(egui::Align::Center)),
    );
    egui::ScrollArea::horizontal()
        .scroll_source(egui::scroll_area::ScrollSource::ALL)
        .id_salt("device-chips")
        .show(&mut row, |ui| {
            ui.horizontal(|ui| {
                for (f, n) in chips(state) {
                    let on = view.filter == f;
                    let text = format!("{}  {n}", i18n.t(f.key()));
                    let chip = egui::Button::new(RichText::new(text).size(15.0).color(if on {
                        Color32::WHITE
                    } else {
                        theme.text
                    }))
                    .fill(if on { theme.accent } else { theme.surface })
                    .corner_radius(18.0)
                    .min_size(vec2(0.0, 36.0));
                    if ui.add(chip).clicked() {
                        view.filter = f;
                    }
                }
            });
        });

    let body = Rect::from_min_max(pos2(full.min.x, chips_rect.max.y), full.max);
    let sections = sections(state, view.filter);
    if sections.is_empty() {
        let mut child = ui.new_child(
            egui::UiBuilder::new()
                .max_rect(body)
                .layout(egui::Layout::top_down(egui::Align::Center)),
        );
        child.add_space(body.height() * 0.3);
        child.label(
            RichText::new(i18n.t("devices.empty"))
                .color(theme.muted)
                .size(16.0),
        );
        child.add_space(10.0);
        if child
            .add(
                egui::Button::new(RichText::new(i18n.t("devices.show_all")).size(16.0))
                    .min_size(vec2(160.0, 44.0)),
            )
            .clicked()
        {
            view.filter = Filter::All;
        }
        return action;
    }

    let cols = columns(body.width());
    let card_w = (body.width() - 2.0 * MARGIN - GAP * (cols as f32 - 1.0)) / cols as f32;
    let mut child = ui.new_child(egui::UiBuilder::new().max_rect(body));
    egui::ScrollArea::vertical()
        .scroll_source(egui::scroll_area::ScrollSource::ALL)
        .id_salt("device-cards")
        .auto_shrink([false, false])
        .show(&mut child, |ui| {
            ui.spacing_mut().item_spacing = vec2(GAP, GAP);
            ui.add_space(2.0);
            for s in &sections {
                if sections.len() > 1 || s.room.is_some() {
                    heading(
                        ui,
                        s.room.map_or(i18n.t("devices.no_room"), |r| &r.name),
                        theme,
                    );
                }
                for chunk in s.devices.chunks(cols) {
                    ui.horizontal(|ui| {
                        ui.add_space(MARGIN);
                        for d in chunk {
                            let (rect, _) =
                                ui.allocate_exact_size(vec2(card_w, CARD_H), Sense::hover());
                            if ui.clip_rect().intersects(rect) {
                                view.cards.push((d.id.clone(), rect));
                            }
                            if view.scroll_to.as_deref() == Some(d.id.as_str()) {
                                ui.scroll_to_rect(rect, None);
                                view.scroll_to = None;
                            }
                            let error = errors.get(&d.id).map(|(m, _)| m.as_str());
                            let opts = CardOpts {
                                selected: selected == Some(d.id.as_str()),
                                can_control,
                                error,
                                t,
                            };
                            match card(ui, rect, d, state, theme, photos, i18n, opts) {
                                DevicesAction::None => {}
                                a => action = a,
                            }
                        }
                    });
                }
            }
            ui.add_space(MARGIN);
        });
    if let DevicesAction::Details(id) = &action {
        view.scroll_to = Some(id.clone());
    }
    action
}

fn heading(ui: &mut Ui, text: &str, theme: &Theme) {
    ui.add_space(4.0);
    let (rect, _) = ui.allocate_exact_size(vec2(ui.available_width(), 22.0), Sense::hover());
    let galley =
        ui.painter()
            .layout_no_wrap(text.to_uppercase(), FontId::proportional(13.0), theme.muted);
    let x = rect.left() + MARGIN;
    let line_from = x + galley.size().x + 10.0;
    ui.painter().galley(
        pos2(x, rect.center().y - galley.size().y / 2.0),
        galley,
        theme.muted,
    );
    if line_from < rect.right() - MARGIN {
        ui.painter().hline(
            line_from..=rect.right() - MARGIN,
            rect.center().y,
            Stroke::new(1.0, theme.muted.gamma_multiply(0.3)),
        );
    }
}

struct CardOpts<'a> {
    selected: bool,
    can_control: bool,
    error: Option<&'a str>,
    t: f64,
}

#[allow(clippy::too_many_arguments)]
fn card(
    ui: &mut Ui,
    rect: Rect,
    d: &Device,
    state: &HomeState,
    theme: &Theme,
    photos: &Photos,
    i18n: &I18n,
    o: CardOpts,
) -> DevicesAction {
    let mut action = DevicesAction::None;
    let status = state.status(d);
    // The body first: the switch and «Details», added after, are on top.
    let body = ui.interact(rect, ui.scope_id().with(("card", &d.id)), Sense::click());
    if body.clicked() {
        action = DevicesAction::Details(d.id.clone());
    }
    let stroke = if o.selected {
        Stroke::new(2.0, theme.accent)
    } else if status == Status::Alert {
        Stroke::new(1.5, theme.alert)
    } else {
        Stroke::NONE
    };
    let fill = if body.is_pointer_button_down_on() {
        theme.raised
    } else {
        theme.surface
    };
    ui.painter()
        .rect(rect, 14.0, fill, stroke, egui::StrokeKind::Inside);

    let inner = rect.shrink(10.0);
    let at = inner.min + vec2(22.0, 22.0);
    draw_marker(ui, at, state, &d.id, theme, photos, o.selected, o.t, false);
    let name = fit(ui, &d.name, 15.0, theme.text, inner.width() - 54.0, 2);
    ui.painter().galley(
        pos2(inner.left() + 52.0, at.y - name.size().y / 2.0),
        name,
        theme.text,
    );

    // The middle row: state (or what went wrong) and the control.
    let row = control_row(rect);
    let word = panel::state_word(i18n, state, d);
    let enabled = o.can_control && d.online;
    let (mut line, color) = if let Some(e) = o.error {
        (e.to_string(), theme.alert)
    } else if state.is_pending(&d.id) {
        (i18n.t("panel.sending").to_string(), theme.muted)
    } else {
        let (mut line, color) = match &word {
            Some((w, tone)) => (w.clone(), panel::word_color(theme, *tone)),
            None => (String::new(), theme.muted),
        };
        if d.primary.is_some()
            && let Some(chip) = state.chip(d)
        {
            line = if line.is_empty() {
                chip
            } else {
                format!("{line} · {chip}")
            };
        }
        (line, color)
    };
    let mut control_w = 0.0;
    match (&d.primary, panel::flavor(d)) {
        (Some(p), Flavor::Switch) => {
            let is_on = state
                .value(d, &p.property)
                .is_some_and(|v| same_value(v, &p.on));
            let r = switch_rect(rect);
            control_w = 64.0;
            if switch(
                ui,
                r,
                ui.scope_id().with(("switch", &d.id)),
                is_on,
                enabled,
                theme,
            ) {
                action = DevicesAction::Intent(d.id.clone(), Intent::Primary { on: !is_on });
            }
        }
        (Some(p), _) => {
            let is_on = state
                .value(d, &p.property)
                .is_some_and(|v| same_value(v, &p.on));
            let text = panel::action_text(i18n, d, !is_on);
            let galley_w = ui
                .painter()
                .layout_no_wrap(text.clone(), FontId::proportional(15.0), theme.text)
                .size()
                .x;
            let w = (galley_w + 28.0).clamp(80.0, row.width() * 0.55);
            let r = Rect::from_min_max(pos2(row.right() - w, row.top()), row.max);
            control_w = w + 8.0;
            let button = egui::Button::new(RichText::new(text).size(15.0)).fill(theme.raised);
            let mut slot = ui.new_child(egui::UiBuilder::new().max_rect(r));
            if !enabled {
                slot.disable();
            }
            if slot.add_sized(r.size(), button).clicked() {
                action = DevicesAction::Intent(d.id.clone(), Intent::Primary { on: !is_on });
            }
        }
        (None, _) => {}
    }
    let (size, line_color) = if d.primary.is_none() && o.error.is_none() && !state.is_pending(&d.id)
    {
        // A sensor: what it says, large ("Abierto", "Detectado"), else its
        // main value; a value with its state when that matters (an old value
        // from a sensor offline, a sensor in alert).
        let big = match (&word, state.chip(d)) {
            (_, Some(chip)) if matches!(status, Status::Offline | Status::Alert) => {
                line = if line.is_empty() {
                    chip
                } else {
                    format!("{line} · {chip}")
                };
                None
            }
            (Some((w, tone)), _) if status != Status::Offline => {
                Some((w.clone(), panel::word_color(theme, *tone)))
            }
            (_, Some(chip)) => Some((chip, theme.text)),
            _ => None,
        };
        match big {
            Some((text, c)) => {
                let galley = ui
                    .painter()
                    .layout_no_wrap(text, FontId::proportional(22.0), c);
                ui.painter().galley(
                    pos2(row.left() + 2.0, row.center().y - galley.size().y / 2.0),
                    galley,
                    c,
                );
                (0.0, color)
            }
            None => (14.0, color),
        }
    } else {
        (14.0, color)
    };
    if size > 0.0 && !line.is_empty() {
        let galley = fit(ui, &line, size, line_color, row.width() - control_w, 2);
        ui.painter().galley(
            pos2(row.left() + 2.0, row.center().y - galley.size().y / 2.0),
            galley,
            line_color,
        );
    }

    // «Details», along the bottom.
    let r = details_rect(rect);
    let details = egui::Button::new(RichText::new(i18n.t("panel.details")).size(15.0))
        .fill(fill)
        .stroke(Stroke::new(1.0, theme.muted.gamma_multiply(0.6)));
    let mut slot = ui.new_child(egui::UiBuilder::new().max_rect(r));
    if slot.add_sized(r.size(), details).clicked() {
        action = DevicesAction::Details(d.id.clone());
    }
    action
}

/// `text` in at most `rows` lines of `width`, the last cut with "…".
fn fit(
    ui: &Ui,
    text: &str,
    size: f32,
    color: Color32,
    width: f32,
    rows: usize,
) -> std::sync::Arc<egui::Galley> {
    let mut job =
        egui::text::LayoutJob::simple(text.to_string(), FontId::proportional(size), color, width);
    job.wrap.max_rows = rows;
    job.wrap.overflow_character = Some('…');
    ui.painter().layout_job(job)
}

/// An on/off switch, as on the web; true when tapped (and enabled).
fn switch(ui: &mut Ui, rect: Rect, id: egui::Id, on: bool, enabled: bool, theme: &Theme) -> bool {
    let sense = if enabled {
        Sense::click()
    } else {
        Sense::hover()
    };
    let resp = ui.interact(rect, id, sense);
    let how_on = ui.ctx().animate_bool_responsive(id, on);
    let track = if on { theme.accent } else { theme.raised };
    let alpha = if enabled { 1.0 } else { 0.4 };
    let r = rect.height() / 2.0;
    ui.painter()
        .rect_filled(rect, r, track.gamma_multiply(alpha));
    let x = egui::lerp((rect.left() + r)..=(rect.right() - r), how_on);
    let knob: Pos2 = pos2(x, rect.center().y);
    ui.painter()
        .circle_filled(knob, r - 3.0, Color32::WHITE.gamma_multiply(alpha));
    enabled && resp.clicked()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contract::Snapshot;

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

    fn names(s: &Section) -> Vec<String> {
        s.devices.iter().map(|d| d.name.clone()).collect()
    }

    #[test]
    fn kinds_fall_into_their_chip_and_unknown_ones_are_sensors() {
        assert_eq!(category("light"), Category::Light);
        assert_eq!(category("switch"), Category::Plug);
        assert_eq!(category("plug"), Category::Plug);
        assert_eq!(category("cover"), Category::Cover);
        assert_eq!(category("lock"), Category::Security);
        assert_eq!(category("smoke"), Category::Security);
        assert_eq!(category("media"), Category::Media);
        assert_eq!(category("sensor"), Category::Sensor);
        assert_eq!(category("something-new"), Category::Sensor);
    }

    #[test]
    fn only_chips_that_keep_a_device_are_shown_with_their_counts() {
        let state = home(|_| {});
        let chips = chips(&state);
        assert_eq!(chips[0], (Filter::All, 4));
        assert!(chips.contains(&(Filter::Kind(Category::Light), 1)));
        // The door lock and the window's contact.
        assert!(chips.contains(&(Filter::Kind(Category::Security), 2)));
        assert!(chips.contains(&(Filter::Kind(Category::Sensor), 1)));
        assert!(
            !chips
                .iter()
                .any(|(f, _)| *f == Filter::Kind(Category::Cover))
        );
        assert!(!chips.iter().any(|(f, _)| *f == Filter::Offline));
    }

    #[test]
    fn rooms_come_in_their_order_with_the_roomless_last() {
        // By name the order would be the other way round: the sort is the
        // rooms' own order, and the roomless last.
        let room = |id: &str, order| Room {
            id: id.into(),
            name: id.into(),
            order,
        };
        let state = home(|s| {
            s.devices[0].room = Some(room("Zeta", 0));
            s.devices[1].room = Some(room("Alfa", 1));
            s.devices[2].name = "Aaa sensor".into();
            s.devices[2].room = None;
        });
        let sections = sections(&state, Filter::All);
        let rooms: Vec<Option<&str>> = sections
            .iter()
            .map(|s| s.room.map(|r| r.name.as_str()))
            .collect();
        assert_eq!(rooms, [Some("Zeta"), Some("Alfa"), None]);
        assert_eq!(names(&sections[0]), ["Luz salón"]);
        assert_eq!(names(&sections[2]), ["Aaa sensor", "Ventana cocina"]);
    }

    #[test]
    fn names_sort_without_case_or_accents() {
        let mut names = ["Zona", "árbol", "Ñu", "Nube", "obra"].map(sort_key);
        names.sort();
        assert_eq!(names, ["arbol", "nu", "nube", "obra", "zona"]);
    }

    #[test]
    fn on_means_switched_on_not_a_locked_door() {
        let state = home(|_| {});
        // The light is on and the door locked: only the light.
        let on = sections(&state, Filter::On);
        assert_eq!(on.iter().map(|s| s.devices.len()).sum::<usize>(), 1);
        assert_eq!(names(&on[0]), ["Luz salón"]);
    }

    #[test]
    fn a_device_just_switched_stays_under_its_filter_until_it_answers() {
        let mut state = home(|_| {});
        let light = state.devices()[0].id.clone();
        let mut off = serde_json::Map::new();
        off.insert("state".into(), "OFF".into());
        state.set_pending(&light, "r1", &off, std::time::Instant::now());
        assert_ne!(state.status(&state.devices()[0]), Status::On);
        let on = sections(&state, Filter::On);
        assert_eq!(names(&on[0]), ["Luz salón"]);
    }

    #[test]
    fn without_any_room_there_is_one_grid_by_name() {
        let state = home(|s| s.devices.iter_mut().for_each(|d| d.room = None));
        let sections = sections(&state, Filter::All);
        assert_eq!(sections.len(), 1);
        assert!(sections[0].room.is_none());
        assert_eq!(
            names(&sections[0]),
            [
                "Luz salón",
                "Puerta entrada",
                "Temperatura cocina",
                "Ventana cocina"
            ]
        );
    }

    #[test]
    fn a_filter_keeps_only_its_devices_and_drops_empty_rooms() {
        let state = home(|_| {});
        let lights = sections(&state, Filter::Kind(Category::Light));
        assert_eq!(lights.len(), 1);
        assert_eq!(names(&lights[0]), ["Luz salón"]);
        assert!(sections(&state, Filter::Offline).is_empty());
    }

    #[test]
    fn three_cards_fit_across_the_screen_and_two_beside_the_panel() {
        let screen = 1024.0 / crate::app::scale_for(1024);
        assert_eq!(columns(screen), 3);
        assert_eq!(columns(screen - panel::WIDTH), 2);
        assert_eq!(columns(100.0), 1);
    }
}
