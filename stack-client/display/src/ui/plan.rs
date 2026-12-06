//! The plan tab: the home's plan image with its markers (at `pos2d` %),
//! or the drawn layout (rooms, walls, openings) with its markers; pan by
//! dragging, zoom with +/−, double tap or fit; a level picker; and a
//! strip with the devices that are not on the plan.

use super::icons;
use super::theme::Theme;
use crate::contract::{PlanShapes, ViewBox};
use crate::i18n::I18n;
use crate::model::{HomeState, Status};
use crate::sense::Tone;
use egui::{Align2, Color32, FontId, Mesh, Pos2, Rect, Sense, Shape, Stroke, Ui, Vec2, pos2, vec2};

const MARKER_R: f32 = 16.0;
/// How far a marker's glow reaches past its ring.
const GLOW: f32 = 16.0;
/// An alarm's glow beats this often, in seconds.
const PULSE_S: f64 = 1.4;
const HIT_R: f32 = 30.0;
const MAX_ZOOM: f32 = 6.0;
const DOUBLE_TAP_S: f64 = 0.35;

/// Device pictures ready to draw, by URL (see `Device::image`).
pub type Photos = std::collections::HashMap<String, egui::TextureHandle>;

/// The plan image, decoded, as a texture.
pub struct PlanImage {
    pub texture: egui::TextureHandle,
    pub size: Vec2,
}

#[derive(Debug, Default)]
pub struct PlanView {
    pub zoom: f32,
    pub pan: Vec2,
    pub level: usize,
    last_tap: Option<(f64, Pos2)>,
}

/// Whether the maps (plan and 3D) show the devices' names under their
/// markers, and where its button was drawn last.
pub struct Names {
    pub on: bool,
    pub(crate) at: Option<Pos2>,
}

impl Default for Names {
    fn default() -> Self {
        Self { on: true, at: None }
    }
}

impl Names {
    /// The round button that turns them on and off, centred at `center`.
    pub(crate) fn button(&mut self, ui: &mut Ui, center: Pos2, theme: &Theme) {
        self.at = Some(center);
        let on = self.on;
        let c = theme.text;
        if round_button(ui, center, theme, |p, at| icons::names(p, at, 10.0, c, on)) {
            self.on = !self.on;
        }
    }
}

#[derive(Debug, PartialEq)]
pub enum PlanAction {
    None,
    Select(String),
    Deselect,
}

impl PlanView {
    pub fn fit(&mut self) {
        self.zoom = 1.0;
        self.pan = Vec2::ZERO;
    }

    fn zoom_at(&mut self, factor: f32, at: Pos2, area: Rect) {
        let old = self.zoom.max(1.0);
        let new = (old * factor).clamp(1.0, MAX_ZOOM);
        // Keep the point under the finger where it is.
        let from_center = at - area.center() - self.pan;
        self.pan += from_center - from_center * (new / old);
        self.zoom = new;
        if new <= 1.0 {
            self.pan = Vec2::ZERO;
        }
    }
}

/// `content` (an aspect ratio) fitted in `area`, then zoomed and panned.
pub fn place(area: Rect, aspect: f32, view: &PlanView) -> Rect {
    let aspect = if aspect.is_finite() && aspect > 0.0 {
        aspect
    } else {
        1.0
    };
    let (w, h) = if area.width() / area.height() > aspect {
        (area.height() * aspect, area.height())
    } else {
        (area.width(), area.width() / aspect)
    };
    let z = view.zoom.max(1.0);
    Rect::from_center_size(area.center() + view.pan, vec2(w * z, h * z))
}

/// A layout point (metres, plan coordinates) on screen.
pub fn to_screen(vb: &ViewBox, content: Rect, p: [f32; 2]) -> Pos2 {
    pos2(
        content.left() + (p[0] - vb.x) / vb.width.max(1e-6) * content.width(),
        content.top() + (p[1] - vb.y) / vb.height.max(1e-6) * content.height(),
    )
}

