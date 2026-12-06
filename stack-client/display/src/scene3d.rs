//! The 3D tab: the snapshot's `scene` (floors and boxes) as one mesh,
//! drawn with OpenGL ES (glow) behind the UI, an orthographic camera at
//! four azimuths like the web's, walls facing the camera cut low (to see
//! in), and the device markers projected on top by egui.

use crate::contract::{Scene, SceneBox};
use crate::i18n::I18n;
use crate::lens::{self, Lens};
use crate::model::HomeState;
use crate::ui::plan::{Drawn, Names, Photos, PlanAction, draw_marker};
use crate::ui::{icons, theme::Theme};
use anyhow::{Result, anyhow};
use egui::{Align2, FontId, Pos2, Rect, RichText, Sense, Stroke, Ui, Vec2, pos2, vec2};
use glam::camera::rh::{proj::opengl, view::look_at_mat4};
use glam::{Mat4, Vec3, Vec4};
use glow::HasContext;

/// A cut wall keeps this much height, so the room stays readable.
const CUT_HEIGHT: f32 = 0.3;
const MAX_ZOOM: f32 = 5.0;
const HIT_R: f32 = 30.0;

#[derive(Clone, Debug, PartialEq)]
pub struct SceneView {
    /// 0..4: 45°, 135°, 225°, 315°.
    pub azimuth: u8,
    pub zoom: f32,
    /// Target offset in world units (x, z).
    pub pan: Vec2,
    /// Levels shown: up to this one (index), the ones above hidden.
    pub level: usize,
    /// Where the 3D view is on screen (points), set by the overlay.
    pub viewport: Option<Rect>,
    /// What the rooms' floors are tinted by (kept across restarts).
    pub lens: Lens,
    /// The lens menu is open.
    pub lens_menu: bool,
    /// Where the lens button was drawn last.
    pub lens_at: Option<Pos2>,
}

impl Default for SceneView {
    fn default() -> Self {
        Self {
            azimuth: 0,
            zoom: 1.0,
            pan: Vec2::ZERO,
            level: usize::MAX,
            viewport: None,
            lens: Lens::Off,
            lens_menu: false,
            lens_at: None,
        }
    }
}

impl SceneView {
    fn yaw(&self) -> f32 {
        (45.0 + 90.0 * (self.azimuth % 4) as f32).to_radians()
    }

    /// The direction the camera looks from (unit, world x/z), towards the target.
    pub fn eye_dir(&self) -> Vec3 {
        let yaw = self.yaw();
        let pitch = 35f32.to_radians();
        // As the web's `cameraOffset`: x = sin, z = cos, so +1 turns the
        // same way as its RotateCw button.
        Vec3::new(
            yaw.sin() * pitch.cos(),
            pitch.sin(),
            yaw.cos() * pitch.cos(),
        )
    }

    /// The view-projection for a viewport of `aspect`, fitting `scene`.
    pub fn view_proj(&self, scene: &Scene, aspect: f32) -> Mat4 {
        let (center, radius) = match scene.bounds {
            Some(b) => {
                let min = Vec3::from(b.min);
                let max = Vec3::from(b.max);
                ((min + max) / 2.0, ((max - min).length() / 2.0).max(1.0))
            }
            None => (Vec3::ZERO, 5.0),
        };
        let target = center + Vec3::new(self.pan.x, 0.0, self.pan.y);
        let eye = target + self.eye_dir() * radius * 4.0;
        let half = radius / self.zoom.max(0.2);
        let (hw, hh) = if aspect >= 1.0 {
            (half * aspect, half)
        } else {
            (half, half / aspect)
        };
        let proj = opengl::orthographic(-hw, hw, -hh, hh, 0.1, radius * 10.0);
        proj * look_at_mat4(eye, target, Vec3::Y)
    }
}

/// World point → screen point (points) in `viewport`, or None if behind.
pub fn project(view_proj: &Mat4, viewport: Rect, p: [f32; 3]) -> Option<Pos2> {
    let clip = *view_proj * Vec4::new(p[0], p[1], p[2], 1.0);
    if clip.w <= 0.0 {
        return None;
    }
    let ndc = clip.truncate() / clip.w;
    if !(-1.0..=1.0).contains(&ndc.z) {
        return None;
    }
    Some(pos2(
        viewport.left() + (ndc.x + 1.0) / 2.0 * viewport.width(),
        viewport.top() + (1.0 - ndc.y) / 2.0 * viewport.height(),
    ))
}

