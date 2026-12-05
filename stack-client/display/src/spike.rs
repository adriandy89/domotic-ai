//! F0 spike: proves the stack on the real Pi before the app is built.
//! Plan/3D tabs, tappable markers, a 3D load, screen off and wake on
//! touch, with FPS, CPU and RSS on screen and in the log.
//!
//! `SPIKE_AUTOPILOT=1` runs a fixed script (no one at the screen):
//! screenshots, FPS of the plan and of a light and a heavy 3D scene, the
//! screen off and on, the idle CPU, then a one-line summary.

use crate::cube::Cube;
use crate::kms::{OffMethod, Screen};
use crate::touch::{self, Orientation, Touch};
use anyhow::{Context, Result};
use egui::{Color32, Pos2, Rect, Sense, Stroke, Vec2, ViewportId, pos2, vec2};
use glow::HasContext;
use std::path::PathBuf;
use std::sync::mpsc::{self, RecvTimeoutError};
use std::time::{Duration, Instant};

/// Points per pixel: bigger widgets for fingers on an 800x600 screen.
const SCALE: f32 = 1.35;

enum Msg {
    Touch(Touch),
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Tab {
    Plan,
    Scene,
}

struct Marker {
    name: &'static str,
    at: Pos2, // 0..1 of the plan
    on: bool,
}

/// Process counters from /proc (no dependency).
fn rss_kb() -> u64 {
    std::fs::read_to_string("/proc/self/statm")
        .ok()
        .and_then(|s| s.split_whitespace().nth(1)?.parse::<u64>().ok())
        .map_or(0, |pages| pages * 4)
}

fn cpu_ticks() -> u64 {
    std::fs::read_to_string("/proc/self/stat")
        .ok()
        .and_then(|s| {
            let rest = &s[s.rfind(')')? + 2..];
            let f: Vec<&str> = rest.split_whitespace().collect();
            Some(f.get(11)?.parse::<u64>().ok()? + f.get(12)?.parse::<u64>().ok()?)
        })
        .unwrap_or(0)
}

fn sysfs_dpms() -> String {
    let Ok(dir) = std::fs::read_dir("/sys/class/drm") else {
        return "?".into();
    };
    dir.flatten()
        .filter_map(|e| {
            let p = e.path();
            let status = std::fs::read_to_string(p.join("status")).ok()?;
            (status.trim() == "connected")
                .then(|| std::fs::read_to_string(p.join("dpms")).ok())
                .flatten()
                .map(|d| d.trim().to_string())
        })
        .collect::<Vec<_>>()
        .join(",")
}

/// A measuring window: frames and CPU between `start` and `stop`.
#[derive(Default, Clone, Copy)]
struct Window {
    t0: Option<Instant>,
    frames: u32,
    cpu0: u64,
    work: Duration,
}

impl Window {
    fn start(&mut self) {
        *self = Self {
            t0: Some(Instant::now()),
            cpu0: cpu_ticks(),
            ..Self::default()
        };
    }
    fn frame(&mut self, work: Duration) {
        if self.t0.is_some() {
            self.frames += 1;
            self.work += work;
        }
    }
    /// (fps, average CPU ms of our own work per frame, CPU % of one core)
    fn result(&self) -> (f32, f32, f32) {
        let Some(t0) = self.t0 else {
            return (0.0, 0.0, 0.0);
        };
        let secs = t0.elapsed().as_secs_f32().max(0.001);
        let ticks = cpu_ticks().saturating_sub(self.cpu0) as f32; // 100 Hz
        let ms = if self.frames > 0 {
            self.work.as_secs_f32() * 1000.0 / self.frames as f32
        } else {
            0.0
        };
        (self.frames as f32 / secs, ms, ticks / secs)
    }
}

struct Spike {
    tab: Tab,
    markers: Vec<Marker>,
    selected: Option<usize>,
    brightness: f32,
    spinning: bool,
    instances: u32,
    yaw: f32,
    pitch: f32,
    taps: u32,
    last_touch: Option<(f32, f32)>,
    fps: f32,
    frame_ms: f32,
    off_requested: bool,
}

impl Spike {
    fn new() -> Self {
        let m = |name, x, y, on| Marker {
            name,
            at: pos2(x, y),
            on,
        };
        Self {
            tab: Tab::Plan,
            markers: vec![
                m("Salón", 0.22, 0.30, true),
                m("Cocina", 0.70, 0.25, false),
                m("Pasillo", 0.48, 0.55, false),
                m("Dormitorio", 0.25, 0.78, true),
                m("Baño", 0.75, 0.75, false),
                m("Puerta", 0.48, 0.92, false),
            ],
            selected: None,
            brightness: 60.0,
            spinning: false,
            instances: 1,
            yaw: 0.6,
            pitch: 0.4,
            taps: 0,
            last_touch: None,
            fps: 0.0,
            frame_ms: 0.0,
            off_requested: false,
        }
    }