/// A filled polygon (concave allowed): ear clipping into a mesh.
fn fill_polygon(points: &[Pos2], color: Color32) -> Option<Shape> {
    if points.len() < 3 {
        return None;
    }
    let flat: Vec<f64> = points
        .iter()
        .flat_map(|p| [p.x as f64, p.y as f64])
        .collect();
    let tris = earcutr::earcut(&flat, &[], 2).ok()?;
    if tris.is_empty() {
        return None;
    }
    let mut mesh = Mesh::default();
    for p in points {
        mesh.colored_vertex(*p, color);
    }
    for t in tris.chunks(3) {
        mesh.add_triangle(t[0] as u32, t[1] as u32, t[2] as u32);
    }
    Some(Shape::mesh(mesh))
}

fn draw_layout(ui: &Ui, shapes: &PlanShapes, content: Rect, theme: &Theme) {
    let p = ui.painter();
    let vb = &shapes.view_box;
    let scale = content.width() / vb.width.max(1e-6);
    for room in &shapes.rooms {
        let pts: Vec<Pos2> = room
            .points
            .iter()
            .map(|&q| to_screen(vb, content, q))
            .collect();
        let color = theme.room(&room.kind);
        if let Some(s) = fill_polygon(&pts, color) {
            p.add(s);
        }
        p.add(Shape::closed_line(
            pts,
            Stroke::new(1.0, color.gamma_multiply(1.4)),
        ));
    }
    for wall in &shapes.walls {
        for piece in &wall.pieces {
            let pts: Vec<Pos2> = piece.iter().map(|&q| to_screen(vb, content, q)).collect();
            if let Some(s) = fill_polygon(&pts, theme.wall) {
                p.add(s);
            }
        }
    }
    for o in &shapes.openings {
        let a = to_screen(vb, content, o.a);
        let b = to_screen(vb, content, o.b);
        if o.kind == "window" {
            p.line_segment(
                [a, b],
                Stroke::new((o.thickness * scale * 0.35).max(1.5), theme.glass),
            );
        } else if let Some(sw) = &o.swing {
            let hinge = to_screen(vb, content, sw.hinge);
            let open = to_screen(vb, content, sw.open);
            let closed = to_screen(vb, content, sw.closed);
            let stroke = Stroke::new(1.2, theme.muted);
            p.line_segment([hinge, open], stroke);
            let r = sw.radius * scale;
            let a0 = (closed - hinge).angle();
            let mut a1 = (open - hinge).angle();
            if (a1 - a0).abs() > std::f32::consts::PI {
                a1 += if a1 < a0 {
                    std::f32::consts::TAU
                } else {
                    -std::f32::consts::TAU
                };
            }
            let arc: Vec<Pos2> = (0..=16)
                .map(|i| {
                    let t = a0 + (a1 - a0) * i as f32 / 16.0;
                    hinge + vec2(t.cos(), t.sin()) * r
                })
                .collect();
            p.add(Shape::line(
                arc,
                Stroke::new(1.0, theme.muted.gamma_multiply(0.7)),
            ));
        }
    }
    for room in &shapes.rooms {
        let at = to_screen(vb, content, room.label);
        let width = room.area.sqrt() * scale;
        if width > 60.0 {
            p.text(
                at,
                Align2::CENTER_CENTER,
                &room.name,
                FontId::proportional(13.0),
                theme.text.gamma_multiply(0.75),
            );
        }
    }
}

/// A soft glow around a circle of radius `r0`: `color` at its edge, fading
/// out by `r1`, the middle ring a third of it so it eases out like a blur.
pub fn glow(at: Pos2, r0: f32, r1: f32, color: Color32) -> Mesh {
    const N: u32 = 48;
    let rings = [
        (r0, color),
        (r0 + (r1 - r0) * 0.4, color.gamma_multiply(0.35)),
        (r1, Color32::TRANSPARENT),
    ];
    let mut mesh = Mesh::default();
    for (r, c) in rings {
        for i in 0..N {
            let a = i as f32 / N as f32 * std::f32::consts::TAU;
            mesh.colored_vertex(at + vec2(a.cos(), a.sin()) * r, c);
        }
    }
    for ring in 0..2 {
        for i in 0..N {
            let j = (i + 1) % N;
            let (a, b) = (ring * N + i, ring * N + j);
            let (c, d) = (a + N, b + N);
            mesh.add_triangle(a, b, c);
            mesh.add_triangle(b, d, c);
        }
    }
    mesh
}