/// Vertex: position, normal, colour (9 floats).
pub type Vertex = [f32; 9];

fn rgb(c: egui::Color32) -> [f32; 3] {
    [
        c.r() as f32 / 255.0,
        c.g() as f32 / 255.0,
        c.b() as f32 / 255.0,
    ]
}

fn push_box(out: &mut Vec<Vertex>, center: Vec3, rot: f32, size: Vec3, color: [f32; 3]) {
    let m = Mat4::from_translation(center) * Mat4::from_rotation_y(rot) * Mat4::from_scale(size);
    let faces = [
        (Vec3::X, Vec3::Y, Vec3::Z),
        (-Vec3::X, Vec3::Z, Vec3::Y),
        (Vec3::Y, Vec3::Z, Vec3::X),
        (-Vec3::Y, Vec3::X, Vec3::Z),
        (Vec3::Z, Vec3::X, Vec3::Y),
        (-Vec3::Z, Vec3::Y, Vec3::X),
    ];
    let rot_m = Mat4::from_rotation_y(rot);
    for (n, a, b) in faces {
        let c = [n - a - b, n + a - b, n + a + b, n - a + b].map(|p| m.transform_point3(p * 0.5));
        let wn = rot_m.transform_vector3(n);
        for i in [0, 1, 2, 0, 2, 3] {
            let p = c[i];
            out.push([
                p.x, p.y, p.z, wn.x, wn.y, wn.z, color[0], color[1], color[2],
            ]);
        }
    }
}

fn push_floor(out: &mut Vec<Vertex>, polygon: &[[f32; 2]], y: f32, color: [f32; 3]) {
    if polygon.len() < 3 {
        return;
    }
    let flat: Vec<f64> = polygon
        .iter()
        .flat_map(|p| [p[0] as f64, p[1] as f64])
        .collect();
    let Ok(tris) = earcutr::earcut(&flat, &[], 2) else {
        return;
    };
    for i in tris {
        let p = polygon[i];
        out.push([p[0], y, p[1], 0.0, 1.0, 0.0, color[0], color[1], color[2]]);
    }
}

/// Whether a wall faces the camera (its outside towards the eye): cut it.
fn faces_camera(scene: &Scene, wall: &str, eye: Vec3) -> bool {
    scene.levels.iter().flat_map(|l| &l.walls).any(|w| {
        w.id == wall
            && Vec3::new(w.out[0], 0.0, w.out[1])
                .dot(Vec3::new(eye.x, 0.0, eye.z).normalize_or_zero())
                > 0.3
    })
}

fn box_color(b: &SceneBox, theme: &Theme) -> [f32; 3] {
    let explicit = b.color.as_deref().and_then(crate::ui::theme::hex);
    rgb(explicit.unwrap_or_else(|| match b.role.as_str() {
        "wall" => theme.wall,
        other => theme.part(other),
    }))
}

/// Rooms' floors tinted by a lens, by room id.
pub type Tints = std::collections::BTreeMap<String, egui::Color32>;

/// How much of a lens's colour a tinted floor takes.
const TINT: f32 = 0.6;

/// The mesh of the levels up to `view.level`, walls facing the camera cut,
/// the floors of the `tinted` rooms in their lens's colour.
pub fn build_mesh(scene: &Scene, view: &SceneView, theme: &Theme, tinted: &Tints) -> Vec<Vertex> {
    let eye = view.eye_dir();
    let mut out = Vec::new();
    let top = view.level.min(scene.levels.len().saturating_sub(1));
    for level in scene.levels.iter().take(top + 1) {
        for f in &level.floors {
            let floor = theme.floor(&f.floor);
            let color = tinted
                .get(&f.room_id)
                .map_or(floor, |&t| crate::ui::theme::lerp(floor, t, TINT));
            push_floor(&mut out, &f.polygon, level.elevation + 0.01, rgb(color));
        }
        for b in &level.boxes {
            let mut center = Vec3::from(b.p);
            let mut size = Vec3::from(b.s);
            let cut = b
                .wall
                .as_deref()
                .is_some_and(|w| faces_camera(scene, w, eye));
            if cut {
                if b.role != "wall" {
                    continue; // doors and panes go with their wall
                }
                let bottom = center.y - size.y / 2.0;
                size.y = size.y.min(CUT_HEIGHT);
                center.y = bottom + size.y / 2.0;
            }
            push_box(&mut out, center, b.r, size, box_color(b, theme));
        }
    }
    out
}

