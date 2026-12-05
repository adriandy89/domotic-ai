//! Debug hooks for testing on the device: in `DISPLAY_DEBUG_DIR`, a file
//! `shot` asks for a screenshot (`screen.ppm`) and a file `tap` holding
//! `x y` (0..1) taps there, `x1 y1 x2 y2` drags from one to the other. Whoever can write that directory drives the
//! touchscreen, locks included, so the hooks are compiled in only with the
//! cargo feature `debug-hooks` (never in the .deb), and they refuse a
//! directory that is not private to this process's user.

use crate::app::log;
use crate::touch::Touch;
use anyhow::{Result, bail};
use glow::HasContext;
use std::fs;
use std::io::Write;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};

pub struct Hooks {
    dir: PathBuf,
}

/// A safe hooks directory: absolute, a real directory, owned by `uid`, and
/// closed to group and others.
fn check_dir(path: &Path, uid: u32) -> Result<()> {
    if !path.is_absolute() {
        bail!("must be an absolute path");
    }
    let meta = fs::symlink_metadata(path)?;
    if !meta.is_dir() {
        bail!("must be a directory, not a link or a file");
    }
    if meta.uid() != uid {
        bail!("must belong to this process's user");
    }
    if meta.mode() & 0o077 != 0 {
        bail!("must be closed to group and others (chmod 700)");
    }
    Ok(())
}

/// `x y` (a tap) or `x1 y1 x2 y2` (a drag), all finite and within 0..1,
/// as the touches to play one per frame.
pub fn parse_gesture(text: &str) -> Option<Vec<Touch>> {
    let v: Vec<f32> = text
        .split_whitespace()
        .map(|s| s.parse().ok())
        .collect::<Option<_>>()?;
    if !v.iter().all(|c| (0.0..=1.0).contains(c)) {
        return None;
    }
    match v[..] {
        [x, y] => Some(vec![Touch::Down { x, y }, Touch::Up]),
        [x1, y1, x2, y2] => {
            let mut out = vec![Touch::Down { x: x1, y: y1 }];
            out.extend((1..=12).map(|i| {
                let k = i as f32 / 12.0;
                Touch::Move {
                    x: x1 + (x2 - x1) * k,
                    y: y1 + (y2 - y1) * k,
                }
            }));
            out.push(Touch::Up);
            Some(out)
        }
        _ => None,
    }
}

impl Hooks {
    pub fn from_env() -> Option<Self> {
        let raw = std::env::var_os("DISPLAY_DEBUG_DIR")?;
        if !cfg!(feature = "debug-hooks") {
            log("DISPLAY_DEBUG_DIR ignored: this build has no debug hooks");
            return None;
        }
        let dir = PathBuf::from(raw);
        let uid = match fs::metadata("/proc/self") {
            Ok(m) => m.uid(),
            Err(e) => {
                log(format!(
                    "debug hooks off: cannot tell this process's user: {e}"
                ));
                return None;
            }
        };
        if let Err(e) = check_dir(&dir, uid) {
            log(format!("debug hooks off: {}: {e:#}", dir.display()));
            return None;
        }
        log(format!(
            "DEBUG HOOKS ON in {}: files there drive the touchscreen",
            dir.display()
        ));
        Some(Self { dir })
    }

    fn take(&self, name: &str) -> Option<String> {
        let p = self.dir.join(name);
        let text = fs::read_to_string(&p).ok()?;
        let _ = fs::remove_file(&p);
        Some(text)
    }

    pub fn shot_requested(&self) -> bool {
        self.take("shot").is_some()
    }

    pub fn gesture(&self) -> Option<Vec<Touch>> {
        let text = self.take("tap")?;
        let gesture = parse_gesture(&text);
        if gesture.is_none() {
            log(format!("debug tap ignored: {:?}", text.trim()));
        }
        gesture
    }

    /// The current framebuffer as `screen.ppm` (0600).
    pub fn save_screen(&self, gl: &glow::Context, size: (u32, u32)) -> Result<()> {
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
        let path = self.dir.join("screen.ppm");
        let tmp = path.with_extension("tmp");
        let _ = fs::remove_file(&tmp);
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&tmp)?;
        f.write_all(&out)?;
        fs::rename(tmp, path)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn gestures_are_taps_or_drags_on_the_screen() {
        assert_eq!(
            parse_gesture("0.5 0.25\n"),
            Some(vec![Touch::Down { x: 0.5, y: 0.25 }, Touch::Up])
        );
        let drag = parse_gesture("0 0 1 0.5").unwrap();
        assert_eq!(drag.first(), Some(&Touch::Down { x: 0.0, y: 0.0 }));
        assert_eq!(drag[drag.len() - 2], Touch::Move { x: 1.0, y: 0.5 });
        assert_eq!(drag.last(), Some(&Touch::Up));
        for bad in [
            "",
            "0.5",
            "0.5 0.5 0.5",
            "NaN 0.5",
            "inf 0",
            "1.5 0.5",
            "-0.1 0",
            "a b",
        ] {
            assert_eq!(parse_gesture(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn the_directory_must_be_private_to_this_user() {
        let uid = fs::metadata("/proc/self").unwrap().uid();
        let dir = std::env::temp_dir().join(format!("domotic-display-dbg-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir(&dir).unwrap();
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();
        assert!(check_dir(&dir, uid).is_ok());
        assert!(check_dir(&dir, uid + 1).is_err(), "someone else's");
        assert!(check_dir(Path::new("dbg"), uid).is_err(), "relative");
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o770)).unwrap();
        assert!(check_dir(&dir, uid).is_err(), "group can write");
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();
        let link = dir.with_extension("link");
        let _ = fs::remove_file(&link);
        std::os::unix::fs::symlink(&dir, &link).unwrap();
        assert!(check_dir(&link, uid).is_err(), "a link");
        let _ = fs::remove_file(&link);
        let _ = fs::remove_dir_all(&dir);
    }
}