/// A device marker: a glow and a ring in the colour of what is going on
/// (none when all is calm), its picture or icon, and its name.
#[allow(clippy::too_many_arguments)]
pub fn draw_marker(
    ui: &Ui,
    at: Pos2,
    state: &HomeState,
    id: &str,
    theme: &Theme,
    photos: &Photos,
    selected: bool,
    t: f64,
    with_label: bool,
) {
    let Some(d) = state.device(id) else {
        return;
    };
    let status = state.status(d);
    let tone = state.tone(d);
    let color = theme.tone(tone);
    let p = ui.painter();
    match tone {
        Tone::Calm => {}
        // An alarm beats, as on the web; only then does the map repaint
        // without being touched.
        Tone::Danger => {
            let beat = ((t * std::f64::consts::TAU / PULSE_S).sin() * 0.5 + 0.5) as f32;
            p.add(glow(
                at,
                MARKER_R,
                MARKER_R + GLOW * (0.75 + 0.5 * beat),
                color.gamma_multiply(0.4 + 0.4 * beat),
            ));
            ui.ctx()
                .request_repaint_after(std::time::Duration::from_millis(50));
        }
        Tone::Offline => {
            p.add(glow(
                at,
                MARKER_R,
                MARKER_R + GLOW * 0.6,
                color.gamma_multiply(0.5),
            ));
        }
        Tone::On | Tone::Warning | Tone::Info => {
            p.add(glow(
                at,
                MARKER_R,
                MARKER_R + GLOW,
                color.gamma_multiply(0.6),
            ));
        }
    }
    p.circle_filled(at, MARKER_R, theme.surface);
    p.circle_stroke(
        at,
        MARKER_R,
        Stroke::new(
            if selected { 3.5 } else { 2.0 },
            if selected { theme.text } else { color },
        ),
    );
    let unlocked = super::panel::flavor(d) == super::panel::Flavor::Lock && status == Status::Off;
    let icon_color = if status == Status::Offline {
        theme.muted
    } else {
        color
    };
    match photo_for(d, unlocked, photos) {
        // The model's picture, cropped round inside the status ring.
        Some(texture) => {
            let r = MARKER_R - 2.5;
            let tint = if status == Status::Offline {
                Color32::from_gray(110)
            } else {
                Color32::WHITE
            };
            egui::Image::from_texture(egui::load::SizedTexture::from_handle(texture))
                .corner_radius(r as u8)
                .tint(tint)
                .paint_at(ui, Rect::from_center_size(at, vec2(r * 2.0, r * 2.0)));
        }
        None => icons::device(
            p,
            &d.kind,
            at,
            MARKER_R * 0.62,
            icon_color,
            unlocked || tone == Tone::Warning,
        ),
    }
    if state.is_pending(id) {
        icons::pending(p, at, MARKER_R + 4.0, t, theme.text);
    }
    if !with_label {
        return;
    }
    // Only the name: what is going on is the glow's colour.
    let galley = p.layout_no_wrap(d.name.clone(), FontId::proportional(12.0), theme.text);
    let size = galley.size();
    let top = at + vec2(-size.x / 2.0, MARKER_R + 4.0);
    p.rect_filled(
        Rect::from_min_size(top - vec2(4.0, 1.0), size + vec2(8.0, 2.0)),
        4.0,
        theme.background.gamma_multiply(0.75),
    );
    p.galley(top, galley, theme.text);
}

/// The picture a marker shows, if any. An unlocked lock shows its open
/// padlock instead: its ring alone reads as any device that is off.
fn photo_for<'a>(
    d: &crate::contract::Device,
    unlocked: bool,
    photos: &'a Photos,
) -> Option<&'a egui::TextureHandle> {
    if unlocked {
        return None;
    }
    photos.get(d.image.as_ref()?)
}