const VERTEX: &str = r#"#version 300 es
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec3 a_color;
uniform mat4 u_view_proj;
out vec3 v_color;
void main() {
    float light = 0.45 + 0.55 * max(dot(normalize(a_normal), normalize(vec3(0.35, 0.85, 0.45))), 0.0);
    v_color = a_color * light;
    gl_Position = u_view_proj * vec4(a_pos, 1.0);
}
"#;

const FRAGMENT: &str = r#"#version 300 es
precision mediump float;
in vec3 v_color;
out vec4 frag;
void main() { frag = vec4(v_color, 1.0); }
"#;

/// The GPU side: one program and one vertex buffer, rebuilt when the
/// snapshot, the azimuth or the level changes.
pub struct Renderer {
    program: glow::Program,
    vao: glow::VertexArray,
    vbo: glow::Buffer,
    u_view_proj: glow::UniformLocation,
    count: i32,
    built_for: Option<(String, u8, usize, Tints)>,
}

unsafe fn shader(gl: &glow::Context, kind: u32, src: &str) -> Result<glow::Shader> {
    unsafe {
        let s = gl.create_shader(kind).map_err(|e| anyhow!(e))?;
        gl.shader_source(s, src);
        gl.compile_shader(s);
        if !gl.get_shader_compile_status(s) {
            return Err(anyhow!("shader: {}", gl.get_shader_info_log(s)));
        }
        Ok(s)
    }
}

impl Renderer {
    pub fn new(gl: &glow::Context) -> Result<Self> {
        unsafe {
            let program = gl.create_program().map_err(|e| anyhow!(e))?;
            let vs = shader(gl, glow::VERTEX_SHADER, VERTEX)?;
            let fs = shader(gl, glow::FRAGMENT_SHADER, FRAGMENT)?;
            gl.attach_shader(program, vs);
            gl.attach_shader(program, fs);
            gl.link_program(program);
            if !gl.get_program_link_status(program) {
                return Err(anyhow!("link: {}", gl.get_program_info_log(program)));
            }
            gl.delete_shader(vs);
            gl.delete_shader(fs);
            let vao = gl.create_vertex_array().map_err(|e| anyhow!(e))?;
            let vbo = gl.create_buffer().map_err(|e| anyhow!(e))?;
            gl.bind_vertex_array(Some(vao));
            gl.bind_buffer(glow::ARRAY_BUFFER, Some(vbo));
            for (i, offset) in [(0u32, 0i32), (1, 12), (2, 24)] {
                gl.enable_vertex_attrib_array(i);
                gl.vertex_attrib_pointer_f32(i, 3, glow::FLOAT, false, 36, offset);
            }
            gl.bind_vertex_array(None);
            let u_view_proj = gl
                .get_uniform_location(program, "u_view_proj")
                .ok_or_else(|| anyhow!("no u_view_proj"))?;
            Ok(Self {
                program,
                vao,
                vbo,
                u_view_proj,
                count: 0,
                built_for: None,
            })
        }
    }