    fn ui(&mut self, root: &mut egui::Ui, info: &str) {
        egui::Panel::top("tabs").show(root, |ui| {
            ui.horizontal(|ui| {
                ui.selectable_value(&mut self.tab, Tab::Plan, "  Plano  ");
                ui.selectable_value(&mut self.tab, Tab::Scene, "  3D  ");
                ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                    if power_button(ui).clicked() {
                        self.off_requested = true;
                    }
                    ui.label(format!(
                        "{:.0} fps · {:.1} ms · {:.0} MB",
                        self.fps,
                        self.frame_ms,
                        rss_kb() as f32 / 1024.0
                    ));
                });
            });
        });
        egui::Panel::bottom("status").show(root, |ui| {
            ui.small(info);
            if let Some((x, y)) = self.last_touch {
                ui.small(format!(
                    "toques: {} · último: {:.2}, {:.2}",
                    self.taps, x, y
                ));
            }
        });
        match self.tab {
            Tab::Plan => {
                egui::CentralPanel::default_margins().show(root, |ui| self.plan(ui));
            }
            Tab::Scene => {
                egui::CentralPanel::no_frame().show(root, |ui| self.scene(ui));
            }
        }
    }

    fn plan(&mut self, ui: &mut egui::Ui) {
        let area = ui.available_rect_before_wrap();
        let p = ui.painter();
        let at = |x: f32, y: f32| area.min + vec2(x * area.width(), y * area.height());
        let room = |x0, y0, x1, y1, c| {
            p.rect_filled(Rect::from_two_pos(at(x0, y0), at(x1, y1)), 2.0, c);
        };
        room(0.02, 0.02, 0.46, 0.50, Color32::from_rgb(52, 60, 74));
        room(0.50, 0.02, 0.98, 0.45, Color32::from_rgb(64, 58, 50));
        room(0.02, 0.62, 0.46, 0.98, Color32::from_rgb(50, 62, 58));
        room(0.54, 0.58, 0.98, 0.98, Color32::from_rgb(48, 58, 70));
        room(0.02, 0.50, 0.98, 0.62, Color32::from_rgb(40, 44, 52));
        for (i, m) in self.markers.iter_mut().enumerate() {
            let c = at(m.at.x, m.at.y);
            let rect = Rect::from_center_size(c, Vec2::splat(44.0));
            let resp = ui.interact(rect, ui.scope_id().with(("marker", i)), Sense::click());
            if resp.clicked() {
                m.on = !m.on;
                self.selected = Some(i);
            }
            let fill = if m.on {
                Color32::from_rgb(250, 204, 21)
            } else {
                Color32::from_rgb(100, 116, 139)
            };
            let p = ui.painter();
            if m.on {
                p.circle_filled(c, 22.0, fill.gamma_multiply(0.25));
            }
            p.circle_filled(c, 14.0, fill);
            p.circle_stroke(c, 14.0, Stroke::new(2.0, Color32::WHITE));
            p.text(
                c + vec2(0.0, 24.0),
                egui::Align2::CENTER_TOP,
                m.name,
                egui::FontId::proportional(13.0),
                Color32::WHITE,
            );
        }
        if let Some(i) = self.selected {
            egui::Area::new(egui::Id::unique("display-quick"))
                .fixed_pos(area.right_top() + vec2(-230.0, 8.0))
                .show(ui.ctx(), |ui| {
                    egui::Frame::popup(ui.style()).show(ui, |ui| {
                        ui.set_width(210.0);
                        ui.heading(self.markers[i].name);
                        ui.checkbox(&mut self.markers[i].on, "Encendido");
                        ui.add(egui::Slider::new(&mut self.brightness, 0.0..=100.0).text("Brillo"));
                        if ui.button("Cerrar").clicked() {
                            self.selected = None;
                        }
                    });
                });
        }
    }

    fn scene(&mut self, ui: &mut egui::Ui) {
        let area = ui.available_rect_before_wrap();
        let resp = ui.interact(area, ui.scope_id().with("orbit"), Sense::drag());
        let d = resp.drag_delta();
        self.yaw += d.x * 0.01;
        self.pitch = (self.pitch + d.y * 0.01).clamp(-1.4, 1.4);
        egui::Area::new(egui::Id::unique("display-scene-tools"))
            .fixed_pos(area.left_top() + vec2(8.0, 8.0))
            .show(ui.ctx(), |ui| {
                egui::Frame::popup(ui.style()).show(ui, |ui| {
                    ui.horizontal(|ui| {
                        ui.toggle_value(&mut self.spinning, "Girar");
                        if ui.add_sized([40.0, 32.0], egui::Button::new("−")).clicked() {
                            self.instances = (self.instances / 4).max(1);
                        }
                        ui.label(format!("{} cubos", self.instances));
                        if ui.add_sized([40.0, 32.0], egui::Button::new("+")).clicked() {
                            self.instances = (self.instances * 4).min(1024);
                        }
                    });
                });
            });
    }
}

