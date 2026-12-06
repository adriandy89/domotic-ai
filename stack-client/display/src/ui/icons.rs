//! Icons drawn with the painter (egui's fonts have no device glyphs):
//! one per device kind, plus the power and zoom buttons.

use egui::{Color32, Painter, Pos2, Shape, Stroke, pos2, vec2};
use std::f32::consts::{PI, TAU};

fn arc(c: Pos2, r: f32, from: f32, to: f32, n: usize) -> Vec<Pos2> {
    (0..=n)
        .map(|i| {
            let a = from + (to - from) * i as f32 / n as f32;
            c + vec2(a.cos(), a.sin()) * r
        })
        .collect()
}

/// ⏻: a ring open at the top and a bar through the gap.
pub fn power(p: &Painter, c: Pos2, r: f32, color: Color32) {
    let s = Stroke::new(r * 0.22, color);
    // -90° is up on screen: leave ±30° around it open.
    p.add(Shape::line(
        arc(c, r, (-60f32).to_radians(), (240f32).to_radians(), 24),
        s,
    ));
    p.line_segment([c + vec2(0.0, -r * 1.15), c + vec2(0.0, -r * 0.1)], s);
}

pub fn plus(p: &Painter, c: Pos2, r: f32, color: Color32) {
    let s = Stroke::new(r * 0.25, color);
    p.line_segment([c - vec2(r, 0.0), c + vec2(r, 0.0)], s);
    p.line_segment([c - vec2(0.0, r), c + vec2(0.0, r)], s);
}

pub fn minus(p: &Painter, c: Pos2, r: f32, color: Color32) {
    p.line_segment(
        [c - vec2(r, 0.0), c + vec2(r, 0.0)],
        Stroke::new(r * 0.25, color),
    );
}

/// "Aa": the devices' names; struck through when they are hidden.
pub fn names(p: &Painter, c: Pos2, r: f32, color: Color32, shown: bool) {
    p.text(
        c,
        egui::Align2::CENTER_CENTER,
        "Aa",
        egui::FontId::proportional(r * 1.6),
        color,
    );
    if !shown {
        let s = Stroke::new(r * 0.22, color);
        p.line_segment([c + vec2(-r, r), c + vec2(r, -r)], s);
    }
}

/// A lens: two stacked layers, the top one filled with the lens's colour
/// when one is on.
pub fn lens(p: &Painter, c: Pos2, r: f32, color: Color32, on: Option<Color32>) {
    let s = Stroke::new(r * 0.2, color);
    let layer = |dy: f32| {
        vec![
            c + vec2(0.0, dy - r * 0.55),
            c + vec2(r, dy),
            c + vec2(0.0, dy + r * 0.55),
            c + vec2(-r, dy),
        ]
    };
    p.add(Shape::line(
        vec![
            c + vec2(-r, r * 0.3),
            c + vec2(0.0, r * 0.85),
            c + vec2(r, r * 0.3),
        ],
        s,
    ));
    if let Some(fill) = on {
        p.add(Shape::convex_polygon(layer(-r * 0.25), fill, s));
    } else {
        p.add(Shape::closed_line(layer(-r * 0.25), s));
    }
}

/// ⤢: four corners, for "fit".
pub fn fit(p: &Painter, c: Pos2, r: f32, color: Color32) {
    let s = Stroke::new(r * 0.2, color);
    for (sx, sy) in [(-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)] {
        let corner = c + vec2(sx * r, sy * r);
        p.line_segment([corner, corner - vec2(sx * r * 0.6, 0.0)], s);
        p.line_segment([corner, corner - vec2(0.0, sy * r * 0.6)], s);
    }
}

fn bulb(p: &Painter, c: Pos2, r: f32, color: Color32, s: Stroke) {
    p.circle_stroke(c - vec2(0.0, r * 0.2), r * 0.55, s);
    p.line_segment(
        [c + vec2(-r * 0.25, r * 0.55), c + vec2(r * 0.25, r * 0.55)],
        s,
    );
    p.line_segment(
        [c + vec2(-r * 0.18, r * 0.8), c + vec2(r * 0.18, r * 0.8)],
        s,
    );
    let _ = color;
}