    /// Draws `state`'s scene into the view's viewport (`ppp`: pixels per point).
    pub fn draw(
        &mut self,
        gl: &glow::Context,
        state: &HomeState,
        view: &SceneView,
        theme: &Theme,
        screen: (u32, u32),
        ppp: f32,
    ) {
        let (Some(scene), Some(vp)) = (state.snapshot.scene.as_ref(), view.viewport) else {
            return;
        };
        // Rebuilt when a room's tint changes too: rarely, and the mesh is small.
        let tinted = lens::view(view.lens, state, theme).rooms;
        let key = (
            state.snapshot.revision.clone(),
            view.azimuth,
            view.level,
            tinted,
        );
        if self.built_for.as_ref() != Some(&key) {
            let mesh = build_mesh(scene, view, theme, &key.3);
            let bytes: Vec<u8> = mesh
                .iter()
                .flatten()
                .flat_map(|f| f.to_le_bytes())
                .collect();
            unsafe {
                gl.bind_buffer(glow::ARRAY_BUFFER, Some(self.vbo));
                gl.buffer_data_u8_slice(glow::ARRAY_BUFFER, &bytes, glow::STATIC_DRAW);
            }
            self.count = mesh.len() as i32;
            self.built_for = Some(key);
        }
        let x = (vp.left() * ppp).round() as i32;
        let w = (vp.width() * ppp).round() as i32;
        let h = (vp.height() * ppp).round() as i32;
        let y = screen.1 as i32 - ((vp.bottom() * ppp).round() as i32);
        let vp_mat = view.view_proj(scene, vp.width() / vp.height().max(1.0));
        unsafe {
            gl.viewport(x, y, w, h);
            gl.enable(glow::SCISSOR_TEST);
            gl.scissor(x, y, w, h);
            let bg = theme.background;
            gl.clear_color(
                bg.r() as f32 / 255.0,
                bg.g() as f32 / 255.0,
                bg.b() as f32 / 255.0,
                1.0,
            );
            gl.clear(glow::COLOR_BUFFER_BIT | glow::DEPTH_BUFFER_BIT);
            gl.enable(glow::DEPTH_TEST);
            gl.use_program(Some(self.program));
            gl.uniform_matrix_4_f32_slice(Some(&self.u_view_proj), false, &vp_mat.to_cols_array());
            gl.bind_vertex_array(Some(self.vao));
            gl.draw_arrays(glow::TRIANGLES, 0, self.count);
            gl.bind_vertex_array(None);
            gl.disable(glow::DEPTH_TEST);
            gl.disable(glow::SCISSOR_TEST);
            gl.viewport(0, 0, screen.0 as i32, screen.1 as i32);
        }
    }
}

