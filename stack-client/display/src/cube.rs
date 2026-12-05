//! A lit cube in plain OpenGL ES 3 (glow): the spike's 3D load, drawn
//! the way the house will be (one VBO, one draw call, a directional light).

use anyhow::{Result, anyhow};
use glam::camera::rh::{proj::opengl, view::look_at_mat4};
use glam::{Mat4, Vec3};
use glow::HasContext;

const VERTEX: &str = r#"#version 300 es
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_normal;
uniform mat4 u_mvp;
uniform mat4 u_model;
out vec3 v_normal;
void main() {
    v_normal = mat3(u_model) * a_normal;
    gl_Position = u_mvp * vec4(a_pos, 1.0);
}
"#;

const FRAGMENT: &str = r#"#version 300 es
precision mediump float;
in vec3 v_normal;
uniform vec3 u_color;
out vec4 frag;
void main() {
    float light = 0.35 + 0.65 * max(dot(normalize(v_normal), normalize(vec3(0.4, 0.8, 0.5))), 0.0);
    frag = vec4(u_color * light, 1.0);
}
"#;

pub struct Cube {
    program: glow::Program,
    vao: glow::VertexArray,
    vbo: glow::Buffer,
    count: i32,
    u_mvp: glow::UniformLocation,
    u_model: glow::UniformLocation,
    u_color: glow::UniformLocation,
}

fn faces() -> Vec<f32> {
    // (normal, two tangents) per face; 2 triangles, (pos, normal) per vertex.
    let axes = [
        (Vec3::X, Vec3::Y, Vec3::Z),
        (-Vec3::X, Vec3::Z, Vec3::Y),
        (Vec3::Y, Vec3::Z, Vec3::X),
        (-Vec3::Y, Vec3::X, Vec3::Z),
        (Vec3::Z, Vec3::X, Vec3::Y),
        (-Vec3::Z, Vec3::Y, Vec3::X),
    ];
    let mut v = Vec::with_capacity(36 * 6);
    for (n, a, b) in axes {
        let c = [n - a - b, n + a - b, n + a + b, n - a + b].map(|p| p * 0.5);
        for i in [0, 1, 2, 0, 2, 3] {
            v.extend_from_slice(&[c[i].x, c[i].y, c[i].z, n.x, n.y, n.z]);
        }
    }
    v
}

unsafe fn compile(gl: &glow::Context, kind: u32, src: &str) -> Result<glow::Shader> {
    unsafe {
        let shader = gl.create_shader(kind).map_err(|e| anyhow!(e))?;
        gl.shader_source(shader, src);
        gl.compile_shader(shader);
        if !gl.get_shader_compile_status(shader) {
            return Err(anyhow!("shader: {}", gl.get_shader_info_log(shader)));
        }
        Ok(shader)
    }
}

impl Cube {
    pub fn new(gl: &glow::Context) -> Result<Self> {
        unsafe {
            let program = gl.create_program().map_err(|e| anyhow!(e))?;
            let vs = compile(gl, glow::VERTEX_SHADER, VERTEX)?;
            let fs = compile(gl, glow::FRAGMENT_SHADER, FRAGMENT)?;
            gl.attach_shader(program, vs);
            gl.attach_shader(program, fs);
            gl.link_program(program);
            if !gl.get_program_link_status(program) {
                return Err(anyhow!("link: {}", gl.get_program_info_log(program)));
            }
            gl.delete_shader(vs);
            gl.delete_shader(fs);

            let data = faces();
            let vao = gl.create_vertex_array().map_err(|e| anyhow!(e))?;
            let vbo = gl.create_buffer().map_err(|e| anyhow!(e))?;
            gl.bind_vertex_array(Some(vao));
            gl.bind_buffer(glow::ARRAY_BUFFER, Some(vbo));
            let bytes: Vec<u8> = data.iter().flat_map(|f| f.to_le_bytes()).collect();
            gl.buffer_data_u8_slice(glow::ARRAY_BUFFER, &bytes, glow::STATIC_DRAW);
            gl.enable_vertex_attrib_array(0);
            gl.vertex_attrib_pointer_f32(0, 3, glow::FLOAT, false, 24, 0);
            gl.enable_vertex_attrib_array(1);
            gl.vertex_attrib_pointer_f32(1, 3, glow::FLOAT, false, 24, 12);
            gl.bind_vertex_array(None);

            let loc = |name: &str| {
                gl.get_uniform_location(program, name)
                    .ok_or_else(|| anyhow!("no uniform {name}"))
            };
            Ok(Self {
                program,
                vao,
                vbo,
                count: (data.len() / 6) as i32,
                u_mvp: loc("u_mvp")?,
                u_model: loc("u_model")?,
                u_color: loc("u_color")?,
            })
        }
    }

    /// Draws `instances` cubes in a grid (a rough stand-in for walls and
    /// furniture), turned by `yaw`/`pitch`, into the full viewport.
    pub fn draw(&self, gl: &glow::Context, size: (u32, u32), yaw: f32, pitch: f32, instances: u32) {
        let aspect = size.0 as f32 / size.1.max(1) as f32;
        let side = (instances as f32).sqrt().ceil().max(1.0) as u32;
        let spread = side as f32 * 1.4;
        let proj = opengl::perspective(45f32.to_radians(), aspect, 0.1, 100.0);
        let view = look_at_mat4(Vec3::new(0.0, 0.0, 2.5 + spread * 1.2), Vec3::ZERO, Vec3::Y);
        let world = Mat4::from_rotation_x(pitch) * Mat4::from_rotation_y(yaw);
        unsafe {
            gl.viewport(0, 0, size.0 as i32, size.1 as i32);
            gl.enable(glow::DEPTH_TEST);
            gl.enable(glow::CULL_FACE);
            gl.clear_color(0.06, 0.08, 0.11, 1.0);
            gl.clear(glow::COLOR_BUFFER_BIT | glow::DEPTH_BUFFER_BIT);
            gl.use_program(Some(self.program));
            gl.bind_vertex_array(Some(self.vao));
            for i in 0..instances {
                let (cx, cy) = (i % side, i / side);
                let offset = Vec3::new(
                    (cx as f32 - (side - 1) as f32 / 2.0) * 1.4,
                    (cy as f32 - (side - 1) as f32 / 2.0) * 1.4,
                    0.0,
                );
                let model = world * Mat4::from_translation(offset);
                let mvp = proj * view * model;
                gl.uniform_matrix_4_f32_slice(Some(&self.u_mvp), false, &mvp.to_cols_array());
                gl.uniform_matrix_4_f32_slice(Some(&self.u_model), false, &model.to_cols_array());
                let hue = i as f32 / instances.max(1) as f32;
                gl.uniform_3_f32(Some(&self.u_color), 0.3 + 0.6 * hue, 0.55, 0.9 - 0.5 * hue);
                gl.draw_arrays(glow::TRIANGLES, 0, self.count);
            }
            gl.bind_vertex_array(None);
            gl.disable(glow::DEPTH_TEST);
            gl.disable(glow::CULL_FACE);
        }
    }

    pub fn destroy(&self, gl: &glow::Context) {
        unsafe {
            gl.delete_program(self.program);
            gl.delete_vertex_array(self.vao);
            gl.delete_buffer(self.vbo);
        }
    }
}
