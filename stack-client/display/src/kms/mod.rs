//! The screen without X11 or Wayland: DRM/KMS for the output, GBM for the
//! buffers, EGL for an OpenGL ES 3 context (Panfrost on the Mali-G31).
//! libEGL and libgbm are loaded at run time.

mod gbm;

use anyhow::{Context, Result, anyhow, bail};
use drm::buffer::{Buffer, DrmFourcc, Handle as BufferHandle};
use drm::control::{
    Device as ControlDevice, Mode, ModeTypeFlags, PageFlipFlags, connector, crtc, framebuffer,
    property,
};
use gbm::{Bo, Gbm};
use khronos_egl as egl;
use std::collections::HashMap;
use std::ffi::c_void;
use std::fs::{File, OpenOptions};
use std::num::NonZeroU32;
use std::os::fd::{AsFd, AsRawFd, BorrowedFd};
use std::sync::Arc;

/// An open DRM card.
pub struct Card(File);

impl AsFd for Card {
    fn as_fd(&self) -> BorrowedFd<'_> {
        self.0.as_fd()
    }
}
impl drm::Device for Card {}
impl ControlDevice for Card {}

/// How the screen is turned off.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OffMethod {
    /// The connector's DPMS property: the HDMI signal stops.
    Dpms,
    /// The CRTC is disabled: the HDMI signal stops.
    Crtc,
    /// The signal stays, the picture is black (for screens that show
    /// "No signal" instead of sleeping).
    Black,
}

impl OffMethod {
    pub fn parse(value: &str) -> Result<Self> {
        match value {
            "dpms" => Ok(Self::Dpms),
            "crtc" => Ok(Self::Crtc),
            "black" => Ok(Self::Black),
            other => bail!("SCREEN_OFF must be dpms, crtc or black, not {other:?}"),
        }
    }
}

/// A connected output: connector, CRTC and mode.
#[derive(Clone, Debug)]
pub struct Output {
    pub connector: connector::Handle,
    pub name: String,
    pub crtc: crtc::Handle,
    pub mode: Mode,
    pub modes: Vec<String>,
    dpms: Option<property::Handle>,
}

fn open_card(path: &str) -> Result<Card> {
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .open(path)
        .with_context(|| format!("cannot open {path}"))?;
    Ok(Card(file))
}

fn mode_label(mode: &Mode) -> String {
    let (w, h) = mode.size();
    format!("{w}x{h}@{}", mode.vrefresh())
}

/// The first connected output of `card`, with its preferred mode (or the
/// one named in `want`, as `WxH`).
fn find_output(card: &Card, want: Option<&str>) -> Result<Output> {
    let res = card.resource_handles().context("not a KMS card")?;
    for &handle in res.connectors() {
        let info = card.get_connector(handle, true)?;
        if info.state() != connector::State::Connected || info.modes().is_empty() {
            continue;
        }
        let modes: Vec<String> = info.modes().iter().map(mode_label).collect();
        let mode = match want {
            Some(w) => *info
                .modes()
                .iter()
                .find(|m| {
                    let (x, y) = m.size();
                    format!("{x}x{y}") == w
                })
                .ok_or_else(|| anyhow!("mode {w} not offered (offered: {modes:?})"))?,
            None => *info
                .modes()
                .iter()
                .find(|m| m.mode_type().contains(ModeTypeFlags::PREFERRED))
                .unwrap_or(&info.modes()[0]),
        };
        let encoder = info
            .current_encoder()
            .or_else(|| info.encoders().first().copied())
            .ok_or_else(|| anyhow!("connector without encoder"))?;
        let enc = card.get_encoder(encoder)?;
        let crtc = enc
            .crtc()
            .or_else(|| res.filter_crtcs(enc.possible_crtcs()).first().copied())
            .ok_or_else(|| anyhow!("no CRTC for the connector"))?;
        let dpms = card
            .get_properties(handle)?
            .as_hashmap(card)?
            .get("DPMS")
            .map(|p| p.handle());
        return Ok(Output {
            connector: handle,
            name: format!("{:?}-{}", info.interface(), info.interface_id()),
            crtc,
            mode,
            modes,
            dpms,
        });
    }
    bail!("no connected output")
}

/// The display card (the one with a connected output) among /dev/dri/card*.
pub fn open_display(want_mode: Option<&str>) -> Result<(Card, Output)> {
    let mut why = Vec::new();
    for i in 0..8 {
        let path = format!("/dev/dri/card{i}");
        if !std::path::Path::new(&path).exists() {
            continue;
        }
        match open_card(&path).and_then(|c| find_output(&c, want_mode).map(|o| (c, o))) {
            Ok(found) => return Ok(found),
            Err(e) => why.push(format!("{path}: {e:#}")),
        }
    }
    bail!("no display found ({})", why.join("; "))
}