fn button(
    ui: &mut Ui,
    center: Pos2,
    theme: &Theme,
    id: &str,
    draw: impl FnOnce(&egui::Painter, Pos2),
) -> bool {
    let rect = Rect::from_center_size(center, Vec2::splat(46.0));
    let resp = ui.interact(rect, ui.auto_id_with(id), Sense::click());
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

/// The lens button, its menu, and with a lens on, a legend at `legend_at`
/// saying what its colour means now.
#[allow(clippy::too_many_arguments)]
fn lens_controls(
    ui: &mut Ui,
    view: &mut SceneView,
    state: &HomeState,
    theme: &Theme,
    i18n: &I18n,
    at: Pos2,
    legend_at: Pos2,
    area: Rect,
) {
    view.lens_at = Some(at);
    let on = (view.lens != Lens::Off).then(|| lens::color(view.lens, theme));
    let c = theme.text;
    if button(ui, at, theme, "lens", |p, at| {
        icons::lens(p, at, 10.0, c, on)
    }) {
        view.lens_menu = !view.lens_menu;
    }
    if view.lens_menu {
        let mut picked = None;
        let menu = egui::Area::new(egui::Id::unique("display-lens-menu"))
            .order(egui::Order::Foreground)
            .pivot(Align2::RIGHT_CENTER)
            .fixed_pos(at - vec2(32.0, 0.0))
            .constrain_to(area)
            .show(ui.ctx(), |ui| {
                egui::Frame::new()
                    .fill(theme.surface)
                    .stroke(Stroke::new(1.0, theme.muted.gamma_multiply(0.4)))
                    .corner_radius(12.0)
                    .inner_margin(8.0)
                    .show(ui, |ui| {
                        ui.label(RichText::new(i18n.t("lens.title")).color(theme.muted));
                        for l in Lens::ALL {
                            let (rect, resp) =
                                ui.allocate_exact_size(vec2(210.0, 44.0), Sense::click());
                            let p = ui.painter();
                            if l == view.lens {
                                p.rect_filled(rect, 8.0, theme.raised);
                            }
                            let swatch = rect.left_center() + vec2(18.0, 0.0);
                            if l == Lens::Off {
                                p.circle_stroke(swatch, 7.0, Stroke::new(1.5, theme.muted));
                            } else {
                                p.circle_filled(swatch, 7.0, lens::color(l, theme));
                            }
                            p.text(
                                swatch + vec2(18.0, 0.0),
                                Align2::LEFT_CENTER,
                                i18n.t(l.label()),
                                FontId::proportional(16.0),
                                theme.text,
                            );
                            if resp.clicked() {
                                picked = Some(l);
                            }
                        }
                    });
            })
            .response;
        // A tap anywhere else closes it.
        let away = ui.input(|i| {
            i.pointer.any_released()
                && i.pointer
                    .interact_pos()
                    .is_some_and(|p| !menu.rect.contains(p) && p.distance(at) > 23.0)
        });
        if let Some(l) = picked {
            view.lens = l;
            view.lens_menu = false;
        } else if away {
            view.lens_menu = false;
        }
    }
    if view.lens == Lens::Off {
        return;
    }
    let v = lens::view(view.lens, state, theme);
    // Calm only when nothing goes on anywhere, in a room or not.
    let going_on = !v.rooms.is_empty() || v.elsewhere > 0;
    let says = match (view.lens, going_on, v.sources > 0) {
        (Lens::Presence, true, _) => "lens.occupied",
        (Lens::Security, true, _) => "lens.alert",
        (Lens::Presence, false, true) => "lens.calm.presence",
        (Lens::Security, false, true) => "lens.calm.security",
        _ => "lens.no_data",
    };
    let line = format!("{} · {}", i18n.t(view.lens.label()), i18n.t(says));
    let galley = ui
        .painter()
        .layout_no_wrap(line, FontId::proportional(14.0), theme.text);
    let swatch = !v.rooms.is_empty();
    let left = if swatch { 30.0 } else { 12.0 };
    let rect = Rect::from_min_size(legend_at, galley.size() + vec2(left + 12.0, 14.0));
    let p = ui.painter();
    p.rect_filled(rect, 10.0, theme.surface.gamma_multiply(0.92));
    if swatch {
        p.circle_filled(
            rect.left_center() + vec2(15.0, 0.0),
            6.0,
            lens::color(view.lens, theme),
        );
    }
    p.galley(rect.left_top() + vec2(left, 7.0), galley, theme.text);
}

fn rotate_icon(p: &egui::Painter, c: Pos2, r: f32, color: egui::Color32, clockwise: bool) {
    let s = egui::Stroke::new(2.5, color);
    let (from, to) = if clockwise {
        (-2.4f32, 1.2f32)
    } else {
        (-0.7f32, 2.9f32)
    };
    let pts: Vec<Pos2> = (0..=16)
        .map(|i| {
            let a = from + (to - from) * i as f32 / 16.0;
            c + vec2(a.cos(), a.sin()) * r
        })
        .collect();
    let tip = if clockwise {
        *pts.last().unwrap()
    } else {
        pts[0]
    };
    p.add(egui::Shape::line(pts, s));
    p.circle_filled(tip, 3.5, color);
}

/// The UI over the 3D view: markers, rotate/zoom buttons, level picker.
#[allow(clippy::too_many_arguments)]
pub fn overlay(
    ui: &mut Ui,
    view: &mut SceneView,
    state: &HomeState,
    theme: &Theme,
    photos: &Photos,
    i18n: &I18n,
    names: &mut Names,
    selected: Option<&str>,
    t: f64,
) -> (PlanAction, Drawn) {
    names.at = None;
    let area = ui.available_rect_before_wrap();
    view.viewport = Some(area);
    let Some(scene) = state.snapshot.scene.as_ref() else {
        ui.painter().text(
            area.center(),
            Align2::CENTER_CENTER,
            i18n.t("scene.none"),
            FontId::proportional(18.0),
            theme.muted,
        );
        return (PlanAction::None, Drawn::new());
    };
    let bg = ui.interact(area, ui.auto_id_with("scene-area"), Sense::click_and_drag());
    let vp = view.view_proj(scene, area.width() / area.height().max(1.0));
    if bg.dragged() {
        // Drag pans along the ground, in the camera's frame.
        let d = bg.drag_delta();
        let world_per_point = {
            let a = project(&vp, area, [0.0, 0.0, 0.0]);
            let b = project(&vp, area, [1.0, 0.0, 0.0]);
            let c = project(&vp, area, [0.0, 0.0, 1.0]);
            match (a, b, c) {
                (Some(a), Some(b), Some(c)) => Some((b - a, c - a)),
                _ => None,
            }
        };
        if let Some((ex, ez)) = world_per_point {
            // Solve d = -(dx*ex + dz*ez) for (dx, dz).
            let det = ex.x * ez.y - ex.y * ez.x;
            if det.abs() > 1e-6 {
                let dx = (d.x * ez.y - d.y * ez.x) / det;
                let dz = (ex.x * d.y - ex.y * d.x) / det;
                view.pan -= vec2(dx, dz);
            }
        }
    }

    let top = view.level.min(scene.levels.len().saturating_sub(1));
    let shown: std::collections::HashSet<&str> = scene
        .levels
        .iter()
        .take(top + 1)
        .map(|l| l.id.as_str())
        .collect();
    let markers: Drawn = state
        .devices()
        .iter()
        .filter_map(|d| {
            let p = d.place3d.as_ref()?;
            if !shown.contains(p.level_id.as_str()) {
                return None;
            }
            Some((d.id.clone(), project(&vp, area, p.position)?))
        })
        .filter(|(_, at)| area.contains(*at))
        .collect();
    for (id, at) in &markers {
        draw_marker(
            ui,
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

    let mut action = PlanAction::None;
    if bg.clicked()
        && let Some(pointer) = bg.interact_pointer_pos()
    {
        action = markers
            .iter()
            .map(|(id, at)| (id, at.distance(pointer)))
            .filter(|(_, d)| *d <= HIT_R)
            .min_by(|a, b| a.1.total_cmp(&b.1))
            .map_or(PlanAction::Deselect, |(id, _)| {
                PlanAction::Select(id.clone())
            });
    }

    let c = theme.text;
    let base = pos2(area.right() - 34.0, area.bottom() - 34.0);
    if button(ui, base - vec2(0.0, 168.0), theme, "rot-l", |p, at| {
        rotate_icon(p, at, 10.0, c, false)
    }) {
        view.azimuth = (view.azimuth + 3) % 4;
    }
    if button(ui, base - vec2(0.0, 112.0), theme, "rot-r", |p, at| {
        rotate_icon(p, at, 10.0, c, true)
    }) {
        view.azimuth = (view.azimuth + 1) % 4;
    }
    if button(ui, base - vec2(0.0, 56.0), theme, "zoom-in", |p, at| {
        icons::plus(p, at, 9.0, c)
    }) {
        view.zoom = (view.zoom * 1.5).min(MAX_ZOOM);
    }
    if button(ui, base, theme, "zoom-out", |p, at| {
        icons::minus(p, at, 9.0, c)
    }) {
        view.zoom = (view.zoom / 1.5).max(1.0);
        if view.zoom <= 1.0 {
            view.pan = Vec2::ZERO;
        }
    }
    names.button(ui, base - vec2(0.0, 224.0), theme);
    let legend_top = if scene.levels.len() > 1 { 58.0 } else { 10.0 };
    lens_controls(
        ui,
        view,
        state,
        theme,
        i18n,
        base - vec2(0.0, 280.0),
        pos2(area.left() + 10.0, area.top() + legend_top),
        area,
    );
    if scene.levels.len() > 1 {
        let mut x = area.left() + 10.0;
        for (i, l) in scene.levels.iter().enumerate() {
            let galley =
                ui.painter()
                    .layout_no_wrap(l.name.clone(), FontId::proportional(14.0), theme.text);
            let rect =
                Rect::from_min_size(pos2(x, area.top() + 10.0), galley.size() + vec2(24.0, 18.0));
            let resp = ui.interact(rect, ui.auto_id_with(("scene-level", i)), Sense::click());
            ui.painter().rect_filled(
                rect,
                8.0,
                if top == i {
                    theme.accent
                } else {
                    theme.surface
                },
            );
            ui.painter()
                .galley(rect.min + vec2(12.0, 9.0), galley, theme.text);
            if resp.clicked() {
                view.level = i;
            }
            x = rect.right() + 8.0;
        }
    }
    (action, markers)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contract::Snapshot;

    fn scene() -> Scene {
        let path = format!(
            "{}/contract/fixtures/snapshot.v1.json",
            env!("CARGO_MANIFEST_DIR")
        );
        let s: Snapshot = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        s.scene.unwrap()
    }

    #[test]
    fn every_box_is_36_vertices_and_floors_are_triangles() {
        let s = scene();
        let theme = Theme::default();
        let mut view = SceneView::default();
        // An azimuth where no wall is cut keeps every box.
        let mesh = (0..4)
            .map(|a| {
                view.azimuth = a;
                build_mesh(&s, &view, &theme, &Tints::new())
            })
            .max_by_key(Vec::len)
            .unwrap();
        assert_eq!(mesh.len() % 3, 0);
        let floor_tris: usize = s.levels[0]
            .floors
            .iter()
            .map(|f| (f.polygon.len() - 2) * 3)
            .sum();
        assert!(mesh.len() <= s.levels[0].boxes.len() * 36 + floor_tris);
        assert!(mesh.len() >= floor_tris);
    }

    #[test]
    fn a_lens_tints_only_its_rooms_floor() {
        let s = scene();
        let theme = Theme::default();
        let view = SceneView::default();
        let plain = build_mesh(&s, &view, &theme, &Tints::new());
        let room = &s.levels[0].floors[0];
        let tint = egui::Color32::from_rgb(0x0e, 0xa5, 0xe9);
        let tinted = build_mesh(
            &s,
            &view,
            &theme,
            &Tints::from([(room.room_id.clone(), tint)]),
        );
        assert_eq!(plain.len(), tinted.len(), "the same shapes");
        let changed: Vec<_> = plain
            .iter()
            .zip(&tinted)
            .filter(|(a, b)| a != b)
            .map(|(_, b)| *b)
            .collect();
        assert_eq!(
            changed.len(),
            (room.polygon.len() - 2) * 3,
            "its floor only"
        );
        let want = rgb(crate::ui::theme::lerp(theme.floor(&room.floor), tint, TINT));
        assert!(changed.iter().all(|v| v[6..9] == want));
        // A room that is not in the scene changes nothing.
        let ghost = build_mesh(&s, &view, &theme, &Tints::from([("ghost".into(), tint)]));
        assert_eq!(plain, ghost);
    }

    #[test]
    fn walls_facing_the_camera_are_cut_low() {
        let s = scene();
        let theme = Theme::default();
        let view = SceneView::default();
        let eye = view.eye_dir();
        let mesh = build_mesh(&s, &view, &theme, &Tints::new());
        let cut_wall = s.levels[0]
            .boxes
            .iter()
            .find(|b| {
                b.role == "wall" && b.wall.as_deref().is_some_and(|w| faces_camera(&s, w, eye))
            })
            .expect("a wall facing the camera");
        let top = cut_wall.p[1] - cut_wall.s[1] / 2.0 + CUT_HEIGHT;
        let max_y = mesh.iter().map(|v| v[1]).fold(f32::MIN, f32::max);
        assert!(max_y > top, "uncut walls stay tall");
        assert!(top < cut_wall.p[1] + cut_wall.s[1] / 2.0);
    }

    #[test]
    fn the_four_azimuths_turn_around_the_home() {
        let mut v = SceneView::default();
        let dirs: Vec<Vec3> = (0..4)
            .map(|a| {
                v.azimuth = a;
                v.eye_dir()
            })
            .collect();
        assert!((dirs[0] + dirs[2]).with_y(0.0).length() < 1e-5);
        assert!(dirs[0].y > 0.0);
        // The web's camera (web/src/lib/home3d/camera.ts) at 135°: +x, −z.
        assert!(dirs[1].x > 0.5 && dirs[1].z < -0.5, "{:?}", dirs[1]);
        assert!(dirs[3].x < -0.5 && dirs[3].z > 0.5, "{:?}", dirs[3]);
    }

    #[test]
    fn the_scene_centre_projects_to_the_viewport_centre() {
        let s = scene();
        let view = SceneView::default();
        let vp = view.view_proj(&s, 2.0);
        let area = Rect::from_min_size(pos2(0.0, 50.0), vec2(800.0, 400.0));
        let b = s.bounds.unwrap();
        let c = [
            (b.min[0] + b.max[0]) / 2.0,
            (b.min[1] + b.max[1]) / 2.0,
            (b.min[2] + b.max[2]) / 2.0,
        ];
        let at = project(&vp, area, c).unwrap();
        assert!(at.distance(area.center()) < 0.5, "{at:?}");
    }
}