/// Where each device's marker was drawn this frame (screen points): the
/// anchor of its popover.
pub type Drawn = Vec<(String, Pos2)>;

/// A device as a card: marker, name, and its state in words or its value;
/// true when tapped, and where its marker is.
#[allow(clippy::too_many_arguments)]
fn device_card(
    ui: &mut Ui,
    state: &HomeState,
    id: &str,
    theme: &Theme,
    i18n: &I18n,
    photos: &Photos,
    selected: bool,
    t: f64,
) -> (bool, Pos2) {
    let (rect, resp) = ui.allocate_exact_size(vec2(184.0, 56.0), Sense::click());
    let at = rect.left_center() + vec2(26.0, 0.0);
    draw_marker(ui, at, state, id, theme, photos, selected, t, false);
    if let Some(d) = state.device(id) {
        // "Abierto", "Encendido · 12 W", "21.4 °C".
        let word = super::panel::state_word(i18n, state, d);
        let color = word.as_ref().map_or(theme.muted, |(_, tone)| {
            super::panel::word_color(theme, *tone)
        });
        let chip = match (word.map(|(w, _)| w), state.chip(d)) {
            (Some(w), Some(c)) => Some(format!("{w} · {c}")),
            (w, c) => w.or(c),
        };
        // The name alone sits in the middle; with a value, above it.
        let name_y = if chip.is_some() { -8.0 } else { 0.0 };
        ui.painter().text(
            at + vec2(24.0, name_y),
            Align2::LEFT_CENTER,
            short(&d.name, 20),
            FontId::proportional(13.0),
            theme.text,
        );
        if let Some(chip) = chip {
            ui.painter().text(
                at + vec2(24.0, 9.0),
                Align2::LEFT_CENTER,
                chip,
                FontId::proportional(12.0),
                color,
            );
        }
    }
    (resp.clicked(), at)
}

/// At most `max` characters, with "…" when cut.
fn short(name: &str, max: usize) -> String {
    if name.chars().count() <= max {
        return name.to_string();
    }
    let mut s: String = name.chars().take(max - 1).collect();
    s.push('…');
    s
}

/// Where each placed device is drawn, by plan mode.
fn placed(state: &HomeState, content: Rect, layout: Option<&PlanShapes>) -> Vec<(String, Pos2)> {
    match layout {
        Some(shapes) => shapes
            .devices
            .iter()
            .filter(|pd| state.device(&pd.device_id).is_some())
            .map(|pd| {
                (
                    pd.device_id.clone(),
                    to_screen(&shapes.view_box, content, pd.at),
                )
            })
            .collect(),
        None => state
            .devices()
            .iter()
            .filter_map(|d| {
                let p = d.pos2d?;
                Some((
                    d.id.clone(),
                    content.min
                        + vec2(
                            p.x / 100.0 * content.width(),
                            p.y / 100.0 * content.height(),
                        ),
                ))
            })
            .collect(),
    }
}

pub(crate) fn round_button(
    ui: &mut Ui,
    center: Pos2,
    theme: &Theme,
    draw: impl FnOnce(&egui::Painter, Pos2),
) -> bool {
    let rect = Rect::from_center_size(center, Vec2::splat(46.0));
    let resp = ui.interact(
        rect,
        ui.auto_id_with(("plan-button", center.x as i32, center.y as i32)),
        Sense::click(),
    );
    let fill = if resp.is_pointer_button_down_on() {
        theme.accent
    } else {
        theme.surface
    };
    ui.painter()
        .circle_filled(center, 23.0, fill.gamma_multiply(0.92));
    draw(ui.painter(), center);
    resp.clicked()
}