struct ScanoutBuffer {
    size: (u32, u32),
    pitch: u32,
    handle: u32,
}

impl Buffer for ScanoutBuffer {
    fn size(&self) -> (u32, u32) {
        self.size
    }
    fn format(&self) -> DrmFourcc {
        DrmFourcc::Xrgb8888
    }
    fn pitch(&self) -> u32 {
        self.pitch
    }
    fn handle(&self) -> BufferHandle {
        BufferHandle::from(NonZeroU32::new(self.handle).expect("GBM buffer without handle"))
    }
}

type Egl = egl::DynamicInstance<egl::EGL1_5>;
const PLATFORM_GBM_KHR: egl::Enum = 0x31D7;

/// The screen: an OpenGL ES context whose frames go to the output.
pub struct Screen {
    pub output: Output,
    gl: Arc<glow::Context>,
    egl: Egl,
    egl_display: egl::Display,
    egl_surface: egl::Surface,
    egl_context: egl::Context,
    gbm_surface: *mut c_void,
    on_screen: Option<Bo>,
    framebuffers: HashMap<usize, framebuffer::Handle>,
    mode_set: bool,
    off: OffMethod,
    powered: bool,
    pub renderer: String,
    // Last: EGL and the surfaces above use them.
    gbm: Gbm,
    card: Card,
}

impl Screen {
    pub fn open(off: OffMethod, want_mode: Option<&str>) -> Result<Self> {
        let (card, output) = open_display(want_mode)?;
        let (w, h) = output.mode.size();
        let (w, h) = (u32::from(w), u32::from(h));
        let gbm = Gbm::new(card.0.as_raw_fd())?;
        let gbm_surface = gbm.create_surface(w, h)?;

        let egl =
            unsafe { Egl::load_required() }.map_err(|e| anyhow!("cannot load libEGL: {e}"))?;
        let egl_display = unsafe {
            egl.get_platform_display(PLATFORM_GBM_KHR, gbm.device_ptr(), &[egl::ATTRIB_NONE])
        }
        .context("eglGetPlatformDisplay(GBM)")?;
        egl.initialize(egl_display).context("eglInitialize")?;
        egl.bind_api(egl::OPENGL_ES_API).context("eglBindAPI")?;

        let attrs = [
            egl::SURFACE_TYPE,
            egl::WINDOW_BIT,
            egl::RENDERABLE_TYPE,
            egl::OPENGL_ES3_BIT,
            egl::RED_SIZE,
            8,
            egl::GREEN_SIZE,
            8,
            egl::BLUE_SIZE,
            8,
            egl::DEPTH_SIZE,
            16,
            egl::NONE,
        ];
        let mut configs = Vec::with_capacity(64);
        egl.choose_config(egl_display, &attrs, &mut configs)
            .context("eglChooseConfig")?;
        let config = configs
            .into_iter()
            .find(|&c| {
                egl.get_config_attrib(egl_display, c, egl::NATIVE_VISUAL_ID)
                    .is_ok_and(|v| v as u32 == gbm::FORMAT_XRGB8888)
            })
            .ok_or_else(|| anyhow!("no EGL config for XRGB8888"))?;
        let egl_context = egl
            .create_context(
                egl_display,
                config,
                None,
                &[egl::CONTEXT_MAJOR_VERSION, 3, egl::NONE],
            )
            .context("eglCreateContext (GLES 3)")?;
        let egl_surface = unsafe {
            egl.create_platform_window_surface(
                egl_display,
                config,
                gbm_surface,
                &[egl::ATTRIB_NONE],
            )
        }
        .context("eglCreatePlatformWindowSurface")?;
        egl.make_current(
            egl_display,
            Some(egl_surface),
            Some(egl_surface),
            Some(egl_context),
        )
        .context("eglMakeCurrent")?;

        let gl = unsafe {
            glow::Context::from_loader_function(|name| {
                egl.get_proc_address(name)
                    .map_or(std::ptr::null(), |f| f as *const c_void)
            })
        };
        let renderer = unsafe {
            use glow::HasContext;
            format!(
                "{} / {}",
                gl.get_parameter_string(glow::RENDERER),
                gl.get_parameter_string(glow::VERSION)
            )
        };

        Ok(Self {
            output,
            gl: Arc::new(gl),
            egl,
            egl_display,
            egl_surface,
            egl_context,
            gbm_surface,
            on_screen: None,
            framebuffers: HashMap::new(),
            mode_set: false,
            off,
            powered: true,
            renderer,
            gbm,
            card,
        })
    }

