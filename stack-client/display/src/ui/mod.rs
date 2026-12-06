//! The display's screens: the top bar (tabs, home, connection, ⏻), the
//! plan and 3D tabs, the quick panel, and the linking/unlinked screens.
//! Drawing only: what to send comes back as `Effect`s.

pub mod devices;
pub mod icons;
pub mod panel;
pub mod plan;
pub mod theme;

use crate::command::{self, Gate, Intent, PinGuard};
use crate::i18n::I18n;
use crate::model::HomeState;
use crate::scene3d::SceneView;
use devices::DevicesAction;
use egui::{Align2, FontId, RichText, Sense, vec2};
use panel::{Confirm, ConfirmAction, PanelAction, PeekAction};
use plan::{Drawn, PlanAction, PlanImage, PlanView};
use std::collections::HashMap;
use theme::Theme;

const ERROR_FOR_S: f64 = 8.0;
/// A confirmation left open goes away, with whatever PIN was typed.
const CONFIRM_FOR_S: f64 = 60.0;
/// How tall the popover is before it has been drawn once.
const PEEK_HEIGHT: f32 = 260.0;
/// From the marker's centre to the popover above it or beside it.
const PEEK_GAP: f32 = 30.0;
/// From the marker's centre to the popover below it: past its name.
const PEEK_GAP_BELOW: f32 = 54.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tab {
    Plan,
    Scene,
    Devices,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Conn {
    Connecting,
    /// Through the platform.
    Online,
    /// Through the home's hub, on the LAN.
    Local,
    Offline,
}

impl Conn {
    /// Commands can go somewhere.
    pub fn can_send(self) -> bool {
        matches!(self, Conn::Online | Conn::Local)
    }
}

#[derive(Debug, PartialEq)]
pub enum Effect {
    Send { device_id: String, intent: Intent },
    ScreenOff,
}

/// What the UI remembers between frames.
pub struct View {
    pub tab: Tab,
    pub plan: PlanView,
    pub scene: SceneView,
    /// The device whose side panel is open.
    pub selected: Option<String>,
    /// The device whose small popover is open, by its marker.
    pub peek: Option<String>,
    peek_tab: Tab,
    pub devices: devices::DevicesView,
    /// The devices' names on the maps: a preference, kept across restarts.
    pub names: plan::Names,
    /// A tab was picked by hand: no more choosing it for the user.
    tab_picked: bool,
    /// Where each marker was drawn last frame.
    pub(crate) drawn: Drawn,
    drafts: HashMap<String, f64>,
    confirm: Option<Confirm>,
    pin_guard: PinGuard,
    errors: HashMap<String, (String, f64)>,
}

impl Default for View {
    fn default() -> Self {
        let mut plan = PlanView::default();
        plan.fit();
        Self {
            tab: Tab::Plan,
            plan,
            scene: SceneView::default(),
            selected: None,
            peek: None,
            peek_tab: Tab::Plan,
            devices: devices::DevicesView::default(),
            names: plan::Names::default(),
            tab_picked: false,
            drawn: Drawn::new(),
            drafts: HashMap::new(),
            confirm: None,
            pin_guard: PinGuard::default(),
            errors: HashMap::new(),
        }
    }
}

impl View {
    /// With the PIN tries remembered from before a restart.
    pub fn new(pin_failures: u32, now: f64) -> Self {
        Self {
            pin_guard: PinGuard::restore(pin_failures, now),
            ..Self::default()
        }
    }

    /// Wrong PIN tries since the last right one (kept across restarts).
    pub fn pin_failures(&self) -> u32 {
        self.pin_guard.failures()
    }

    /// The screen went off: nothing half-done stays for the next person.
    pub fn screen_off(&mut self) {
        self.confirm = None;
        self.peek = None;
        self.selected = None;
        self.devices.filter = devices::Filter::All;
        self.drafts.clear();
        self.scene.lens_menu = false;
    }

    /// The display was unlinked: forget the home, not the wrong PINs.
    pub fn forget_home(&mut self) {
        *self = Self {
            pin_guard: std::mem::take(&mut self.pin_guard),
            names: std::mem::take(&mut self.names),
            scene: crate::scene3d::SceneView {
                lens: self.scene.lens,
                ..Default::default()
            },
            ..Self::default()
        };
    }

    /// A command refused or lost: shown in the device's panel for a while.
    pub fn command_failed(&mut self, device_id: &str, message: String, now: f64) {
        self.errors.insert(device_id.to_string(), (message, now));
    }

    #[cfg(test)]
    pub fn error(&self, device_id: &str) -> Option<&str> {
        self.errors.get(device_id).map(|(m, _)| m.as_str())
    }

    /// Whether the 3D view should be drawn behind the UI this frame.
    pub fn wants_scene(&self, state: Option<&HomeState>) -> bool {
        self.tab == Tab::Scene && state.is_some_and(|s| s.snapshot.scene.is_some())
    }
}

/// Everything a frame draws from.
pub struct Frame<'a> {
    pub state: Option<&'a HomeState>,
    pub conn: Conn,
    pub unlinked: bool,
    pub problem: Option<&'a str>,
    pub image: Option<&'a PlanImage>,
    pub photos: &'a plan::Photos,
    pub theme: &'a Theme,
    pub i18n: &'a I18n,
    pub pin: Option<&'a str>,
    /// The 3D renderer started (else the 3D tab is hidden).
    pub scene_ok: bool,
    pub time: f64,
}

fn top_bar(root: &mut egui::Ui, view: &mut View, f: &Frame, effects: &mut Vec<Effect>) {
    let (theme, i18n) = (f.theme, f.i18n);
    egui::Panel::top("top")
        .frame(
            egui::Frame::new()
                .fill(theme.surface)
                .inner_margin(egui::Margin::symmetric(10, 6)),
        )
        .show(root, |ui| {
            ui.horizontal(|ui| {
                if f.state.is_some() && !f.unlinked {
                    let mut picked = ui
                        .selectable_value(
                            &mut view.tab,
                            Tab::Plan,
                            RichText::new(i18n.t("tab.plan")).size(17.0),
                        )
                        .clicked();
                    if f.scene_ok && f.state.is_some_and(|s| s.snapshot.scene.is_some()) {
                        picked |= ui
                            .selectable_value(
                                &mut view.tab,
                                Tab::Scene,
                                RichText::new(i18n.t("tab.scene")).size(17.0),
                            )
                            .clicked();
                    }
                    picked |= ui
                        .selectable_value(
                            &mut view.tab,
                            Tab::Devices,
                            RichText::new(i18n.t("tab.devices")).size(17.0),
                        )
                        .clicked();
                    view.tab_picked |= picked;
                }
                if let Some(s) = f.state {
                    ui.add_space(12.0);
                    ui.label(RichText::new(&s.snapshot.home.name).size(17.0).strong());
                }
                ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                    let (rect, resp) = ui.allocate_exact_size(vec2(52.0, 40.0), Sense::click());
                    let fill = if resp.is_pointer_button_down_on() {
                        theme.accent
                    } else {
                        theme.background
                    };
                    ui.painter().rect_filled(rect, 10.0, fill);
                    icons::power(
                        ui.painter(),
                        rect.center() + vec2(0.0, 2.0),
                        10.0,
                        theme.text,
                    );
                    if resp.clicked() {
                        effects.push(Effect::ScreenOff);
                    }
                    let (key, color) = match f.conn {
                        Conn::Online => ("conn.cloud", theme.accent),
                        Conn::Local => ("conn.local", theme.accent),
                        Conn::Connecting => ("conn.connecting", theme.muted),
                        Conn::Offline => ("conn.offline", theme.alert),
                    };
                    let text = i18n.t(key);
                    let galley = ui.painter().layout_no_wrap(
                        text.to_string(),
                        FontId::proportional(13.0),
                        theme.text,
                    );
                    let (pill, _) =
                        ui.allocate_exact_size(galley.size() + vec2(28.0, 12.0), Sense::hover());
                    ui.painter().rect_filled(pill, 12.0, theme.background);
                    ui.painter()
                        .circle_filled(pill.left_center() + vec2(11.0, 0.0), 4.0, color);
                    ui.painter()
                        .galley(pill.min + vec2(20.0, 6.0), galley, theme.text);
                    if f.state.is_some_and(|s| !s.snapshot.home.connected) {
                        ui.label(
                            RichText::new(i18n.t("home.disconnected"))
                                .color(theme.alert)
                                .size(13.0),
                        );
                    }
                });
            });
        });
}