/// The power button, drawn (the default fonts have no ⏻ glyph).
fn power_button(ui: &mut egui::Ui) -> egui::Response {
    let resp = ui.add_sized([56.0, 36.0], egui::Button::new(""));
    let c = resp.rect.center();
    let stroke = Stroke::new(2.5, ui.visuals().strong_text_color());
    let r = 9.0;
    // A ring open at the top (-90° is up on screen), and a bar through the gap.
    let arc: Vec<Pos2> = (0..=24)
        .map(|i| {
            let a = (-60.0 + 300.0 * i as f32 / 24.0_f32).to_radians();
            c + vec2(a.cos(), a.sin()) * r
        })
        .collect();
    ui.painter().add(egui::Shape::line(arc, stroke));
    ui.painter()
        .line_segment([c + vec2(0.0, -r - 2.0), c + vec2(0.0, -1.0)], stroke);
    resp
}

fn save_ppm(gl: &glow::Context, size: (u32, u32), path: &PathBuf) -> Result<()> {
    let (w, h) = size;
    let mut rgba = vec![0u8; (w * h * 4) as usize];
    unsafe {
        gl.read_pixels(
            0,
            0,
            w as i32,
            h as i32,
            glow::RGBA,
            glow::UNSIGNED_BYTE,
            glow::PixelPackData::Slice(Some(&mut rgba)),
        );
    }
    let mut out = format!("P6\n{w} {h}\n255\n").into_bytes();
    for row in (0..h).rev() {
        for px in rgba[(row * w * 4) as usize..((row + 1) * w * 4) as usize].chunks(4) {
            out.extend_from_slice(&px[..3]);
        }
    }
    std::fs::write(path, out).with_context(|| format!("cannot write {}", path.display()))
}