#[allow(clippy::too_many_arguments)]
pub fn show(
    ui: &mut Ui,
    view: &mut PlanView,
    state: &HomeState,
    image: Option<&PlanImage>,
    theme: &Theme,
    photos: &Photos,
    i18n: &I18n,
    names: &mut Names,
    selected: Option<&str>,
    t: f64,
) -> (PlanAction, Drawn) {
    let plan = &state.snapshot.plan;
    names.at = None;
    let mut drawn = Drawn::new();
    let use_image = image.is_some()
        && (plan.preferred == crate::contract::PlanKind::Image || plan.levels.is_empty());
    let layout = if use_image {
        None
    } else {
        plan.levels
            .get(view.level.min(plan.levels.len().saturating_sub(1)))
    };
    let full = ui.available_rect_before_wrap();

    // The devices not on this plan go in a strip at the bottom.
    let on_plan: std::collections::HashSet<String> = match layout {
        Some(l) => l
            .shapes
            .devices
            .iter()
            .map(|d| d.device_id.clone())
            .collect(),
        None if use_image => state
            .devices()
            .iter()
            .filter(|d| d.pos2d.is_some())
            .map(|d| d.id.clone())
            .collect(),
        None => Default::default(),
    };
    let off_plan: Vec<&str> = state
        .devices()
        .iter()
        .filter(|d| !on_plan.contains(&d.id))
        .filter(|d| {
            layout.is_none()
                || !plan
                    .levels
                    .iter()
                    .any(|l| l.shapes.devices.iter().any(|p| p.device_id == d.id))
        })
        .map(|d| d.id.as_str())
        .collect();
    let strip_h = if off_plan.is_empty() { 0.0 } else { 64.0 };
    let area = Rect::from_min_max(full.min, pos2(full.max.x, full.max.y - strip_h));

    // No plan at all: every device in a grid, so each one can be reached.
    if !use_image && layout.is_none() {
        let mut action = PlanAction::None;
        // Under the cards: a tap between them closes the popover.
        if ui
            .interact(full, ui.auto_id_with("grid-bg"), Sense::click())
            .clicked()
        {
            action = PlanAction::Deselect;
        }
        let mut child = ui.new_child(egui::UiBuilder::new().max_rect(full.shrink(12.0)));
        child.label(
            egui::RichText::new(i18n.t("plan.none"))
                .color(theme.muted)
                .size(15.0),
        );
        child.add_space(6.0);
        egui::ScrollArea::vertical()
            .scroll_source(egui::scroll_area::ScrollSource::ALL)
            .id_salt("no-plan")
            .show(&mut child, |ui| {
                ui.horizontal_wrapped(|ui| {
                    for d in state.devices() {
                        let (tapped, at) = device_card(
                            ui,
                            state,
                            &d.id,
                            theme,
                            i18n,
                            photos,
                            selected == Some(d.id.as_str()),
                            t,
                        );
                        if ui.clip_rect().contains(at) {
                            drawn.push((d.id.clone(), at));
                        }
                        if tapped {
                            action = PlanAction::Select(d.id.clone());
                        }
                    }
                });
            });
        return (action, drawn);
    }

    let aspect = match (use_image, layout) {
        (true, _) => image.map_or(1.0, |i| i.size.x / i.size.y.max(1.0)),
        (false, Some(l)) => l.shapes.view_box.width / l.shapes.view_box.height.max(1e-6),
        _ => 1.0,
    };
    let content = place(area, aspect, view);
    let bg = ui.interact(area, ui.auto_id_with("plan-area"), Sense::click_and_drag());
    if bg.dragged() && view.zoom > 1.0 {
        view.pan += bg.drag_delta();
        let limit = (content.size() - area.size()).max(Vec2::ZERO) / 2.0 + area.size() * 0.25;
        view.pan = view.pan.clamp(-limit, limit);
    }

    let clip = ui.painter().with_clip_rect(area);
    if use_image {
        if let Some(img) = image {
            clip.image(
                img.texture.id(),
                content,
                Rect::from_min_max(pos2(0.0, 0.0), pos2(1.0, 1.0)),
                Color32::WHITE,
            );
        }
    } else if let Some(l) = layout {
        let mut sub = ui.new_child(egui::UiBuilder::new().max_rect(area));
        sub.set_clip_rect(area);
        draw_layout(&sub, &l.shapes, content, theme);
    }

    let markers = if use_image || layout.is_some() {
        placed(state, content, layout.map(|l| &l.shapes))
    } else {
        Vec::new()
    };
    {
        let mut sub = ui.new_child(egui::UiBuilder::new().max_rect(area));
        sub.set_clip_rect(area);
        for (id, at) in &markers {
            if area.contains(*at) {
                drawn.push((id.clone(), *at));
            }
            draw_marker(
                &sub,
                *at,
                state,
                id,
                theme,
                photos,
                selected == Some(id.as_str()),
                t,
                names.on,
            );
        }
    }

    let mut action = PlanAction::None;
    if bg.clicked()
        && let Some(pointer) = bg.interact_pointer_pos()
    {
        let hit = markers
            .iter()
            .map(|(id, at)| (id, at.distance(pointer)))
            .filter(|(_, dist)| *dist <= HIT_R)
            .min_by(|a, b| a.1.total_cmp(&b.1));
        let now = ui.input(|i| i.time);
        let double = view
            .last_tap
            .is_some_and(|(when, at)| now - when < DOUBLE_TAP_S && at.distance(pointer) < 40.0);
        view.last_tap = Some((now, pointer));
        action = match hit {
            Some((id, _)) => PlanAction::Select(id.clone()),
            None if double => {
                if view.zoom >= MAX_ZOOM {
                    view.fit();
                } else {
                    view.zoom_at(2.0, pointer, area);
                }
                PlanAction::None
            }
            None => PlanAction::Deselect,
        };
    }

    // Zoom buttons, bottom right; level picker, top left.
    let c = theme.text;
    let base = pos2(area.right() - 34.0, area.bottom() - 34.0);
    if round_button(ui, base - vec2(0.0, 112.0), theme, |p, at| {
        icons::plus(p, at, 9.0, c)
    }) {
        view.zoom_at(1.6, area.center(), area);
    }
    if round_button(ui, base - vec2(0.0, 56.0), theme, |p, at| {
        icons::minus(p, at, 9.0, c)
    }) {
        view.zoom_at(1.0 / 1.6, area.center(), area);
    }
    if round_button(ui, base, theme, |p, at| icons::fit(p, at, 8.0, c)) {
        view.fit();
    }
    if !markers.is_empty() {
        names.button(ui, base - vec2(0.0, 168.0), theme);
    }
    if !use_image && plan.levels.len() > 1 {
        let mut x = area.left() + 10.0;
        for (i, l) in plan.levels.iter().enumerate() {
            let galley =
                ui.painter()
                    .layout_no_wrap(l.name.clone(), FontId::proportional(14.0), theme.text);
            let rect =
                Rect::from_min_size(pos2(x, area.top() + 10.0), galley.size() + vec2(24.0, 18.0));
            let resp = ui.interact(rect, ui.auto_id_with(("level", i)), Sense::click());
            let fill = if view.level == i {
                theme.accent
            } else {
                theme.surface
            };
            ui.painter().rect_filled(rect, 8.0, fill);
            ui.painter()
                .galley(rect.min + vec2(12.0, 9.0), galley, theme.text);
            if resp.clicked() {
                view.level = i;
                view.fit();
            }
            x = rect.right() + 8.0;
        }
    }

    // The strip of devices not on the plan: dragged sideways when long.
    if !off_plan.is_empty() {
        let strip = Rect::from_min_max(pos2(full.min.x, area.max.y), full.max);
        ui.painter().rect_filled(strip, 0.0, theme.surface);
        // Under the cards: a tap between them closes the popover.
        if ui
            .interact(strip, ui.auto_id_with("strip-bg"), Sense::click())
            .clicked()
        {
            action = PlanAction::Deselect;
        }
        let mut child = ui.new_child(
            egui::UiBuilder::new()
                .max_rect(strip.shrink2(vec2(6.0, 4.0)))
                .layout(egui::Layout::left_to_right(egui::Align::Center)),
        );
        egui::ScrollArea::horizontal()
            .scroll_source(egui::scroll_area::ScrollSource::ALL)
            .id_salt("off-plan")
            .show(&mut child, |ui| {
                ui.horizontal(|ui| {
                    for id in &off_plan {
                        let (tapped, at) = device_card(
                            ui,
                            state,
                            id,
                            theme,
                            i18n,
                            photos,
                            selected == Some(*id),
                            t,
                        );
                        if ui.clip_rect().contains(at) {
                            drawn.push((id.to_string(), at));
                        }
                        if tapped {
                            action = PlanAction::Select(id.to_string());
                        }
                    }
                });
            });
    }
    (action, drawn)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_unlocked_lock_shows_its_open_padlock_not_its_picture() {
        let path = format!(
            "{}/contract/fixtures/snapshot.v1.json",
            env!("CARGO_MANIFEST_DIR")
        );
        let snap: crate::contract::Snapshot =
            serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let mut lock = snap.devices[1].clone();
        let url = "https://www.zigbee2mqtt.io/images/devices/X.png".to_string();
        lock.image = Some(url.clone());
        let ctx = egui::Context::default();
        let mut photos = Photos::new();
        photos.insert(
            url,
            ctx.load_texture("t", egui::ColorImage::example(), Default::default()),
        );
        assert!(photo_for(&lock, false, &photos).is_some());
        assert!(photo_for(&lock, true, &photos).is_none());
        lock.image = None;
        assert!(photo_for(&lock, false, &photos).is_none());
    }

    #[test]
    fn long_names_are_cut_with_an_ellipsis() {
        assert_eq!(short("Salón", 20), "Salón");
        assert_eq!(short("Lámpara del dormitorio principal", 10), "Lámpara d…");
        assert_eq!(short("Lámpara d…", 10).chars().count(), 10);
    }

    #[test]
    fn content_is_fitted_with_its_aspect_and_zoomed_around_the_centre() {
        let area = Rect::from_min_size(Pos2::ZERO, vec2(800.0, 400.0));
        let mut view = PlanView::default();
        let c = place(area, 1.0, &view);
        assert_eq!(c.size(), vec2(400.0, 400.0));
        assert_eq!(c.center(), area.center());
        view.zoom = 2.0;
        assert_eq!(place(area, 1.0, &view).size(), vec2(800.0, 800.0));
    }

    #[test]
    fn layout_points_map_through_the_view_box() {
        let vb = ViewBox {
            x: -1.0,
            y: -1.0,
            width: 10.0,
            height: 5.0,
        };
        let content = Rect::from_min_size(pos2(100.0, 50.0), vec2(200.0, 100.0));
        assert_eq!(to_screen(&vb, content, [-1.0, -1.0]), pos2(100.0, 50.0));
        assert_eq!(to_screen(&vb, content, [9.0, 4.0]), pos2(300.0, 150.0));
    }

    #[test]
    fn zooming_keeps_the_point_under_the_finger() {
        let area = Rect::from_min_size(Pos2::ZERO, vec2(400.0, 400.0));
        let mut view = PlanView::default();
        view.fit();
        let finger = pos2(300.0, 200.0);
        let before = place(area, 1.0, &view);
        let rel = (finger - before.min) / before.size();
        view.zoom_at(2.0, finger, area);
        let after = place(area, 1.0, &view);
        let again = after.min + rel * after.size();
        assert!(again.distance(finger) < 0.01, "{again:?}");
    }

    #[test]
    fn concave_rooms_are_filled() {
        let l = [
            pos2(0.0, 0.0),
            pos2(4.0, 0.0),
            pos2(4.0, 1.0),
            pos2(1.0, 1.0),
            pos2(1.0, 4.0),
            pos2(0.0, 4.0),
        ];
        let Some(Shape::Mesh(mesh)) = fill_polygon(&l, Color32::WHITE) else {
            panic!("no mesh");
        };
        assert_eq!(mesh.indices.len(), 4 * 3);
        assert!(fill_polygon(&l[..2], Color32::WHITE).is_none());
    }
}