fn padlock(p: &Painter, c: Pos2, r: f32, s: Stroke, open: bool) {
    let body = egui::Rect::from_center_size(c + vec2(0.0, r * 0.25), vec2(r * 1.3, r * 0.95));
    p.rect_stroke(body, 2.0, s, egui::StrokeKind::Middle);
    let shackle_c = c - vec2(0.0, r * 0.25);
    let (from, to) = if open { (PI, TAU - 0.5) } else { (PI, TAU) };
    p.add(Shape::line(arc(shackle_c, r * 0.42, from, to, 12), s));
    if !open {
        p.line_segment(
            [
                shackle_c + vec2(r * 0.42, 0.0),
                shackle_c + vec2(r * 0.42, r * 0.2),
            ],
            s,
        );
    }
    p.line_segment(
        [
            shackle_c - vec2(r * 0.42, 0.0),
            shackle_c + vec2(-r * 0.42, r * 0.2),
        ],
        s,
    );
}

fn thermometer(p: &Painter, c: Pos2, r: f32, s: Stroke) {
    p.circle_stroke(c + vec2(0.0, r * 0.5), r * 0.3, s);
    p.line_segment(
        [
            c + vec2(-r * 0.15, r * 0.25),
            c + vec2(-r * 0.15, -r * 0.75),
        ],
        s,
    );
    p.line_segment(
        [c + vec2(r * 0.15, r * 0.25), c + vec2(r * 0.15, -r * 0.75)],
        s,
    );
    p.add(Shape::line(
        arc(c - vec2(0.0, r * 0.75), r * 0.15, PI, TAU, 6),
        s,
    ));
}

fn plug(p: &Painter, c: Pos2, r: f32, s: Stroke) {
    let body = egui::Rect::from_center_size(c + vec2(0.0, r * 0.15), vec2(r * 1.1, r * 0.8));
    p.rect_stroke(body, 3.0, s, egui::StrokeKind::Middle);
    p.line_segment(
        [
            c + vec2(-r * 0.25, -r * 0.25),
            c + vec2(-r * 0.25, -r * 0.75),
        ],
        s,
    );
    p.line_segment(
        [c + vec2(r * 0.25, -r * 0.25), c + vec2(r * 0.25, -r * 0.75)],
        s,
    );
    p.line_segment([c + vec2(0.0, r * 0.55), c + vec2(0.0, r * 0.9)], s);
}

fn blinds(p: &Painter, c: Pos2, r: f32, s: Stroke) {
    let frame = egui::Rect::from_center_size(c, vec2(r * 1.4, r * 1.5));
    p.rect_stroke(frame, 1.0, s, egui::StrokeKind::Middle);
    for i in 1..4 {
        let y = frame.top() + frame.height() * i as f32 / 4.0;
        p.line_segment([pos2(frame.left(), y), pos2(frame.right(), y)], s);
    }
}

fn flame(p: &Painter, c: Pos2, r: f32, s: Stroke) {
    let pts = vec![
        c + vec2(0.0, -r * 0.9),
        c + vec2(r * 0.55, -r * 0.1),
        c + vec2(r * 0.45, r * 0.55),
        c + vec2(0.0, r * 0.85),
        c + vec2(-r * 0.45, r * 0.55),
        c + vec2(-r * 0.55, -r * 0.1),
    ];
    p.add(Shape::closed_line(pts, s));
}

fn speaker(p: &Painter, c: Pos2, r: f32, s: Stroke) {
    let pts = vec![
        c + vec2(-r * 0.7, -r * 0.3),
        c + vec2(-r * 0.3, -r * 0.3),
        c + vec2(r * 0.15, -r * 0.75),
        c + vec2(r * 0.15, r * 0.75),
        c + vec2(-r * 0.3, r * 0.3),
        c + vec2(-r * 0.7, r * 0.3),
    ];
    p.add(Shape::closed_line(pts, s));
    p.add(Shape::line(
        arc(c + vec2(r * 0.15, 0.0), r * 0.5, -0.8, 0.8, 8),
        s,
    ));
}

fn dot(p: &Painter, c: Pos2, r: f32, color: Color32) {
    p.circle_filled(c, r * 0.35, color);
}