    pub fn size(&self) -> (u32, u32) {
        let (w, h) = self.output.mode.size();
        (u32::from(w), u32::from(h))
    }

    pub fn gl(&self) -> &Arc<glow::Context> {
        &self.gl
    }

    pub fn is_on(&self) -> bool {
        self.powered
    }

    fn framebuffer(&mut self, bo: Bo) -> Result<framebuffer::Handle> {
        if let Some(&fb) = self.framebuffers.get(&(bo.ptr as usize)) {
            return Ok(fb);
        }
        let buffer = ScanoutBuffer {
            size: (bo.width, bo.height),
            pitch: bo.stride,
            handle: bo.handle,
        };
        let fb = self
            .card
            .add_framebuffer(&buffer, 24, 32)
            .context("drmModeAddFB")?;
        self.framebuffers.insert(bo.ptr as usize, fb);
        Ok(fb)
    }

    /// Shows the frame just drawn. Waits for the flip (vsync), so a
    /// continuous animation runs at the screen's refresh rate at most.
    pub fn present(&mut self) -> Result<()> {
        self.egl
            .swap_buffers(self.egl_display, self.egl_surface)
            .context("eglSwapBuffers")?;
        let bo = self.gbm.lock_front(self.gbm_surface)?;
        let fb = self.framebuffer(bo)?;
        if !self.mode_set {
            self.card
                .set_crtc(
                    self.output.crtc,
                    Some(fb),
                    (0, 0),
                    &[self.output.connector],
                    Some(self.output.mode),
                )
                .context("drmModeSetCrtc")?;
            self.mode_set = true;
        } else {
            self.card
                .page_flip(self.output.crtc, fb, PageFlipFlags::EVENT, None)
                .context("drmModePageFlip")?;
            // Blocks until the flip is done (the fd is blocking).
            let _ = self.card.receive_events().context("DRM events")?.count();
        }
        if let Some(prev) = self.on_screen.replace(bo) {
            self.gbm.release(self.gbm_surface, prev);
        }
        Ok(())
    }

    /// Turns the screen off or on. Off with `Black`, the caller draws black.
    pub fn set_power(&mut self, on: bool) -> Result<()> {
        if on == self.powered {
            return Ok(());
        }
        match self.off {
            OffMethod::Dpms => {
                let prop = self
                    .output
                    .dpms
                    .ok_or_else(|| anyhow!("the connector has no DPMS property"))?;
                // DRM_MODE_DPMS_ON = 0, DRM_MODE_DPMS_OFF = 3
                self.card
                    .set_property(self.output.connector, prop, if on { 0 } else { 3 })
                    .context("set DPMS")?;
            }
            OffMethod::Crtc => {
                if on {
                    // The next frame sets the mode again.
                    self.mode_set = false;
                } else {
                    self.card
                        .set_crtc(self.output.crtc, None, (0, 0), &[], None)
                        .context("disable CRTC")?;
                }
            }
            OffMethod::Black => {}
        }
        self.powered = on;
        Ok(())
    }

    pub fn off_method(&self) -> OffMethod {
        self.off
    }
}

impl Drop for Screen {
    fn drop(&mut self) {
        let _ = self.egl.make_current(self.egl_display, None, None, None);
        let _ = self.egl.destroy_surface(self.egl_display, self.egl_surface);
        let _ = self.egl.destroy_context(self.egl_display, self.egl_context);
        let _ = self.egl.terminate(self.egl_display);
        for fb in self.framebuffers.values() {
            let _ = self.card.destroy_framebuffer(*fb);
        }
        if let Some(bo) = self.on_screen.take() {
            self.gbm.release(self.gbm_surface, bo);
        }
        self.gbm.destroy_surface(self.gbm_surface);
    }
}

/// What `domotic-display info` prints: cards, outputs and modes.
pub fn describe() -> String {
    let mut out = String::new();
    for i in 0..8 {
        let path = format!("/dev/dri/card{i}");
        if !std::path::Path::new(&path).exists() {
            continue;
        }
        match open_card(&path).and_then(|c| find_output(&c, None)) {
            Ok(o) => out.push_str(&format!(
                "{path}: {} preferred {} modes {:?} dpms={}\n",
                o.name,
                mode_label(&o.mode),
                o.modes,
                o.dpms.is_some()
            )),
            Err(e) => out.push_str(&format!("{path}: {e:#}\n")),
        }
    }
    out
}