fn message(root: &mut egui::Ui, title: &str, body: &str, f: &Frame) {
    egui::CentralPanel::default_margins().show(root, |ui| {
        let r = ui.available_rect_before_wrap();
        ui.painter().text(
            r.center() - vec2(0.0, 20.0),
            Align2::CENTER_CENTER,
            title,
            FontId::proportional(24.0),
            f.theme.text,
        );
        let galley = ui.painter().layout(
            body.to_string(),
            FontId::proportional(15.0),
            f.theme.muted,
            (r.width() - 80.0).min(560.0),
        );
        let at = r.center() + vec2(-galley.size().x / 2.0, 14.0);
        ui.painter().galley(at, galley, f.theme.muted);
    });
}

/// The popover of the device in `view.peek`, by its marker: above it when it
/// fits under the top bar, else below, always inside `area`. Closed when its
/// marker is not on screen any more.
fn peek(
    root: &egui::Ui,
    view: &mut View,
    state: &HomeState,
    area: egui::Rect,
    f: &Frame,
    effects: &mut Vec<Effect>,
) {
    let Some(id) = view.peek.clone() else {
        return;
    };
    let (Some(d), Some(at)) = (
        state.device(&id),
        view.drawn.iter().find(|(d, _)| *d == id).map(|(_, at)| *at),
    ) else {
        view.peek = None;
        return;
    };
    let area_id = egui::Id::unique("display-peek");
    let size = root
        .ctx()
        .memory(|m| m.area_rect(area_id))
        .map_or(vec2(panel::PEEK_WIDTH + 28.0, PEEK_HEIGHT), |r| r.size());
    let (pivot, pos) = peek_place(at, size, area);
    let can_control = state.snapshot.display.allow_control && f.conn.can_send();
    let error = view.errors.get(&id).map(|(m, _)| m.clone());
    let mut act = PeekAction::None;
    egui::Area::new(area_id)
        .order(egui::Order::Foreground)
        .pivot(pivot)
        .fixed_pos(pos)
        .constrain_to(area)
        .show(root.ctx(), |ui| {
            egui::Frame::new()
                .fill(f.theme.surface)
                .stroke(egui::Stroke::new(1.0, f.theme.muted.gamma_multiply(0.4)))
                .corner_radius(14.0)
                .inner_margin(14.0)
                .shadow(egui::epaint::Shadow {
                    offset: [0, 4],
                    blur: 16,
                    spread: 0,
                    color: egui::Color32::from_black_alpha(90),
                })
                .show(ui, |ui| {
                    act = panel::peek(ui, d, state, f.theme, f.i18n, can_control, error.as_deref());
                });
        });
    match act {
        PeekAction::None => {}
        PeekAction::Intent(i) => intent(view, state, &id, i, f, effects),
        PeekAction::Details => {
            view.peek = None;
            view.selected = Some(id);
            view.drafts.clear();
        }
    }
}

/// Where a popover of `size` goes for a marker at `at`: above it if it fits
/// in `area`, else below its name, else beside it on the roomier side.
fn peek_place(at: egui::Pos2, size: egui::Vec2, area: egui::Rect) -> (Align2, egui::Pos2) {
    if at.y - PEEK_GAP - size.y >= area.top() {
        (Align2::CENTER_BOTTOM, at - vec2(0.0, PEEK_GAP))
    } else if at.y + PEEK_GAP_BELOW + size.y <= area.bottom() {
        (Align2::CENTER_TOP, at + vec2(0.0, PEEK_GAP_BELOW))
    } else if area.right() - at.x >= at.x - area.left() {
        (Align2::LEFT_CENTER, at + vec2(PEEK_GAP, 0.0))
    } else {
        (Align2::RIGHT_CENTER, at - vec2(PEEK_GAP, 0.0))
    }
}

/// Runs a panel intent through the gate: send, ask, or explain the refusal.
fn intent(
    view: &mut View,
    state: &HomeState,
    device_id: &str,
    intent: Intent,
    f: &Frame,
    effects: &mut Vec<Effect>,
) {
    let Some(d) = state.device(device_id) else {
        return;
    };
    match command::gate(d, &state.snapshot.display, f.pin.is_some()) {
        Gate::Send => effects.push(Effect::Send {
            device_id: device_id.to_string(),
            intent,
        }),
        Gate::Confirm { pin } => {
            let action = match &intent {
                Intent::Primary { on } => panel::action_text(f.i18n, d, *on),
                // Which value, not only which control: "Unlock · State l2".
                Intent::Set { property, value } => format!(
                    "{} · {}",
                    panel::value_text(f.i18n, value),
                    f.i18n.label("control", property)
                ),
            };
            view.confirm = Some(Confirm {
                device_id: device_id.to_string(),
                intent,
                action,
                name: d.name.clone(),
                need_pin: pin,
                typed: String::new(),
                wrong: false,
                opened: f.time,
            });
        }
        Gate::Refuse(code) => view.command_failed(device_id, f.i18n.error(code), f.time),
    }
}