fn env(key: &str) -> Option<String> {
    std::env::var(key).ok().filter(|v| !v.is_empty())
}

/// What the autopilot does at a given second.
#[derive(Debug, PartialEq)]
enum Step {
    None,
    Measure(&'static str),
    Shot(&'static str),
    Scene(u32),
    Off,
    On,
    Still,
    Quit,
}

fn autopilot(second: u32) -> Step {
    match second {
        2 => Step::Measure("plan"),
        4 => Step::Shot("plan"),
        5 => Step::Scene(1),
        6 => Step::Measure("3d-1"),
        9 => Step::Shot("3d-1"),
        10 => Step::Scene(64),
        11 => Step::Measure("3d-64"),
        14 => Step::Shot("3d-64"),
        15 => Step::Off,
        20 => Step::On,
        21 => Step::Still,
        22 => Step::Measure("idle"),
        27 => Step::Shot("after-wake"),
        28 => Step::Quit,
        _ => Step::None,
    }
}

pub fn run() -> Result<()> {
    let off = OffMethod::parse(env("SCREEN_OFF").as_deref().unwrap_or("dpms"))?;
    let mut screen = Screen::open(off, env("SCREEN_MODE").as_deref())?;
    let size = screen.size();
    let (tx, rx) = mpsc::channel::<Msg>();
    let touch_info = touch::spawn(
        env("TOUCH_DEVICE").map(PathBuf::from),
        Orientation::from_env(),
        tx,
        Msg::Touch,
    )
    .unwrap_or_else(|e| format!("sin táctil ({e:#})"));
    let gl = screen.gl().clone();
    let mut painter = egui_glow::Painter::new(gl.clone(), "", None, false)
        .map_err(|e| anyhow::anyhow!("egui painter: {e}"))?;
    let cube = Cube::new(&gl)?;
    let ctx = egui::Context::default();
    ctx.set_theme(egui::Theme::Dark);

    let info = format!(
        "{} · {}x{} · {} · táctil: {} · apagado: {:?}",
        screen.renderer, size.0, size.1, screen.output.name, touch_info, off
    );
    println!("spike: {info}");

    let auto = env("SPIKE_AUTOPILOT").is_some();
    let quit_after = env("SPIKE_SECONDS").and_then(|s| s.parse::<u64>().ok());
    let shots = PathBuf::from(env("SPIKE_SHOTS").unwrap_or_else(|| "/tmp".into()));
    let idle_off = env("SCREEN_IDLE_SECONDS")
        .and_then(|s| s.parse::<u64>().ok())
        .filter(|&s| s > 0)
        .map(Duration::from_secs);

    let mut app = Spike::new();
    let started = Instant::now();
    let mut events: Vec<egui::Event> = Vec::new();
    let mut pointer = Pos2::ZERO;
    let mut swallow = false; // the touch that woke the screen
    let mut next_frame = Some(Instant::now());
    let mut last_input = Instant::now();
    let mut window = Window::default();
    let mut measuring: Option<&'static str> = None;
    let mut results: Vec<String> = Vec::new();
    let mut fps_window = (Instant::now(), 0u32, Duration::ZERO);
    let mut last_second = u32::MAX;
    let mut pending_shot: Option<&'static str> = None;
    let mut max_rss = 0u64;
    let mut wake_ms: Option<u128> = None;

    loop {
        // 1. Wait for input or the next frame.
        let timeout = next_frame
            .map(|t| t.saturating_duration_since(Instant::now()))
            .unwrap_or(Duration::from_millis(250))
            .min(Duration::from_millis(250));
        let first = match rx.recv_timeout(timeout) {
            Ok(m) => Some(m),
            Err(RecvTimeoutError::Timeout) => None,
            Err(RecvTimeoutError::Disconnected) => {
                // No input any more: never spin.
                std::thread::sleep(timeout);
                None
            }
        };
        for Msg::Touch(t) in first.into_iter().chain(rx.try_iter()) {
            last_input = Instant::now();
            if !screen.is_on() {
                if let Touch::Down { .. } = t {
                    let t0 = Instant::now();
                    screen.set_power(true)?;
                    wake_ms = Some(t0.elapsed().as_millis());
                    println!("spike: woken by touch");
                    swallow = true;
                    next_frame = Some(Instant::now());
                }
                continue;
            }
            if swallow {
                if t == Touch::Up {
                    swallow = false;
                }
                continue;
            }
            let to_points = |x: f32, y: f32| pos2(x * size.0 as f32, y * size.1 as f32) / SCALE;
            match t {
                Touch::Down { x, y } => {
                    println!("spike: touch down {x:.3},{y:.3}");
                    pointer = to_points(x, y);
                    app.taps += 1;
                    app.last_touch = Some((x, y));
                    events.push(egui::Event::PointerMoved(pointer));
                    events.push(egui::Event::PointerButton {
                        pos: pointer,
                        button: egui::PointerButton::Primary,
                        pressed: true,
                        modifiers: Default::default(),
                    });
                }
                Touch::Move { x, y } => {
                    pointer = to_points(x, y);
                    app.last_touch = Some((x, y));
                    events.push(egui::Event::PointerMoved(pointer));
                }
                Touch::Up => {
                    println!("spike: touch up");
                    events.push(egui::Event::PointerButton {
                        pos: pointer,
                        button: egui::PointerButton::Primary,
                        pressed: false,
                        modifiers: Default::default(),
                    });
                    events.push(egui::Event::PointerGone);
                }
            }
            next_frame = Some(Instant::now());
        }

        // 2. The autopilot, once per second.
        let second = started.elapsed().as_secs() as u32;
        if auto && second != last_second {
            last_second = second;
            match autopilot(second) {
                Step::None => {}
                Step::Measure(name) => {
                    if let Some(prev) = measuring.take() {
                        let (fps, ms, cpu) = window.result();
                        results.push(format!(
                            "{prev}: {fps:.1} fps, {ms:.2} ms/frame, cpu {cpu:.0}%"
                        ));
                    }
                    measuring = Some(name);
                    window.start();
                }
                Step::Shot(name) => {
                    pending_shot = Some(name);
                    next_frame = Some(Instant::now());
                }
                Step::Scene(n) => {
                    app.tab = Tab::Scene;
                    app.spinning = true;
                    app.instances = n;
                }
                Step::Off => app.off_requested = true,
                Step::On => {
                    let t0 = Instant::now();
                    screen.set_power(true)?;
                    wake_ms = Some(t0.elapsed().as_millis());
                    println!("spike: on, sysfs dpms={}", sysfs_dpms());
                    next_frame = Some(Instant::now());
                }
                Step::Still => {
                    app.spinning = false;
                    app.tab = Tab::Plan;
                }
                Step::Quit => {
                    if let Some(prev) = measuring.take() {
                        let (fps, ms, cpu) = window.result();
                        results.push(format!(
                            "{prev}: {fps:.1} fps, {ms:.2} ms/frame, cpu {cpu:.0}%"
                        ));
                    }
                    break;
                }
            }
            if matches!(measuring, Some(m) if m != "idle") {
                // Measure the most the Pi can draw: one frame after another.
                next_frame = Some(Instant::now());
            }
        }
        if quit_after.is_some_and(|s| started.elapsed().as_secs() >= s) {
            break;
        }
        if let Some(limit) = idle_off
            && screen.is_on()
            && last_input.elapsed() >= limit
        {
            app.off_requested = true;
        }

        // 3. Screen off: stop drawing.
        if app.off_requested {
            app.off_requested = false;
            if screen.off_method() == OffMethod::Black {
                unsafe {
                    gl.clear_color(0.0, 0.0, 0.0, 1.0);
                    gl.clear(glow::COLOR_BUFFER_BIT);
                }
                screen.present()?;
            }
            screen.set_power(false)?;
            println!("spike: off ({:?}), sysfs dpms={}", off, sysfs_dpms());
            next_frame = None;
            continue;
        }
        if !screen.is_on() {
            continue;
        }

        let animating = app.tab == Tab::Scene && app.spinning;
        let measuring_now = matches!(measuring, Some(m) if m != "idle");
        let due = next_frame.is_some_and(|t| Instant::now() >= t);
        if !(due || animating || measuring_now) {
            continue;
        }

        // 4. One frame.
        let t0 = Instant::now();
        if animating {
            app.yaw += 0.02;
        }
        let mut raw = egui::RawInput {
            screen_rect: Some(Rect::from_min_size(
                Pos2::ZERO,
                vec2(size.0 as f32, size.1 as f32) / SCALE,
            )),
            time: Some(started.elapsed().as_secs_f64()),
            events: std::mem::take(&mut events),
            ..Default::default()
        };
        raw.viewports
            .entry(ViewportId::ROOT)
            .or_default()
            .native_pixels_per_point = Some(SCALE);
        let mut out = ctx.run_ui(raw, |ui| app.ui(ui, &info));
        let prims = ctx.tessellate(std::mem::take(&mut out.shapes), out.pixels_per_point);
        if app.tab == Tab::Scene {
            cube.draw(&gl, size, app.yaw, app.pitch, app.instances);
        } else {
            painter.clear([size.0, size.1], [0.06, 0.08, 0.11, 1.0]);
        }
        painter.paint_and_update_textures(
            [size.0, size.1],
            out.pixels_per_point,
            &prims,
            &mut out.textures_delta,
        );
        if let Some(name) = pending_shot.take() {
            let path = shots.join(format!("spike-{name}.ppm"));
            match save_ppm(&gl, size, &path) {
                Ok(()) => println!("spike: screenshot {}", path.display()),
                Err(e) => eprintln!("spike: {e:#}"),
            }
        }
        let work = t0.elapsed();
        screen.present()?;
        window.frame(work);

        // FPS shown on screen: over the last second.
        fps_window.1 += 1;
        fps_window.2 += work;
        if fps_window.0.elapsed() >= Duration::from_secs(1) {
            let secs = fps_window.0.elapsed().as_secs_f32();
            app.fps = fps_window.1 as f32 / secs;
            app.frame_ms = fps_window.2.as_secs_f32() * 1000.0 / fps_window.1 as f32;
            fps_window = (Instant::now(), 0, Duration::ZERO);
        }
        max_rss = max_rss.max(rss_kb());

        let delay = out
            .viewport_output
            .get(&ViewportId::ROOT)
            .map_or(Duration::MAX, |v| v.repaint_delay);
        next_frame = if delay == Duration::ZERO {
            Some(Instant::now())
        } else if delay < Duration::from_secs(3600) {
            Some(Instant::now() + delay)
        } else {
            None
        };
        // The FPS label: refresh it once a second while something moves.
        if next_frame.is_none() && (animating || measuring_now) {
            next_frame = Some(Instant::now());
        }
    }

    cube.destroy(&gl);
    painter.destroy();
    println!(
        "spike-summary: renderer={:?} mode={}x{} rss_max_kb={} wake_ms={:?} {}",
        screen.renderer,
        size.0,
        size.1,
        max_rss,
        wake_ms,
        results.join(" | ")
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_autopilot_measures_then_turns_the_screen_off_and_on() {
        let steps: Vec<_> = (0..30)
            .map(autopilot)
            .filter(|s| *s != Step::None)
            .collect();
        let off = steps.iter().position(|s| *s == Step::Off).unwrap();
        let on = steps.iter().position(|s| *s == Step::On).unwrap();
        assert!(off < on);
        assert_eq!(steps.last(), Some(&Step::Quit));
    }
}
