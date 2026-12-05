//! The few libgbm calls a KMS scan-out surface needs, loaded at run time
//! (dlopen): the binary has no link-time dependency on the Pi's Mesa.

use anyhow::{Context, Result, bail};
use libloading::Library;
use std::ffi::c_void;
use std::os::fd::RawFd;

/// DRM_FORMAT_XRGB8888 (`XR24`), what the display plane scans out.
pub const FORMAT_XRGB8888: u32 = u32::from_le_bytes(*b"XR24");
const BO_USE_SCANOUT: u32 = 1 << 0;
const BO_USE_RENDERING: u32 = 1 << 2;

#[repr(C)]
#[derive(Clone, Copy)]
union BoHandle {
    ptr: *mut c_void,
    s32: i32,
    u32_: u32,
    s64: i64,
    u64_: u64,
}

type CreateDevice = unsafe extern "C" fn(fd: i32) -> *mut c_void;
type DeviceDestroy = unsafe extern "C" fn(*mut c_void);
type SurfaceCreate = unsafe extern "C" fn(*mut c_void, u32, u32, u32, u32) -> *mut c_void;
type SurfaceDestroy = unsafe extern "C" fn(*mut c_void);
type LockFront = unsafe extern "C" fn(*mut c_void) -> *mut c_void;
type Release = unsafe extern "C" fn(*mut c_void, *mut c_void);
type BoU32 = unsafe extern "C" fn(*mut c_void) -> u32;
type BoHandleFn = unsafe extern "C" fn(*mut c_void) -> BoHandle;

/// A locked front buffer, ready to scan out.
#[derive(Clone, Copy, Debug)]
pub struct Bo {
    pub ptr: *mut c_void,
    pub width: u32,
    pub height: u32,
    pub stride: u32,
    pub handle: u32,
}

pub struct Gbm {
    device: *mut c_void,
    device_destroy: DeviceDestroy,
    surface_create: SurfaceCreate,
    surface_destroy: SurfaceDestroy,
    lock_front: LockFront,
    release: Release,
    bo_width: BoU32,
    bo_height: BoU32,
    bo_stride: BoU32,
    bo_handle: BoHandleFn,
    // Last: the functions above point into it.
    _lib: Library,
}

macro_rules! sym {
    ($lib:expr, $name:literal) => {
        *unsafe { $lib.get(concat!($name, "\0").as_bytes()) }
            .with_context(|| format!("libgbm has no {}", $name))?
    };
}

impl Gbm {
    /// Opens libgbm and a GBM device on the DRM card `fd` (kept open by the caller).
    pub fn new(fd: RawFd) -> Result<Self> {
        let lib = unsafe { Library::new("libgbm.so.1") }.context("cannot load libgbm.so.1")?;
        let create: CreateDevice = sym!(lib, "gbm_create_device");
        let device = unsafe { create(fd) };
        if device.is_null() {
            bail!("gbm_create_device failed");
        }
        Ok(Self {
            device,
            device_destroy: sym!(lib, "gbm_device_destroy"),
            surface_create: sym!(lib, "gbm_surface_create"),
            surface_destroy: sym!(lib, "gbm_surface_destroy"),
            lock_front: sym!(lib, "gbm_surface_lock_front_buffer"),
            release: sym!(lib, "gbm_surface_release_buffer"),
            bo_width: sym!(lib, "gbm_bo_get_width"),
            bo_height: sym!(lib, "gbm_bo_get_height"),
            bo_stride: sym!(lib, "gbm_bo_get_stride"),
            bo_handle: sym!(lib, "gbm_bo_get_handle"),
            _lib: lib,
        })
    }

    /// The native display for EGL (`EGL_PLATFORM_GBM_KHR`).
    pub fn device_ptr(&self) -> *mut c_void {
        self.device
    }

    /// A scan-out surface for EGL to render into.
    pub fn create_surface(&self, width: u32, height: u32) -> Result<*mut c_void> {
        let surface = unsafe {
            (self.surface_create)(
                self.device,
                width,
                height,
                FORMAT_XRGB8888,
                BO_USE_SCANOUT | BO_USE_RENDERING,
            )
        };
        if surface.is_null() {
            bail!("gbm_surface_create {width}x{height} failed");
        }
        Ok(surface)
    }

    pub fn destroy_surface(&self, surface: *mut c_void) {
        unsafe { (self.surface_destroy)(surface) }
    }

    /// The buffer EGL just finished (call after `eglSwapBuffers`).
    pub fn lock_front(&self, surface: *mut c_void) -> Result<Bo> {
        let ptr = unsafe { (self.lock_front)(surface) };
        if ptr.is_null() {
            bail!("gbm_surface_lock_front_buffer failed");
        }
        Ok(Bo {
            ptr,
            width: unsafe { (self.bo_width)(ptr) },
            height: unsafe { (self.bo_height)(ptr) },
            stride: unsafe { (self.bo_stride)(ptr) },
            handle: unsafe { (self.bo_handle)(ptr).u32_ },
        })
    }

    /// Gives a buffer back to the surface once it is no longer on screen.
    pub fn release(&self, surface: *mut c_void, bo: Bo) {
        unsafe { (self.release)(surface, bo.ptr) }
    }
}

impl Drop for Gbm {
    fn drop(&mut self) {
        unsafe { (self.device_destroy)(self.device) }
    }
}
