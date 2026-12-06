//! What the display keeps on the SD card (`/var/lib/domotic-display`):
//! the last snapshot, the plan image and the last live data, so a restart
//! without network still draws the home. Writes are atomic (temp file +
//! rename); live data at most once a minute, to spare the card.

use crate::contract::Snapshot;
use crate::lens::Lens;
use crate::model::HomeState;
use serde_json::{Map, Value, json};
use std::fs;
use std::io::Write;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const DATA_EVERY: Duration = Duration::from_secs(60);
/// A device picture larger than this is not one: neither fetched nor kept.
pub const PHOTO_MAX: u64 = 512 << 10;
const PHOTOS: &str = "photos";

/// A stable file name for a picture's URL (FNV-1a: the same across runs and
/// builds, unlike std's hasher). The URL is kept beside it and checked, so a
/// collision shows no wrong picture.
fn photo_name(url: &str) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in url.as_bytes() {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{h:016x}")
}

pub struct Cache {
    dir: PathBuf,
    data_written: Option<Instant>,
}

fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension("tmp");
    {
        // Only the display's user reads what the home looks like.
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    fs::rename(&tmp, path)
}

impl Cache {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            data_written: None,
        }
    }

    fn path(&self, name: &str) -> PathBuf {
        self.dir.join(name)
    }

    fn ensure_dir(&self) -> std::io::Result<()> {
        fs::create_dir_all(&self.dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&self.dir, fs::Permissions::from_mode(0o700))?;
        }
        Ok(())
    }

    /// The cached snapshot with the cached live data on top (when both
    /// belong to the same revision).
    pub fn load(&self) -> Option<Snapshot> {
        let raw = fs::read(self.path("snapshot.json")).ok()?;
        let mut snapshot: Snapshot = serde_json::from_slice(&raw).ok()?;
        if let Ok(data) = fs::read(self.path("data.json"))
            && let Ok(v) = serde_json::from_slice::<Value>(&data)
            && v["revision"] == json!(snapshot.revision)
            && let Some(devices) = v["devices"].as_object()
        {
            for d in &mut snapshot.devices {
                if let Some(Value::Object(values)) = devices.get(&d.id) {
                    d.data = values.clone();
                }
            }
        }
        Some(snapshot)
    }

    pub fn save_snapshot(&self, raw: &[u8]) -> std::io::Result<()> {
        self.ensure_dir()?;
        write_atomic(&self.path("snapshot.json"), raw)
    }

    /// The live data, if the last write was more than a minute ago (or `force`).
    pub fn save_data(
        &mut self,
        state: &HomeState,
        now: Instant,
        force: bool,
    ) -> std::io::Result<bool> {
        if !force
            && self
                .data_written
                .is_some_and(|t| now.duration_since(t) < DATA_EVERY)
        {
            return Ok(false);
        }
        let devices: Map<String, Value> = state
            .devices()
            .iter()
            .map(|d| (d.id.clone(), Value::Object(d.data.clone())))
            .collect();
        let body = json!({ "revision": state.snapshot.revision, "devices": devices });
        self.ensure_dir()?;
        write_atomic(&self.path("data.json"), body.to_string().as_bytes())?;
        self.data_written = Some(now);
        Ok(true)
    }

    /// The plan image cached for `url`.
    pub fn image(&self, url: &str) -> Option<Vec<u8>> {
        (fs::read_to_string(self.path("plan.url")).ok()? == url)
            .then(|| fs::read(self.path("plan.img")).ok())
            .flatten()
    }

    pub fn save_image(&self, url: &str, bytes: &[u8]) -> std::io::Result<()> {
        self.ensure_dir()?;
        write_atomic(&self.path("plan.img"), bytes)?;
        write_atomic(&self.path("plan.url"), url.as_bytes())
    }

    /// The plan image did not decode: never try it again.
    pub fn forget_image(&self) {
        for name in ["plan.img", "plan.url"] {
            let _ = fs::remove_file(self.path(name));
        }
    }

    fn photos_dir(&self) -> PathBuf {
        self.dir.join(PHOTOS)
    }

    /// The device picture cached for `url`.
    pub fn photo(&self, url: &str) -> Option<Vec<u8>> {
        let base = self.photos_dir().join(photo_name(url));
        (fs::read_to_string(base.with_extension("url")).ok()? == url)
            .then(|| fs::read(base.with_extension("img")).ok())
            .flatten()
    }

    pub fn save_photo(&self, url: &str, bytes: &[u8]) -> std::io::Result<()> {
        if bytes.len() as u64 > PHOTO_MAX {
            return Err(std::io::Error::other("picture too large"));
        }
        self.ensure_dir()?;
        let dir = self.photos_dir();
        fs::create_dir_all(&dir)?;
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&dir, fs::Permissions::from_mode(0o700))?;
        }
        let base = dir.join(photo_name(url));
        write_atomic(&base.with_extension("img"), bytes)?;
        write_atomic(&base.with_extension("url"), url.as_bytes())
    }

    /// A cached picture that did not decode: never tried again from here.
    pub fn forget_photo(&self, url: &str) {
        let base = self.photos_dir().join(photo_name(url));
        for ext in ["img", "url"] {
            let _ = fs::remove_file(base.with_extension(ext));
        }
    }

    /// Drops every cached picture but those of `urls` (the home's devices).
    pub fn keep_photos(&self, urls: &[String]) {
        let keep: std::collections::HashSet<String> = urls.iter().map(|u| photo_name(u)).collect();
        let Ok(entries) = fs::read_dir(self.photos_dir()) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("");
            if !keep.contains(stem) {
                let _ = fs::remove_file(&path);
            }
        }
    }

    /// Wrong PIN tries since the last right one (0 when none saved).
    pub fn pin_failures(&self) -> u32 {
        fs::read_to_string(self.path("pin.json"))
            .ok()
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .and_then(|v| v["failures"].as_u64())
            .map_or(0, |n| n.min(u32::MAX as u64) as u32)
    }

    pub fn save_pin_failures(&self, failures: u32) -> std::io::Result<()> {
        self.ensure_dir()?;
        write_atomic(
            &self.path("pin.json"),
            json!({ "failures": failures }).to_string().as_bytes(),
        )
    }

    /// The saved preferences (`prefs.json`), an empty object when none.
    fn prefs(&self) -> Value {
        fs::read_to_string(self.path("prefs.json"))
            .ok()
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .filter(Value::is_object)
            .unwrap_or_else(|| json!({}))
    }

    /// Saves one preference, keeping the others.
    fn save_pref(&self, key: &str, value: Value) -> std::io::Result<()> {
        self.ensure_dir()?;
        let mut prefs = self.prefs();
        prefs[key] = value;
        write_atomic(&self.path("prefs.json"), prefs.to_string().as_bytes())
    }

    /// Whether the maps show the devices' names (true when none saved).
    pub fn show_names(&self) -> bool {
        self.prefs()["names"].as_bool().unwrap_or(true)
    }

    pub fn save_show_names(&self, on: bool) -> std::io::Result<()> {
        self.save_pref("names", json!(on))
    }

    /// The 3D view's lens (none when none saved, or one unknown).
    pub fn lens(&self) -> Lens {
        self.prefs()["lens"]
            .as_str()
            .map_or(Lens::Off, Lens::from_key)
    }

    pub fn save_lens(&self, lens: Lens) -> std::io::Result<()> {
        self.save_pref("lens", json!(lens.key()))
    }

    /// Forget the home (the display was unlinked). The PIN tries and the
    /// preferences stay.
    pub fn wipe(&self) {
        for name in [
            "snapshot.json",
            "data.json",
            "plan.img",
            "plan.url",
            "snapshot.tmp",
            "data.tmp",
            "plan.tmp",
        ] {
            let _ = fs::remove_file(self.path(name));
        }
        let _ = fs::remove_dir_all(self.photos_dir());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Vec<u8> {
        let path = format!(
            "{}/contract/fixtures/snapshot.v1.json",
            env!("CARGO_MANIFEST_DIR")
        );
        fs::read(path).unwrap()
    }

    fn temp_dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!(
            "domotic-display-test-{name}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn a_saved_snapshot_and_its_live_data_come_back() {
        let dir = temp_dir("roundtrip");
        let mut cache = Cache::new(dir.clone());
        assert!(cache.load().is_none());
        cache.save_snapshot(&fixture()).unwrap();
        let mut state = HomeState::new(cache.load().unwrap());
        let id = state.devices()[0].id.clone();
        state.apply(&crate::contract::StreamEvent::SensorData {
            device_id: id.clone(),
            timestamp: json!(1),
            data: json!({"state": "OFF"}).as_object().unwrap().clone(),
        });
        let t0 = Instant::now();
        assert!(cache.save_data(&state, t0, false).unwrap());
        // Throttled: a second write within the minute is skipped.
        assert!(
            !cache
                .save_data(&state, t0 + Duration::from_secs(5), false)
                .unwrap()
        );
        let loaded = cache.load().unwrap();
        let d = loaded.devices.iter().find(|d| d.id == id).unwrap();
        assert_eq!(d.data["state"], json!("OFF"));
        cache.wipe();
        assert!(cache.load().is_none());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn the_image_is_only_reused_for_the_same_url() {
        let dir = temp_dir("image");
        let cache = Cache::new(dir.clone());
        cache.save_image("https://a/plan.jpg", b"jpeg").unwrap();
        use std::os::unix::fs::PermissionsExt;
        for name in ["plan.img", "plan.url"] {
            let mode = fs::metadata(dir.join(name)).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600, "{name}");
        }
        assert_eq!(
            cache.image("https://a/plan.jpg").as_deref(),
            Some(&b"jpeg"[..])
        );
        assert_eq!(cache.image("https://b/plan.jpg"), None);
        cache.forget_image();
        assert_eq!(cache.image("https://a/plan.jpg"), None);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn device_pictures_come_back_by_url_and_only_the_kept_ones_stay() {
        let dir = temp_dir("photos");
        let cache = Cache::new(dir.clone());
        let (a, b) = ("https://x/a.png", "https://x/b.png");
        assert_eq!(cache.photo(a), None);
        cache.save_photo(a, b"png-a").unwrap();
        cache.save_photo(b, b"png-b").unwrap();
        assert_eq!(cache.photo(a).as_deref(), Some(&b"png-a"[..]));
        assert_eq!(cache.photo("https://x/c.png"), None);
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(dir.join("photos"))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o700);
        // Gone from the home: gone from the card.
        cache.keep_photos(&[b.to_string()]);
        assert_eq!(cache.photo(a), None);
        assert_eq!(cache.photo(b).as_deref(), Some(&b"png-b"[..]));
        cache.forget_photo(b);
        assert_eq!(cache.photo(b), None);
        // Unlinked: none left.
        cache.save_photo(a, b"png-a").unwrap();
        cache.wipe();
        assert_eq!(cache.photo(a), None);
        assert!(!dir.join("photos").exists());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_picture_too_big_is_not_kept() {
        let dir = temp_dir("photo-big");
        let cache = Cache::new(dir.clone());
        let big = vec![0u8; PHOTO_MAX as usize + 1];
        assert!(cache.save_photo("https://x/big.png", &big).is_err());
        assert_eq!(cache.photo("https://x/big.png"), None);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn the_names_preference_survives_a_restart_and_an_unlink() {
        let dir = temp_dir("prefs");
        let cache = Cache::new(dir.clone());
        assert!(cache.show_names(), "names are shown until hidden");
        cache.save_show_names(false).unwrap();
        assert!(!Cache::new(dir.clone()).show_names());
        cache.wipe();
        assert!(!cache.show_names(), "unlinking keeps the preference");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn the_lens_survives_a_restart_and_an_unlink_beside_the_names() {
        let dir = temp_dir("lens");
        let cache = Cache::new(dir.clone());
        assert_eq!(cache.lens(), Lens::Off, "no lens until one is picked");
        cache.save_lens(Lens::Presence).unwrap();
        cache.save_show_names(false).unwrap();
        let again = Cache::new(dir.clone());
        assert_eq!(again.lens(), Lens::Presence, "saving the names kept it");
        assert!(!again.show_names());
        cache.save_lens(Lens::Security).unwrap();
        assert!(!cache.show_names(), "saving the lens kept the names");
        cache.wipe();
        assert_eq!(cache.lens(), Lens::Security, "unlinking keeps it");
        fs::write(dir.join("prefs.json"), r#"{"lens": "x-ray"}"#).unwrap();
        assert_eq!(cache.lens(), Lens::Off);
        fs::write(dir.join("prefs.json"), "[1, 2]").unwrap();
        assert!(cache.show_names());
        cache.save_lens(Lens::Presence).unwrap();
        assert_eq!(cache.lens(), Lens::Presence, "a broken file is replaced");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn wrong_pin_tries_survive_a_restart_and_an_unlink() {
        let dir = temp_dir("pin");
        let cache = Cache::new(dir.clone());
        assert_eq!(cache.pin_failures(), 0);
        cache.save_pin_failures(4).unwrap();
        cache.wipe();
        assert_eq!(Cache::new(dir.clone()).pin_failures(), 4);
        let _ = fs::remove_dir_all(dir);
    }
}
