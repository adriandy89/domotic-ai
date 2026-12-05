//! What the display keeps on the SD card (`/var/lib/domotic-display`):
//! the last snapshot, the plan image and the last live data, so a restart
//! without network still draws the home. Writes are atomic (temp file +
//! rename); live data at most once a minute, to spare the card.

use crate::contract::Snapshot;
use crate::model::HomeState;
use serde_json::{Map, Value, json};
use std::fs;
use std::io::Write;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const DATA_EVERY: Duration = Duration::from_secs(60);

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

    /// Forget the home (the display was unlinked). The PIN tries stay.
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