pub fn draw(root: &mut egui::Ui, view: &mut View, f: &Frame) -> Vec<Effect> {
    let mut effects = Vec::new();
    top_bar(root, view, f, &mut effects);
    let i18n = f.i18n;
    if f.unlinked {
        message(
            root,
            i18n.t("screen.unlinked.title"),
            i18n.t("screen.unlinked.body"),
            f,
        );
        return effects;
    }
    let Some(state) = f.state else {
        let body = match f.problem {
            Some(p) => format!("{}\n{p}", i18n.t("screen.error.retry")),
            None => String::new(),
        };
        let title = if f.problem.is_some() {
            i18n.t("screen.error.title")
        } else {
            i18n.t("screen.linking")
        };
        message(root, title, &body, f);
        return effects;
    };
    if view.tab == Tab::Scene && (state.snapshot.scene.is_none() || !f.scene_ok) {
        view.tab = Tab::Plan;
    }
    // A home without a plan opens on its devices, until a tab is picked.
    let plan = &state.snapshot.plan;
    if !view.tab_picked && view.tab == Tab::Plan && plan.levels.is_empty() && plan.image.is_none() {
        view.tab = Tab::Devices;
    }
    view.errors.retain(|_, (_, at)| f.time - *at < ERROR_FOR_S);
    // Drawn on demand: ask for the frame that takes the oldest error away.
    if let Some(left) = view
        .errors
        .values()
        .map(|(_, at)| ERROR_FOR_S - (f.time - at))
        .reduce(f64::min)
    {
        root.ctx()
            .request_repaint_after(std::time::Duration::from_secs_f64(left.max(0.05)));
    }
    if view
        .selected
        .as_ref()
        .is_some_and(|id| state.device(id).is_none())
    {
        view.selected = None;
    }
    if view.peek_tab != view.tab
        || view
            .peek
            .as_ref()
            .is_some_and(|id| state.device(id).is_none())
    {
        view.peek = None;
    }
    view.peek_tab = view.tab;

    // The quick panel, on the right, when a device is selected.
    if let Some(id) = view.selected.clone()
        && let Some(d) = state.device(&id)
    {
        let can_control = state.snapshot.display.allow_control && f.conn.can_send();
        let error = view.errors.get(&id).map(|(m, _)| m.clone());
        let mut act = PanelAction::None;
        egui::Panel::right("panel")
            .exact_size(panel::WIDTH)
            .resizable(false)
            .frame(egui::Frame::new().fill(f.theme.surface).inner_margin(12.0))
            .show(root, |ui| {
                egui::ScrollArea::vertical()
                    .scroll_source(egui::scroll_area::ScrollSource::ALL)
                    .show(ui, |ui| {
                        act = panel::show(
                            ui,
                            d,
                            state,
                            f.theme,
                            i18n,
                            can_control,
                            &mut view.drafts,
                            error.as_deref(),
                        );
                    });
            });
        match act {
            PanelAction::Close => {
                view.selected = None;
                view.drafts.clear();
            }
            PanelAction::Intent(i) => intent(view, state, &id, i, f, &mut effects),
            PanelAction::None => {}
        }
    }

    let frame = egui::Frame::new().fill(if view.tab == Tab::Scene {
        egui::Color32::TRANSPARENT
    } else {
        f.theme.background
    });
    let highlight = view.peek.clone().or_else(|| view.selected.clone());
    let mut central = egui::Rect::NOTHING;
    egui::CentralPanel::no_frame()
        .frame(frame)
        .show(root, |ui| {
            central = ui.max_rect();
            let (action, drawn) = match view.tab {
                Tab::Plan => plan::show(
                    ui,
                    &mut view.plan,
                    state,
                    f.image,
                    f.theme,
                    f.photos,
                    i18n,
                    &mut view.names,
                    highlight.as_deref(),
                    f.time,
                ),
                Tab::Scene => crate::scene3d::overlay(
                    ui,
                    &mut view.scene,
                    state,
                    f.theme,
                    f.photos,
                    i18n,
                    &mut view.names,
                    highlight.as_deref(),
                    f.time,
                ),
                Tab::Devices => {
                    let can_control = state.snapshot.display.allow_control && f.conn.can_send();
                    let act = devices::show(
                        ui,
                        &mut view.devices,
                        state,
                        f.theme,
                        f.photos,
                        i18n,
                        view.selected.as_deref(),
                        can_control,
                        &view.errors,
                        f.time,
                    );
                    match act {
                        DevicesAction::Details(id) => {
                            if view.selected.as_ref() != Some(&id) {
                                view.drafts.clear();
                            }
                            view.selected = Some(id);
                        }
                        DevicesAction::Intent(id, i) => {
                            intent(view, state, &id, i, f, &mut effects)
                        }
                        DevicesAction::None => {}
                    }
                    (PlanAction::None, Drawn::new())
                }
            };
            view.drawn = drawn;
            match action {
                // A marker opens its popover (the same one closes it); the
                // side panel opens only from the popover's «Details».
                PlanAction::Select(id) => {
                    view.peek = if view.peek.as_ref() == Some(&id) {
                        None
                    } else {
                        Some(id)
                    };
                    if view.selected.take().is_some() {
                        view.drafts.clear();
                    }
                }
                PlanAction::Deselect => {
                    view.peek = None;
                    view.selected = None;
                    view.drafts.clear();
                }
                PlanAction::None => {}
            }
        });
    peek(root, view, state, central, f, &mut effects);

    if view
        .confirm
        .as_ref()
        .is_some_and(|c| f.time - c.opened > CONFIRM_FOR_S)
    {
        view.confirm = None;
    }
    if let Some(mut c) = view.confirm.take() {
        let wait = if c.need_pin {
            view.pin_guard.wait(f.time)
        } else {
            None
        };
        if wait.is_some() {
            // The countdown is drawn on demand: ask for the next second.
            root.ctx()
                .request_repaint_after(std::time::Duration::from_millis(500));
        }
        match panel::confirm(root.ctx(), &mut c, f.theme, i18n, wait) {
            ConfirmAction::None => view.confirm = Some(c),
            ConfirmAction::Cancel => {}
            // Waiting after wrong PINs: no try counts, right or wrong.
            ConfirmAction::Accept if wait.is_some() => view.confirm = Some(c),
            ConfirmAction::Accept => {
                let ok = match f.pin {
                    Some(pin) if c.need_pin => command::pin_matches(&c.typed, pin),
                    Some(_) => true,
                    // A PIN was asked for but none is set: never let it through.
                    None => !c.need_pin,
                };
                if ok {
                    if c.need_pin {
                        view.pin_guard.passed();
                    }
                    effects.push(Effect::Send {
                        device_id: c.device_id,
                        intent: c.intent,
                    });
                } else {
                    view.pin_guard.failed(f.time);
                    c.wrong = true;
                    c.typed.clear();
                    view.confirm = Some(c);
                }
            }
        }
    }
    effects
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contract::{Device, Snapshot};
    use egui::{Pos2, Rect, ViewportId, pos2};

    /// A real light (zigbee2mqtt) with many controls: the panel scrolls.
    const BUSY_LIGHT: &str = r##"{
        "id": "light-1", "uniqueId": "0xa81710b8d83f0000", "protocol": "zigbee",
        "name": "Bombilla LED (Luz del cuarto)", "kind": "light", "critical": false,
        "online": true, "pos2d": {"x": 83.4, "y": 18.3}, "place3d": null,
        "primary": {"property": "state", "on": "ON", "off": "OFF"},
        "controls": [
          {"property": "power_on_behavior", "type": "enum", "values": ["off", "on", "toggle", "previous"]},
          {"property": "brightness", "type": "numeric", "min": 0, "max": 254},
          {"property": "color", "type": "color", "presets": ["#FF0018", "#FFA52C", "#FFFF41", "#008018", "#0000F9", "#86007D", "#FFFFFF", "#FDF4DC", "#F4FDFF"]},
          {"property": "color_temp", "type": "numeric", "min": 142, "max": 500, "unit": "mired"},
          {"property": "effect", "type": "enum", "values": ["blink", "breathe", "okay", "channel_change", "finish_effect", "stop_effect", "colorloop", "stop_colorloop"]},
          {"property": "do_not_disturb", "type": "binary", "on": true, "off": false},
          {"property": "color_power_on_behavior", "type": "enum", "values": ["initial", "previous", "customized"]}
        ],
        "readings": [], "data": {"state": "OFF", "brightness": 40, "color_temp": 326},
        "updatedAt": null
    }"##;

    /// Draws the home with `device` selected on a 1024x600 screen (with a
    /// failed command's `error`, if any); returns the panel's fill, the
    /// widest thing drawn inside its clip, and where `error` was drawn.
    fn panel_on_screen(device: Device, error: Option<&str>) -> (Rect, Rect, Option<Rect>) {
        let path = format!(
            "{}/contract/fixtures/snapshot.v1.json",
            env!("CARGO_MANIFEST_DIR")
        );
        let mut snap: Snapshot =
            serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let id = device.id.clone();
        snap.devices.push(device);
        let state = HomeState::new(snap);
        let theme = Theme::default();
        let i18n = I18n::new("es");
        let mut view = View::new(0, 0.0);
        if let Some(e) = error {
            view.command_failed(&id, e.to_string(), 0.0);
        }
        view.selected = Some(id);
        let ctx = egui::Context::default();
        theme.apply(&ctx);
        let scale = crate::app::scale_for(1024);
        let mut out = None;
        // A few frames: panels settle their sizes after the first.
        for i in 0..4 {
            let mut raw = egui::RawInput {
                screen_rect: Some(Rect::from_min_size(Pos2::ZERO, vec2(1024.0, 600.0) / scale)),
                time: Some(i as f64 * 0.5),
                ..Default::default()
            };
            raw.viewports
                .entry(ViewportId::ROOT)
                .or_default()
                .native_pixels_per_point = Some(scale);
            let frame = Frame {
                state: Some(&state),
                conn: Conn::Local,
                unlinked: false,
                problem: None,
                image: None,
                photos: &plan::Photos::new(),
                theme: &theme,
                i18n: &i18n,
                pin: None,
                scene_ok: false,
                time: i as f64 * 0.5,
            };
            let mut o = ctx.run_ui(raw, |ui| {
                draw(ui, &mut view, &frame);
            });
            o.textures_delta.clear();
            out = Some(o);
        }
        let out = out.unwrap();
        let surface = theme.surface;
        let mut fill: Option<Rect> = None;
        for clipped in &out.shapes {
            if let egui::Shape::Rect(r) = &clipped.shape
                && r.fill == surface
                && fill.is_none_or(|f| r.rect.area() > f.area())
            {
                fill = Some(r.rect);
            }
        }
        let fill = fill.expect("the panel is drawn");
        // What the panel draws (inside its clip), unclipped: a widget wider
        // than the panel would be cut off at the screen's edge.
        let mut content = Rect::NOTHING;
        for clipped in &out.shapes {
            let b = clipped.shape.visual_bounding_rect();
            if b.is_positive() && clipped.clip_rect.min.x >= fill.min.x - 1.0 && b != fill {
                content = content.union(b);
            }
        }
        // A label scrolled out of sight is not drawn at all.
        let shown = error.and_then(|e| {
            out.shapes.iter().find_map(|clipped| match &clipped.shape {
                egui::Shape::Text(t) if t.galley.text() == e => {
                    Some(t.visual_bounding_rect().intersect(clipped.clip_rect))
                }
                _ => None,
            })
        });
        (fill, content, shown)
    }

    #[test]
    fn a_busy_panel_keeps_its_width_and_its_content_inside() {
        let device: Device = serde_json::from_str(BUSY_LIGHT).unwrap();
        let (fill, content, _) = panel_on_screen(device, None);
        let screen_w = 1024.0 / crate::app::scale_for(1024);
        assert!(
            (fill.width() - panel::WIDTH).abs() < 1.0 && (fill.max.x - screen_w).abs() < 1.0,
            "panel {fill:?}, screen width {screen_w}"
        );
        assert!(
            content.min.x >= fill.min.x && content.max.x <= fill.max.x,
            "content {content:?} leaves the panel {fill:?}"
        );
    }

    #[test]
    fn a_refused_command_shows_at_the_top_of_a_busy_panel() {
        let device: Device = serde_json::from_str(BUSY_LIGHT).unwrap();
        let message = "Esta pantalla no puede hacer acciones críticas";
        let (fill, _, shown) = panel_on_screen(device, Some(message));
        let shown = shown.expect("the refusal is drawn where it can be seen");
        assert!(
            shown.is_positive() && fill.contains_rect(shown),
            "refusal at {shown:?}, panel {fill:?}"
        );
    }

    const LIGHT: &str = "6f1d3c2a-0b7e-4c1a-9d55-2b8f0e6a1c01";
    const SENSOR: &str = "6f1d3c2a-0b7e-4c1a-9d55-2b8f0e6a1c03";

    /// The fixture home on a 1024x600 screen, driven by taps.
    struct Screen {
        ctx: egui::Context,
        view: View,
        state: HomeState,
        theme: Theme,
        i18n: I18n,
        time: f64,
        scene_ok: bool,
        out: Option<egui::FullOutput>,
    }

    impl Screen {
        fn new() -> Self {
            Self::with(|_| {})
        }

        /// The fixture home, changed by `change` first.
        fn with(change: impl FnOnce(&mut Snapshot)) -> Self {
            let path = format!(
                "{}/contract/fixtures/snapshot.v1.json",
                env!("CARGO_MANIFEST_DIR")
            );
            let mut snap: Snapshot =
                serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
            change(&mut snap);
            let theme = Theme::default();
            let ctx = egui::Context::default();
            theme.apply(&ctx);
            let mut s = Self {
                ctx,
                view: View::new(0, 0.0),
                state: HomeState::new(snap),
                theme,
                i18n: I18n::new("es"),
                time: 0.0,
                scene_ok: false,
                out: None,
            };
            // A few frames: panels settle their sizes after the first.
            for _ in 0..3 {
                s.frame(Vec::new());
            }
            s
        }

        fn size() -> egui::Vec2 {
            vec2(1024.0, 600.0) / crate::app::scale_for(1024)
        }

        fn frame(&mut self, events: Vec<egui::Event>) -> Vec<Effect> {
            self.time += 0.05;
            let scale = crate::app::scale_for(1024);
            let mut raw = egui::RawInput {
                screen_rect: Some(Rect::from_min_size(Pos2::ZERO, Self::size())),
                time: Some(self.time),
                events,
                ..Default::default()
            };
            raw.viewports
                .entry(ViewportId::ROOT)
                .or_default()
                .native_pixels_per_point = Some(scale);
            let frame = Frame {
                state: Some(&self.state),
                conn: Conn::Local,
                unlinked: false,
                problem: None,
                image: None,
                photos: &plan::Photos::new(),
                theme: &self.theme,
                i18n: &self.i18n,
                pin: None,
                scene_ok: self.scene_ok,
                time: self.time,
            };
            let mut effects = Vec::new();
            let view = &mut self.view;
            let mut out = self.ctx.run_ui(raw, |ui| {
                effects = draw(ui, view, &frame);
            });
            out.textures_delta.clear();
            self.out = Some(out);
            effects
        }

        /// Pressed and released, then a frame to settle what it did.
        fn tap(&mut self, at: Pos2) -> Vec<Effect> {
            let button = |pressed| egui::Event::PointerButton {
                pos: at,
                button: egui::PointerButton::Primary,
                pressed,
                modifiers: Default::default(),
            };
            let mut effects = self.frame(vec![egui::Event::PointerMoved(at), button(true)]);
            effects.extend(self.frame(vec![button(false)]));
            effects.extend(self.frame(vec![egui::Event::PointerGone]));
            // Far apart, so that two taps are never a double tap.
            self.time += 1.0;
            effects
        }

        fn marker(&self, id: &str) -> Pos2 {
            self.view
                .drawn
                .iter()
                .find(|(d, _)| d == id)
                .map(|(_, at)| *at)
                .unwrap_or_else(|| panic!("{id} is drawn"))
        }

        fn popover(&self) -> Option<Rect> {
            self.ctx
                .memory(|m| m.area_rect(egui::Id::unique("display-peek")))
                .filter(|_| self.view.peek.is_some())
        }

        /// Every text drawn last frame, with where.
        fn texts(&self) -> Vec<(String, Rect)> {
            fn walk(shape: &egui::Shape, out: &mut Vec<(String, Rect)>) {
                match shape {
                    egui::Shape::Text(t) => {
                        out.push((t.galley.text().to_string(), t.visual_bounding_rect()))
                    }
                    egui::Shape::Vec(v) => v.iter().for_each(|s| walk(s, out)),
                    _ => {}
                }
            }
            let mut out = Vec::new();
            for c in &self.out.as_ref().unwrap().shapes {
                walk(&c.shape, &mut out);
            }
            out
        }

        fn text(&self, needle: &str) -> Rect {
            self.texts()
                .into_iter()
                .find(|(t, _)| t == needle)
                .map(|(_, r)| r)
                .unwrap_or_else(|| panic!("«{needle}» is drawn"))
        }
    }

    #[test]
    fn tapping_a_marker_opens_its_popover_and_not_the_panel() {
        let mut s = Screen::new();
        let at = s.marker(LIGHT);
        s.tap(at);
        assert_eq!(s.view.peek.as_deref(), Some(LIGHT));
        assert_eq!(s.view.selected, None);
        let pop = s.popover().expect("the popover is drawn");
        assert!(
            !pop.contains(at),
            "the popover {pop:?} hides its marker {at:?}"
        );
        assert!(pop.contains(s.text("Detalles").center()));

        // The same marker again closes it.
        s.tap(at);
        assert_eq!(s.view.peek, None);
    }

    #[test]
    fn details_opens_the_side_panel() {
        let mut s = Screen::new();
        s.tap(s.marker(LIGHT));
        let details = s.text("Detalles").center();
        s.tap(details);
        assert_eq!(s.view.peek, None);
        assert_eq!(s.view.selected.as_deref(), Some(LIGHT));
    }

    #[test]
    fn a_tap_away_from_the_markers_closes_the_popover() {
        let mut s = Screen::new();
        s.tap(s.marker(LIGHT));
        let pop = s.popover().unwrap();
        let size = Screen::size();
        let away = (1..10)
            .flat_map(|i| {
                (2..9).map(move |j| pos2(size.x * i as f32 / 10.0, size.y * j as f32 / 10.0))
            })
            .find(|p| {
                !pop.expand(8.0).contains(*p)
                    && s.view.drawn.iter().all(|(_, at)| at.distance(*p) > 80.0)
                    && p.x < size.x - 90.0
            })
            .unwrap();
        s.tap(away);
        assert_eq!(s.view.peek, None);
        assert_eq!(s.view.selected, None);
    }

    #[test]
    fn the_popover_stays_on_screen_for_every_marker() {
        let screen = Rect::from_min_size(Pos2::ZERO, Screen::size());
        let s = Screen::new();
        let ids: Vec<String> = s.view.drawn.iter().map(|(id, _)| id.clone()).collect();
        assert!(
            ids.iter().any(|id| id == SENSOR),
            "the card strip counts too"
        );
        for id in ids {
            let mut s = Screen::new();
            let at = s.marker(&id);
            s.tap(at);
            assert_eq!(s.view.peek.as_deref(), Some(id.as_str()));
            let pop = s.popover().unwrap();
            assert!(
                screen.contains_rect(pop),
                "{id}: popover {pop:?} off {screen:?}"
            );
            assert!(
                !pop.contains(at),
                "{id}: the popover {pop:?} hides its marker {at:?}"
            );
        }
    }

    #[test]
    fn the_popover_button_sends_what_the_panel_does() {
        let mut s = Screen::new();
        s.tap(s.marker(LIGHT));
        let pop = s.popover().unwrap();
        let details = s.text("Detalles");
        // The main button is the text right above «Detalles».
        let primary = s
            .texts()
            .into_iter()
            .filter(|(_, r)| pop.contains(r.center()) && r.center().y < details.min.y)
            .max_by(|a, b| a.1.center().y.total_cmp(&b.1.center().y))
            .unwrap();
        let effects = s.tap(primary.1.center());
        assert!(
            matches!(
                effects.as_slice(),
                [Effect::Send { device_id, intent: Intent::Primary { .. } }] if device_id == LIGHT
            ),
            "{effects:?} after tapping «{}»",
            primary.0
        );
    }

    #[test]
    fn a_popover_never_covers_its_marker_anywhere_on_screen() {
        let area = Rect::from_min_max(pos2(0.0, 50.0), pos2(780.0, 460.0));
        let size = vec2(280.0, 260.0);
        for x in (10..780).step_by(40) {
            for y in (60..460).step_by(20) {
                let at = pos2(x as f32, y as f32);
                let (pivot, pos) = peek_place(at, size, area);
                // As egui's `constrain_to`: moved back inside the area.
                let mut r = pivot.anchor_size(pos, size);
                r = r.translate(vec2(
                    (area.left() - r.left()).max(0.0) - (r.right() - area.right()).max(0.0),
                    (area.top() - r.top()).max(0.0) - (r.bottom() - area.bottom()).max(0.0),
                ));
                assert!(
                    r.distance_to_pos(at) >= 20.0,
                    "marker {at:?}: popover {r:?} ({pivot:?})"
                );
            }
        }
    }

    #[test]
    fn a_tap_between_the_cards_closes_the_popover() {
        let size = Screen::size();
        // The strip under the plan: the sensor's card, then empty space.
        let mut s = Screen::new();
        s.tap(s.marker(SENSOR));
        assert_eq!(s.view.peek.as_deref(), Some(SENSOR));
        s.tap(pos2(size.x - 40.0, s.marker(SENSOR).y));
        assert_eq!(s.view.peek, None);

        // A home without a plan: every device in a grid.
        let mut s = Screen::with(|snap| {
            snap.plan.levels.clear();
            snap.plan.image = None;
        });
        s.view.tab = Tab::Plan;
        s.view.tab_picked = true;
        s.frame(Vec::new());
        assert_eq!(s.view.drawn.len(), 4, "every device is a card");
        s.tap(s.marker(LIGHT));
        assert_eq!(s.view.peek.as_deref(), Some(LIGHT));
        let pop = s.popover().unwrap();
        let away = [
            pos2(size.x - 40.0, size.y - 40.0),
            pos2(40.0, size.y - 40.0),
        ]
        .into_iter()
        .find(|p| !pop.expand(8.0).contains(*p))
        .unwrap();
        s.tap(away);
        assert_eq!(s.view.peek, None);
    }

    /// The fixture home on the devices tab.
    fn devices_screen(change: impl FnOnce(&mut Snapshot)) -> Screen {
        let mut s = Screen::with(change);
        s.view.tab = Tab::Devices;
        s.view.tab_picked = true;
        s.frame(Vec::new());
        s.frame(Vec::new());
        s
    }

    impl Screen {
        fn card(&self, id: &str) -> Rect {
            self.view
                .devices
                .cards
                .iter()
                .find(|(d, _)| d == id)
                .map(|(_, r)| *r)
                .unwrap_or_else(|| panic!("the card of {id} is drawn"))
        }
    }

    const LOCK: &str = "6f1d3c2a-0b7e-4c1a-9d55-2b8f0e6a1c02";

    #[test]
    fn a_card_switch_sends_the_main_command_and_nothing_else_opens() {
        let mut s = devices_screen(|_| {});
        let effects = s.tap(devices::switch_rect(s.card(LIGHT)).center());
        assert!(
            matches!(
                effects.as_slice(),
                [Effect::Send { device_id, intent: Intent::Primary { .. } }] if device_id == LIGHT
            ),
            "{effects:?}"
        );
        assert_eq!(s.view.selected, None);
    }

    #[test]
    fn details_or_the_card_itself_open_the_side_panel_without_sending() {
        let mut s = devices_screen(|_| {});
        let effects = s.tap(devices::details_rect(s.card(LIGHT)).center());
        assert!(effects.is_empty(), "{effects:?}");
        assert_eq!(s.view.selected.as_deref(), Some(LIGHT));

        let mut s = devices_screen(|_| {});
        let body = s.card(SENSOR).left_top() + vec2(70.0, 20.0);
        let effects = s.tap(body);
        assert!(effects.is_empty(), "{effects:?}");
        assert_eq!(s.view.selected.as_deref(), Some(SENSOR));
    }

    #[test]
    fn a_lock_on_its_card_still_asks_first() {
        let mut s = devices_screen(|_| {});
        let row = devices::control_row(s.card(LOCK));
        let effects = s.tap(row.right_center() - vec2(30.0, 0.0));
        assert!(effects.is_empty(), "{effects:?}");
        assert!(s.view.confirm.is_some(), "the confirmation is open");
    }

    #[test]
    fn a_display_without_control_only_shows_its_cards() {
        let mut s = devices_screen(|snap| snap.display.allow_control = false);
        let effects = s.tap(devices::switch_rect(s.card(LIGHT)).center());
        assert!(effects.is_empty(), "{effects:?}");
        let row = devices::control_row(s.card(LOCK));
        let effects = s.tap(row.right_center() - vec2(30.0, 0.0));
        assert!(effects.is_empty(), "{effects:?}");
        assert!(s.view.confirm.is_none());
    }

    #[test]
    fn a_lock_on_a_display_without_critical_actions_is_refused() {
        let mut s = devices_screen(|snap| snap.display.allow_critical = false);
        let row = devices::control_row(s.card(LOCK));
        let effects = s.tap(row.right_center() - vec2(30.0, 0.0));
        assert!(effects.is_empty(), "{effects:?}");
        assert!(s.view.confirm.is_none(), "nothing to confirm");
        assert!(s.view.error(LOCK).is_some(), "the refusal is shown");
    }

    #[test]
    fn an_offline_device_switch_sends_nothing() {
        let mut s = devices_screen(|snap| snap.devices[0].online = false);
        let effects = s.tap(devices::switch_rect(s.card(LIGHT)).center());
        assert!(effects.is_empty(), "{effects:?}");
    }

    #[test]
    fn a_chip_keeps_only_its_devices() {
        let mut s = devices_screen(|_| {});
        assert_eq!(s.view.devices.cards.len(), 4);
        let lights = s.text("Luces  1").center();
        s.tap(lights);
        let shown: Vec<&str> = s
            .view
            .devices
            .cards
            .iter()
            .map(|(id, _)| id.as_str())
            .collect();
        assert_eq!(shown, [LIGHT]);
    }

    #[test]
    fn three_cards_across_two_beside_the_panel_all_on_screen() {
        let screen = Rect::from_min_size(Pos2::ZERO, Screen::size());
        let mut s = devices_screen(|_| {});
        let light = s.card(LIGHT);
        let lock = s.card(LOCK);
        assert!(lock.left() > light.right(), "side by side");
        let three = light.width();
        // Across, every card fits with a margin; down, they scroll.
        for (_, r) in &s.view.devices.cards {
            assert!(
                r.left() >= 10.0 && r.right() <= screen.right() - 10.0,
                "card {r:?} off {screen:?}"
            );
        }
        assert!(screen.contains_rect(light), "the first row is whole");
        s.tap(devices::details_rect(light).center());
        s.frame(Vec::new());
        let two = s.card(LIGHT).width();
        let across = |cols: f32, width: f32| (width - 24.0 - 10.0 * (cols - 1.0)) / cols;
        assert!(
            (three - across(3.0, screen.width())).abs() < 1.0,
            "{three}: three across"
        );
        assert!(
            (two - across(2.0, screen.width() - panel::WIDTH)).abs() < 1.0,
            "{two}: two beside the panel"
        );
        assert!(s.card(LIGHT).right() <= screen.right() - panel::WIDTH);
    }

    /// How soon the last frame asked for the next one, by itself.
    fn repaint_in(s: &Screen) -> std::time::Duration {
        s.out.as_ref().unwrap().viewport_output[&ViewportId::ROOT].repaint_delay
    }

    /// The light, metering power, with smoke as well when `smoke`.
    fn metered_light(smoke: bool) -> Screen {
        let mut s = Screen::with(|snap| {
            let light = &mut snap.devices[0];
            light.readings = serde_json::from_value(serde_json::json!([
                {"property": "power", "type": "numeric", "unit": "W"},
                {"property": "smoke", "type": "binary", "on": true, "off": false}
            ]))
            .unwrap();
            light.data.insert("power".into(), 12.into());
            light.data.insert("smoke".into(), smoke.into());
        });
        s.frame(Vec::new());
        s
    }

    #[test]
    fn under_a_marker_only_its_name_what_goes_on_is_its_glow() {
        let s = metered_light(false);
        assert!(s.texts().iter().any(|(t, _)| t == "Luz salón"));
        assert!(
            !s.texts()
                .iter()
                .any(|(t, _)| t.contains("12 W") || t.contains("·")),
            "{:?}",
            s.texts()
        );
    }

    #[test]
    fn only_an_alarm_beats_and_keeps_the_map_repainting() {
        let calm = metered_light(false);
        assert!(repaint_in(&calm) > std::time::Duration::from_secs(1));
        let smoke = metered_light(true);
        assert!(repaint_in(&smoke) <= std::time::Duration::from_millis(50));
    }

    #[test]
    fn a_glow_fades_out_to_nothing() {
        let mesh = plan::glow(Pos2::ZERO, 16.0, 32.0, egui::Color32::RED);
        let far = mesh
            .vertices
            .iter()
            .filter(|v| v.pos.to_vec2().length() > 31.0);
        assert!(far.clone().count() > 0);
        assert!(
            far.into_iter()
                .all(|v| v.color == egui::Color32::TRANSPARENT)
        );
        assert!(mesh.vertices.iter().any(|v| v.color == egui::Color32::RED));
    }

    const WINDOW: &str = "6f1d3c2a-0b7e-4c1a-9d55-2b8f0e6a1c04";

    /// The window's sensor as a motion sensor with its settings.
    fn motion_sensor(snap: &mut Snapshot) {
        let d = snap.devices.iter_mut().find(|d| d.id == WINDOW).unwrap();
        d.kind = "motion".into();
        d.readings = serde_json::from_value(serde_json::json!([
            {"property": "occupancy", "type": "binary", "on": true, "off": false},
            {"property": "motion_state", "type": "enum"},
            {"property": "battery_low", "type": "binary", "on": true, "off": false}
        ]))
        .unwrap();
        d.controls = serde_json::from_value(serde_json::json!([
            {"property": "sensitivity", "type": "enum", "values": ["low", "medium", "high"]}
        ]))
        .unwrap();
        d.data = serde_json::json!({
            "occupancy": true, "motion_state": "small", "battery_low": false,
            "sensitivity": "medium"
        })
        .as_object()
        .unwrap()
        .clone();
    }

    /// The texts of the popover open now.
    fn popover_texts(s: &Screen) -> Vec<String> {
        let pop = s.popover().expect("the popover is drawn");
        s.texts()
            .into_iter()
            .filter(|(_, r)| pop.contains(r.center()))
            .map(|(t, _)| t)
            .collect()
    }

    #[test]
    fn a_sensor_s_popover_says_its_state_in_words() {
        let mut s = Screen::new();
        s.tap(s.marker(WINDOW));
        let texts = popover_texts(&s);
        assert!(texts.contains(&"Abierto".to_string()), "{texts:?}");

        let mut s = Screen::with(motion_sensor);
        s.tap(s.marker(WINDOW));
        let texts = popover_texts(&s);
        assert!(texts.contains(&"Detectado".to_string()), "{texts:?}");
        assert!(!texts.iter().any(|t| t.contains("small")), "{texts:?}");

        let mut s = Screen::with(|snap| {
            let d = snap.devices.iter_mut().find(|d| d.id == WINDOW).unwrap();
            d.readings = serde_json::from_value(serde_json::json!([
                {"property": "smoke", "type": "binary", "on": true, "off": false}
            ]))
            .unwrap();
            d.data.insert("smoke".into(), true.into());
        });
        s.tap(s.marker(WINDOW));
        let texts = popover_texts(&s);
        assert!(texts.contains(&"¡Alarma!".to_string()), "{texts:?}");
    }

    const SWATCHES: [&str; 9] = [
        "#FF0018", "#FFA52C", "#FFFF41", "#008018", "#0000F9", "#86007D", "#FFFFFF", "#FDF4DC",
        "#F4FDFF",
    ];

    /// The colour swatch drawn for `hex` last frame: its centre, radius and
    /// the width of its edge.
    fn swatch(s: &Screen, hex: &str) -> Option<(Pos2, f32, f32)> {
        let fill = theme::hex(hex).unwrap();
        s.out
            .as_ref()
            .unwrap()
            .shapes
            .iter()
            .find_map(|c| match &c.shape {
                egui::Shape::Circle(circle) if circle.fill == fill => {
                    Some((circle.center, circle.radius, circle.stroke.width))
                }
                _ => None,
            })
    }

    fn light_details(change: impl FnOnce(&mut Snapshot)) -> Screen {
        let mut s = Screen::with(change);
        s.view.selected = Some(LIGHT.into());
        s.frame(Vec::new());
        s.frame(Vec::new());
        s
    }

    #[test]
    fn a_colour_light_offers_its_swatches_in_the_details() {
        let s = light_details(|_| {});
        s.text("Color");
        let panel_x = Screen::size().x - panel::WIDTH;
        let mut rows = Vec::new();
        for hex in SWATCHES {
            let (at, r, _) = swatch(&s, hex).unwrap_or_else(|| panic!("{hex} is drawn"));
            assert!(r * 2.0 >= 36.0, "{hex}: a finger's size, not {r}");
            assert!(at.x - r >= panel_x, "{hex} inside the panel");
            rows.push(at.y.round() as i32);
        }
        rows.dedup();
        assert_eq!(rows.len(), 2, "six colours, then the whites: {rows:?}");
    }

    #[test]
    fn tapping_a_swatch_sends_that_colour() {
        let mut s = light_details(|_| {});
        let (at, _, _) = swatch(&s, "#0000F9").unwrap();
        let effects = s.tap(at);
        assert!(
            matches!(
                effects.as_slice(),
                [Effect::Send { device_id, intent: Intent::Set { property, value } }]
                    if device_id == LIGHT && property == "color"
                        && *value == serde_json::json!({"hex": "#0000F9"})
            ),
            "{effects:?}"
        );
    }

    #[test]
    fn a_read_only_display_shows_the_swatches_but_sends_nothing() {
        let mut s = light_details(|snap| snap.display.allow_control = false);
        let (at, _, _) = swatch(&s, "#FF0018").expect("still shown");
        let effects = s.tap(at);
        assert!(
            !effects.iter().any(|e| matches!(e, Effect::Send { .. })),
            "{effects:?}"
        );
    }

    #[test]
    fn the_swatch_on_its_way_is_ringed_and_no_other() {
        let mut s = light_details(|_| {});
        let (_, _, edge) = swatch(&s, "#FF0018").unwrap();
        assert!(edge < 2.0, "nothing ringed before a tap: {edge}");
        s.state.set_pending(
            LIGHT,
            "r1",
            serde_json::json!({"color": {"hex": "#FF0018"}, "state": "ON"})
                .as_object()
                .unwrap(),
            std::time::Instant::now(),
        );
        s.frame(Vec::new());
        let (_, _, ringed) = swatch(&s, "#FF0018").unwrap();
        let (_, _, other) = swatch(&s, "#FFA52C").unwrap();
        assert!(ringed >= 3.0 && other < 2.0, "{ringed} / {other}");
    }

    #[test]
    fn details_say_states_and_settings_in_words() {
        let mut s = Screen::new();
        s.view.selected = Some(WINDOW.into());
        s.frame(Vec::new());
        let texts: Vec<String> = s.texts().into_iter().map(|(t, _)| t).collect();
        assert!(texts.contains(&"Contacto".to_string()), "{texts:?}");
        assert!(texts.contains(&"Abierto".to_string()), "{texts:?}");

        let mut s = Screen::with(motion_sensor);
        s.view.selected = Some(WINDOW.into());
        s.frame(Vec::new());
        let texts: Vec<String> = s.texts().into_iter().map(|(t, _)| t).collect();
        for word in [
            "Presencia",
            "Detectado",
            "Tipo de movimiento",
            "Movimiento leve",
            "Batería baja",
            "No",
            "Sensibilidad",
            "Bajo",
            "Medio",
            "Alto",
        ] {
            assert!(texts.iter().any(|t| t == word), "«{word}» in {texts:?}");
        }
        assert!(
            !texts
                .iter()
                .any(|t| t.contains('✔') || t == "small" || t == "low"),
            "{texts:?}"
        );
    }

    #[test]
    fn an_offline_sensor_says_so_beside_its_old_value() {
        let s = devices_screen(|snap| snap.devices[2].online = false);
        let card = s.card(SENSOR);
        let said = s
            .texts()
            .into_iter()
            .any(|(t, r)| t.starts_with("Sin conexión") && card.contains(r.center()));
        assert!(said, "the card says it is offline");
    }

    #[test]
    fn the_screen_going_off_closes_the_panel_and_the_filter() {
        let mut s = devices_screen(|_| {});
        s.tap(s.text("Luces  1").center());
        s.tap(devices::details_rect(s.card(LIGHT)).center());
        assert_eq!(s.view.selected.as_deref(), Some(LIGHT));
        assert_eq!(
            s.view.devices.filter,
            devices::Filter::Kind(devices::Category::Light)
        );
        s.view.screen_off();
        assert_eq!(s.view.selected, None);
        assert_eq!(s.view.devices.filter, devices::Filter::All);
    }

    #[test]
    fn a_plan_picked_by_hand_stays_in_a_home_without_one() {
        let mut s = Screen::with(|snap| {
            snap.plan.levels.clear();
            snap.plan.image = None;
        });
        assert_eq!(s.view.tab, Tab::Devices);
        let plan_tab = s.text("Plano").center();
        s.tap(plan_tab);
        s.frame(Vec::new());
        assert_eq!(s.view.tab, Tab::Plan);
    }

    #[test]
    fn the_names_button_hides_the_names_on_both_maps_and_markers_still_open() {
        let has_label = |s: &Screen| s.texts().iter().any(|(t, _)| t.starts_with("Luz salón"));
        let mut s = Screen::new();
        assert!(s.view.names.on);
        assert!(has_label(&s), "the plan shows the names");
        let button = s.view.names.at.expect("the plan has the button");
        s.tap(button);
        assert!(!s.view.names.on);
        assert!(!has_label(&s), "only the icons are left");

        // The 3D view follows the same choice.
        s.scene_ok = true;
        s.view.tab = Tab::Scene;
        s.frame(Vec::new());
        s.frame(Vec::new());
        assert!(s.view.names.at.is_some(), "the 3D view has the button");
        assert!(!has_label(&s));

        // A marker without its name still opens its popover.
        s.view.tab = Tab::Plan;
        s.frame(Vec::new());
        s.tap(s.marker(LIGHT));
        assert_eq!(s.view.peek.as_deref(), Some(LIGHT));

        // And back on.
        s.tap(s.view.names.at.unwrap());
        assert!(s.view.names.on);
    }

    #[test]
    fn the_3d_lens_is_picked_from_its_menu_and_says_what_its_colour_means() {
        let mut s = Screen::with(|snap| {
            motion_sensor(snap);
            let d = snap.devices.iter_mut().find(|d| d.id == WINDOW).unwrap();
            d.room = Some(crate::contract::Room {
                id: "r2".into(),
                name: "Cocina".into(),
                order: 0,
            });
        });
        s.scene_ok = true;
        s.view.tab = Tab::Scene;
        s.frame(Vec::new());
        s.frame(Vec::new());
        assert_eq!(s.view.scene.lens, crate::lens::Lens::Off);
        let has = |s: &Screen, t: &str| s.texts().iter().any(|(x, _)| x == t);
        assert!(!has(&s, "Presencia · Hay alguien"));

        s.tap(
            s.view
                .scene
                .lens_at
                .expect("the 3D view has the lens button"),
        );
        assert!(s.view.scene.lens_menu);
        s.frame(Vec::new());
        for name in ["Sin lente", "Presencia", "Seguridad"] {
            assert!(has(&s, name), "«{name}» in the menu");
        }
        s.tap(s.text("Presencia").center());
        assert_eq!(s.view.scene.lens, crate::lens::Lens::Presence);
        assert!(!s.view.scene.lens_menu, "picking closes the menu");
        s.frame(Vec::new());
        assert!(has(&s, "Presencia · Hay alguien"), "{:?}", s.texts());

        // A tap away closes the menu without changing the lens.
        s.tap(s.view.scene.lens_at.unwrap());
        s.frame(Vec::new());
        assert!(s.view.scene.lens_menu);
        s.tap(pos2(300.0, 300.0));
        assert!(!s.view.scene.lens_menu);
        assert_eq!(s.view.scene.lens, crate::lens::Lens::Presence);

        // The screen going off closes the menu; unlinking keeps the lens.
        s.view.scene.lens_menu = true;
        s.view.screen_off();
        assert!(!s.view.scene.lens_menu);
        s.view.forget_home();
        assert_eq!(s.view.scene.lens, crate::lens::Lens::Presence);
    }

    #[test]
    fn the_security_legend_never_says_all_closed_with_a_window_open_outside_the_rooms() {
        // The fixture's window is open and in no room.
        let mut s = Screen::new();
        s.scene_ok = true;
        s.view.tab = Tab::Scene;
        s.view.scene.lens = crate::lens::Lens::Security;
        s.frame(Vec::new());
        s.frame(Vec::new());
        let texts: Vec<String> = s.texts().into_iter().map(|(t, _)| t).collect();
        assert!(
            texts.contains(&"Seguridad · Abierto o alarma".to_string()),
            "{texts:?}"
        );
        assert!(!texts.iter().any(|t| t.contains("Todo cerrado")));
    }

    #[test]
    fn a_home_without_a_plan_opens_on_its_devices() {
        let s = Screen::with(|snap| {
            snap.plan.levels.clear();
            snap.plan.image = None;
        });
        assert_eq!(s.view.tab, Tab::Devices);
        let s = Screen::new();
        assert_eq!(s.view.tab, Tab::Plan);
    }

    #[test]
    fn the_screen_going_off_or_another_tab_closes_the_popover() {
        let mut s = Screen::new();
        s.tap(s.marker(LIGHT));
        s.view.screen_off();
        assert_eq!(s.view.peek, None);
        s.tap(s.marker(LIGHT));
        assert!(s.state.snapshot.scene.is_some());
        s.scene_ok = true;
        s.view.tab = Tab::Scene;
        s.frame(Vec::new());
        assert_eq!(s.view.peek, None);
    }
}