/// A door in its frame: ajar when `open`, else shut with its knob.
fn door(p: &Painter, c: Pos2, r: f32, color: Color32, s: Stroke, open: bool) {
    let frame = egui::Rect::from_center_size(c, vec2(r, r * 1.7));
    p.rect_stroke(frame, 1.0, s, egui::StrokeKind::Middle);
    if open {
        let at = |x: f32, y: f32| c + vec2(x * r, y * r);
        p.add(Shape::closed_line(
            vec![
                at(-0.5, -0.85),
                at(0.1, -0.62),
                at(0.1, 0.98),
                at(-0.5, 0.85),
            ],
            s,
        ));
    } else {
        p.circle_filled(c + vec2(r * 0.26, r * 0.05), r * 0.1, color);
    }
}

/// Motion: a dot and the waves it sends out.
fn waves(p: &Painter, c: Pos2, r: f32, color: Color32, s: Stroke) {
    let from = c - vec2(r * 0.45, 0.0);
    p.circle_filled(from, r * 0.17, color);
    for k in [0.55, 0.95] {
        p.add(Shape::line(
            arc(from, r * k, (-45f32).to_radians(), 45f32.to_radians(), 10),
            s,
        ));
    }
}

/// A leak: a drop of water.
fn drop(p: &Painter, c: Pos2, r: f32, s: Stroke) {
    let mut pts = vec![c + vec2(0.0, -r * 0.85)];
    pts.extend(arc(
        c + vec2(0.0, r * 0.25),
        r * 0.5,
        (-20f32).to_radians(),
        200f32.to_radians(),
        14,
    ));
    p.add(Shape::closed_line(pts, s));
}

/// The icon of a device `kind`. `open` draws an unlocked lock's open
/// padlock, an open door's ajar door.
pub fn device(p: &Painter, kind: &str, c: Pos2, r: f32, color: Color32, open: bool) {
    let s = Stroke::new((r * 0.16).max(1.2), color);
    match kind {
        "light" => bulb(p, c, r, color, s),
        "lock" => padlock(p, c, r, s, open),
        "sensor" | "thermostat_sensor" => thermometer(p, c, r, s),
        "switch" | "plug" | "outlet" => plug(p, c, r, s),
        "cover" | "blind" | "curtain" => blinds(p, c, r, s),
        "climate" | "thermostat" | "heater" | "smoke" => flame(p, c, r, s),
        "media" | "media_player" | "tv" | "speaker" => speaker(p, c, r, s),
        "contact" => door(p, c, r, color, s, open),
        "motion" => waves(p, c, r, color, s),
        "leak" => drop(p, c, r, s),
        _ => dot(p, c, r, color),
    }
}

/// A rotating arc around a marker while its command is on its way.
pub fn pending(p: &Painter, c: Pos2, r: f32, t: f64, color: Color32) {
    let start = (t * 4.0) as f32 % TAU;
    p.add(Shape::line(
        arc(c, r, start, start + 1.8, 12),
        Stroke::new(2.5, color),
    ));
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What `draw` paints: its shapes, flattened.
    fn shapes(draw: impl Fn(&Painter)) -> Vec<Shape> {
        let ctx = egui::Context::default();
        let mut out = ctx.run_ui(Default::default(), |ui| draw(ui.painter()));
        out.textures_delta.clear();
        fn flat(s: Shape, out: &mut Vec<Shape>) {
            match s {
                Shape::Vec(v) => v.into_iter().for_each(|s| flat(s, out)),
                s => out.push(s),
            }
        }
        let mut v = Vec::new();
        out.shapes.into_iter().for_each(|c| flat(c.shape, &mut v));
        v
    }

    #[test]
    fn sensors_have_drawn_icons_not_a_dot_nor_a_glyph() {
        let c = pos2(50.0, 50.0);
        let dot = shapes(|p| device(p, "something-new", c, 10.0, Color32::WHITE, false));
        for kind in ["contact", "motion", "leak", "smoke"] {
            let drawn = shapes(|p| device(p, kind, c, 10.0, Color32::WHITE, false));
            assert!(!drawn.is_empty());
            assert_ne!(
                format!("{drawn:?}"),
                format!("{dot:?}"),
                "{kind} has its own icon"
            );
            assert!(!drawn.iter().any(|s| matches!(s, Shape::Text(_))), "{kind}");
        }
        // An open door is drawn otherwise than a shut one.
        let shut = shapes(|p| device(p, "contact", c, 10.0, Color32::WHITE, false));
        let ajar = shapes(|p| device(p, "contact", c, 10.0, Color32::WHITE, true));
        assert_ne!(format!("{shut:?}"), format!("{ajar:?}"));
    }
}
