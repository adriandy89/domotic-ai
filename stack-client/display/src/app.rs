//! The display app: network threads (the platform's live stream, snapshot
//! and image, commands; the home hub when configured) feed one UI loop
//! through a channel. One path is active at a time (`hub::path`): the hub
//! when healthy, else the platform, else read-only. The UI draws only when
//! something changed, turns the screen off when told or idle, and starts
//! from the cache so it draws at once, even offline.

use crate::api::{Api, ApiError, SnapshotFetch};
use crate::cache::Cache;
use crate::command;
use crate::config::{Config, Connection};
use crate::contract::{CommandRequest, CommandResponse, Snapshot, StreamEvent};
use crate::debug::Hooks;
use crate::hub::{self, DeviceState, HubCommand, HubEvent, Path};
use crate::i18n::I18n;
use crate::kms::{OffMethod, Screen};
use crate::model::{Applied, HomeState, PENDING_FOR};
use crate::power::{Outcome, Power};
use crate::scene3d::Renderer;
use crate::touch::{self, Orientation, Touch};
use crate::ui::plan::{Photos, PlanImage};
use crate::ui::theme::Theme;
use crate::ui::{self, Conn, Effect, Frame, View};
use anyhow::{Context, Result};
use egui::{Pos2, Rect, ViewportId, pos2, vec2};
use glow::HasContext;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::time::{Duration, Instant};

/// Snapshot revalidation (ETag): device and home changes the stream does not announce.
const REFETCH_EVERY: Duration = Duration::from_secs(5 * 60);
/// While there is no home to draw, the snapshot is tried more often.
const SNAPSHOT_RETRY: Duration = Duration::from_secs(15);
const IMAGE_RETRY_FIRST: Duration = Duration::from_secs(30);
const IMAGE_RETRY_MAX: Duration = Duration::from_secs(10 * 60);
const BACKOFF_MAX: Duration = Duration::from_secs(30);
const IMAGE_MAX_SIDE: u32 = 2048;
/// A small file can claim huge dimensions (a 439 KB PNG of 20000×20000
/// decodes to 400 MB): such images are refused from their header.
const IMAGE_MAX_DIM: u32 = 8192;
const IMAGE_MAX_ALLOC: u64 = 96 << 20;

enum Msg {
    Touch(Touch),
    /// Already cached by the fetch thread.
    Snapshot(Box<Snapshot>),
    SnapshotSame,
    FetchFailed(String),
    Image(String, egui::ColorImage),
    /// The plan image could not be had: try again later.
    ImageFailed(String),
    Photo(String, egui::ColorImage),
    PhotoFailed(String),
    StreamOpen,
    StreamClosed(String),
    Event(StreamEvent),
    CommandDone {
        device_id: String,
        request_id: String,
        result: Result<CommandResponse, String>,
    },
    Unlinked,
    Hub(HubEvent),
}

/// Device pictures, drawn ~40 px wide: 96 leaves room for a denser screen.
const PHOTO_SIDE: u32 = 96;
/// At most this many distinct pictures per home (on screen and on the card).
const PHOTOS_MAX: usize = 200;
/// A picture that could not be had is asked again after this long.
const PHOTO_RETRY: Duration = Duration::from_secs(30 * 60);

enum PhotoJob {
    Fetch(String),
    /// The home's pictures: the card keeps only these.
    Keep(Vec<String>),
}

/// A picture not on screen yet.
enum PhotoSlot {
    Loading,
    Failed(Instant),
}

enum Fetch {
    Snapshot(Option<String>),
    Image {
        url: String,
        cached: Option<Vec<u8>>,
    },
}

pub fn log(msg: impl AsRef<str>) {
    eprintln!("display: {}", msg.as_ref());
}

fn stream_thread(api: Arc<Api>, tx: Sender<Msg>) {
    let mut backoff = Duration::from_secs(1);
    loop {
        let mut opened: Option<Instant> = None;
        let result = api.stream(
            || {
                opened = Some(Instant::now());
                let _ = tx.send(Msg::StreamOpen);
            },
            |event| {
                let _ = tx.send(Msg::Event(event));
            },
        );
        if opened.is_some_and(|t| t.elapsed() > Duration::from_secs(60)) {
            backoff = Duration::from_secs(1);
        }
        let msg = match result {
            Err(ApiError::Unauthorized) => {
                // Revoked: say so, then check now and then (it may be re-enabled).
                if tx.send(Msg::Unlinked).is_err() {
                    return;
                }
                std::thread::sleep(REFETCH_EVERY);
                continue;
            }
            Err(e) => Msg::StreamClosed(e.to_string()),
            Ok(()) => Msg::StreamClosed("closed by the server".into()),
        };
        if tx.send(msg).is_err() {
            return;
        }
        std::thread::sleep(backoff);
        backoff = (backoff * 2).min(BACKOFF_MAX);
    }
}

/// An image from bytes, refused from its header when it would be huge.
fn read_image(bytes: &[u8]) -> Result<image::DynamicImage> {
    let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .context("image")?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(IMAGE_MAX_DIM);
    limits.max_image_height = Some(IMAGE_MAX_DIM);
    limits.max_alloc = Some(IMAGE_MAX_ALLOC);
    reader.limits(limits);
    reader.decode().context("image")
}

fn color_image(rgba: &image::RgbaImage) -> egui::ColorImage {
    egui::ColorImage::from_rgba_unmultiplied(
        [rgba.width() as usize, rgba.height() as usize],
        rgba.as_raw(),
    )
}

fn decode(bytes: &[u8]) -> Result<egui::ColorImage> {
    let img = read_image(bytes).context("plan image")?;
    // `thumbnail`: integer sampling, no full-size float buffer as `resize` has.
    let img = if img.width().max(img.height()) > IMAGE_MAX_SIDE {
        img.thumbnail(IMAGE_MAX_SIDE, IMAGE_MAX_SIDE)
    } else {
        img
    };
    Ok(color_image(&img.to_rgba8()))
}

/// A device picture as a `PHOTO_SIDE` square: scaled to fit, then centred
/// on transparency, so the round marker crops it without stretching it.
fn decode_photo(bytes: &[u8]) -> Result<egui::ColorImage> {
    let img = read_image(bytes)
        .context("device picture")?
        .thumbnail(PHOTO_SIDE, PHOTO_SIDE)
        .to_rgba8();
    let mut square = image::RgbaImage::new(PHOTO_SIDE, PHOTO_SIDE);
    let x = (PHOTO_SIDE - img.width()) / 2;
    let y = (PHOTO_SIDE - img.height()) / 2;
    image::imageops::overlay(&mut square, &img, i64::from(x), i64::from(y));
    Ok(color_image(&square))
}

/// Device pictures, one at a time, apart from the snapshot's thread: twenty
/// downloads at start must not hold the home back. Cached on the card, so a
/// hub without internet still shows them.
fn photo_thread(
    api: Arc<Api>,
    jobs: Receiver<PhotoJob>,
    tx: Sender<Msg>,
    cache: Cache,
    unlinked: Arc<AtomicBool>,
) {
    let mut logged = std::collections::HashSet::new();
    for job in jobs {
        let url = match job {
            PhotoJob::Keep(urls) => {
                if !unlinked.load(Ordering::SeqCst) {
                    cache.keep_photos(&urls);
                }
                continue;
            }
            PhotoJob::Fetch(url) => url,
        };
        let cached = cache.photo(&url);
        let from_cache = cached.is_some();
        let bytes = match cached {
            Some(b) => Ok(b),
            None => api.photo(&url).map_err(|e| anyhow::anyhow!("{e}")),
        };
        let msg = match bytes.and_then(|b| decode_photo(&b).map(|img| (b, img))) {
            Ok((bytes, img)) => {
                if !from_cache
                    && !unlinked.load(Ordering::SeqCst)
                    && let Err(e) = cache.save_photo(&url, &bytes)
                {
                    log(format!("cannot cache a device picture: {e}"));
                }
                Msg::Photo(url, img)
            }
            Err(e) => {
                // Once per picture: a model without one would log forever.
                if logged.insert(url.clone()) {
                    log(format!("device picture {url}: {e:#}"));
                }
                if from_cache {
                    cache.forget_photo(&url);
                }
                Msg::PhotoFailed(url)
            }
        };
        if tx.send(msg).is_err() {
            return;
        }
    }
}

/// `unlinked`: set by the UI on a 401, so an image download still in flight
/// (it carries no token) does not write the wiped cache again.
fn fetch_thread(
    api: Arc<Api>,
    jobs: Receiver<Fetch>,
    tx: Sender<Msg>,
    cache: Cache,
    unlinked: Arc<AtomicBool>,
) {
    for job in jobs {
        let msg = match job {
            Fetch::Snapshot(etag) => match api.snapshot(etag.as_deref()) {
                Ok(SnapshotFetch::New { snapshot, raw }) => {
                    // Here, not on the UI thread: up to 4 MB with an fsync.
                    if let Err(e) = cache.save_snapshot(&raw) {
                        log(format!("cannot cache the snapshot: {e}"));
                    }
                    Msg::Snapshot(snapshot)
                }
                Ok(SnapshotFetch::NotModified) => Msg::SnapshotSame,
                Err(ApiError::Unauthorized) => Msg::Unlinked,
                Err(e) => Msg::FetchFailed(e.to_string()),
            },
            Fetch::Image { url, cached } => {
                let from_cache = cached.is_some();
                let bytes = match cached {
                    Some(b) => Ok(b),
                    None => api.image(&url).map_err(|e| anyhow::anyhow!("{e}")),
                };
                match bytes.and_then(|b| decode(&b).map(|img| (b, img))) {
                    Ok((bytes, img)) => {
                        // Cached only once it decodes: a bad file must not
                        // come back at every start.
                        if !from_cache
                            && !unlinked.load(Ordering::SeqCst)
                            && let Err(e) = cache.save_image(&url, &bytes)
                        {
                            log(format!("cannot cache the plan image: {e}"));
                        }
                        Msg::Image(url, img)
                    }
                    Err(e) => {
                        log(format!("plan image: {e:#}"));
                        if from_cache {
                            cache.forget_image();
                        }
                        Msg::ImageFailed(url)
                    }
                }
            }
        };
        if tx.send(msg).is_err() {
            return;
        }
    }
}

/// Commands one at a time, each with when it was asked: one that waited
/// longer than the screen shows it as on its way is dropped, never sent late.
fn command_thread(api: Arc<Api>, jobs: Receiver<(CommandRequest, Instant)>, tx: Sender<Msg>) {
    for (req, asked) in jobs {
        let result = if asked.elapsed() >= PENDING_FOR {
            Err("EXPIRED".to_string())
        } else {
            match api.command(&req) {
                Err(ApiError::Unauthorized) => {
                    if tx.send(Msg::Unlinked).is_err() {
                        return;
                    }
                    continue;
                }
                Ok(answer) => Ok(answer),
                Err(ApiError::Network(_)) => Err("NETWORK".to_string()),
                Err(ApiError::Uncertain(_)) => Err("UNCERTAIN".to_string()),
                Err(_) => Err("UNKNOWN".to_string()),
            }
        };
        let msg = Msg::CommandDone {
            device_id: req.device_id,
            request_id: req.request_id,
            result,
        };
        if tx.send(msg).is_err() {
            return;
        }
    }
}

struct Runtime {
    config: Config,
    cache: Cache,
    state: Option<HomeState>,
    view: View,
    theme: Theme,
    i18n: I18n,
    conn: Conn,
    unlinked: bool,
    problem: Option<String>,
    image: Option<PlanImage>,
    image_url: Option<String>,
    data_dirty: bool,
    /// Shared with the fetch thread (see `fetch_thread`).
    unlinked_flag: Arc<AtomicBool>,
    /// When to ask for the plan image again, after it failed.
    image_retry_at: Option<Instant>,
    image_backoff: Duration,
    /// Device pictures on screen, by URL, and those still to come.
    photos: Photos,
    photo_slots: HashMap<String, PhotoSlot>,
    photo_jobs: Sender<PhotoJob>,
    fetch: Sender<Fetch>,
    commands: Sender<(CommandRequest, Instant)>,
    /// For the hub threads, started once the home is known.
    tx: Sender<Msg>,
    hub: Option<Sender<HubCommand>>,
    hub_healthy: bool,
    /// The hub has said something (healthy or not) since the start.
    hub_heard: bool,
    /// The hub's latest state per device, applied while it is the path.
    hub_states: HashMap<(String, String), DeviceState>,
}

impl Runtime {
    fn language(&self) -> String {
        self.config
            .language
            .clone()
            .or_else(|| {
                self.state
                    .as_ref()
                    .map(|s| s.snapshot.display.language.clone())
            })
            .unwrap_or_else(|| "en".into())
    }

    fn path(&self) -> Path {
        hub::path(
            self.config.connection,
            self.hub_healthy,
            self.conn == Conn::Online,
        )
    }

    /// The connection pill, and whether commands can go anywhere.
    fn shown_conn(&self) -> Conn {
        match self.path() {
            Path::Hub => Conn::Local,
            Path::Cloud => Conn::Online,
            Path::None if self.config.connection == Connection::Hub => {
                if self.hub_heard {
                    Conn::Offline
                } else {
                    Conn::Connecting
                }
            }
            Path::None => self.conn,
        }
    }

    /// The hub threads, once: they need the home's id (from the snapshot).
    fn start_hub(&mut self) {
        if self.hub.is_some() {
            return;
        }
        let (Some(config), Some(state)) = (self.config.hub.clone(), &self.state) else {
            return;
        };
        let home = state.snapshot.home.unique_id.clone();
        let display = state.snapshot.display.id.clone();
        log(format!(
            "hub: {}:{} ({:?})",
            config.host, config.port, self.config.connection
        ));
        match hub::spawn(config, &home, &display, self.tx.clone(), Msg::Hub) {
            Ok(tx) => self.hub = Some(tx),
            Err(e) => log(format!("hub: cannot start: {e}")),
        }
    }

    /// Everything the hub has said, again: while it is the path, it has the
    /// last word over a snapshot the platform built from what it saw.
    fn apply_hub_states(&mut self) {
        let states: Vec<DeviceState> = self.hub_states.values().cloned().collect();
        for st in &states {
            self.apply_hub_state(st);
        }
    }

    /// Applies what the hub says of a device: only if it is newer than what
    /// is shown (the last writer wins: a hub back from a restart may hold
    /// states older than the platform's), and only the values that differ
    /// from those shown (the hub always sends the whole state: a report of
    /// the power alone must not undo a command still on its way).
    fn apply_hub_state(&mut self, st: &DeviceState) -> bool {
        let Some(s) = &mut self.state else {
            return false;
        };
        let Some(device_id) = s.device_id_for(&st.protocol, &st.unique_id) else {
            return false;
        };
        let Some(shown) = s.device(&device_id) else {
            return false;
        };
        if !newer(st.updated_at.as_deref(), shown.updated_at.as_deref()) {
            return false;
        }
        let data: serde_json::Map<String, Value> = st
            .data
            .iter()
            .filter(|(k, v)| shown.data.get(*k) != Some(*v))
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        let online_changed = st.online.is_some_and(|o| o != shown.online);
        let mut changed = false;
        if !data.is_empty() {
            let event = StreamEvent::SensorData {
                device_id: device_id.clone(),
                timestamp: st.updated_at.clone().map_or(Value::Null, Value::String),
                data,
            };
            changed |= s.apply(&event) == Applied::Changed;
        }
        if let Some(online) = st.online
            && online_changed
        {
            let event = StreamEvent::Availability { device_id, online };
            changed |= s.apply(&event) == Applied::Changed;
        }
        self.data_dirty |= changed;
        changed
    }

    fn on_hub(&mut self, event: HubEvent, time: f64) -> bool {
        match event {
            HubEvent::Healthy(healthy) => {
                let before = self.path();
                self.hub_healthy = healthy;
                self.hub_heard = true;
                let after = self.path();
                if after == Path::Hub && before != Path::Hub {
                    log("hub: healthy, states and commands go through it");
                    self.apply_hub_states();
                } else if before == Path::Hub && after != Path::Hub {
                    log(format!("hub: not healthy, now {after:?}"));
                    // What the platform saw meanwhile.
                    if after == Path::Cloud {
                        self.refetch();
                    }
                }
                true
            }
            HubEvent::State(st) => {
                let changed = self.path() == Path::Hub && self.apply_hub_state(&st);
                self.hub_states
                    .insert((st.protocol.clone(), st.unique_id.clone()), st);
                changed
            }
            HubEvent::Done {
                device_id,
                request_id,
                result,
            } => self.command_done(device_id, request_id, result, time),
        }
    }

    fn command_done(
        &mut self,
        device_id: String,
        request_id: String,
        result: Result<CommandResponse, String>,
        time: f64,
    ) -> bool {
        let refused = match result {
            Ok(r) if r.ok => None,
            Ok(r) => Some(r.code.unwrap_or_else(|| "UNKNOWN".into())),
            Err(code) => Some(code),
        };
        match refused {
            None => {
                if let Some(s) = &mut self.state {
                    s.sent(&device_id, &request_id, Instant::now());
                }
            }
            Some(code) => {
                log(format!("command to {device_id} refused: {code}"));
                if let Some(s) = &mut self.state {
                    s.clear_pending(&device_id, &request_id);
                }
                let text = self.i18n.error(&code);
                self.view.command_failed(&device_id, text, time);
            }
        }
        true
    }

    /// The platform took the token: whatever said otherwise is over.
    fn linked(&mut self) {
        self.unlinked = false;
        self.unlinked_flag.store(false, Ordering::SeqCst);
        self.problem = None;
    }

    fn refetch(&self) {
        let etag = self.state.as_ref().map(|s| s.snapshot.revision.clone());
        let _ = self.fetch.send(Fetch::Snapshot(etag));
    }

    fn adopt(&mut self, snapshot: Snapshot, ctx: &egui::Context) {
        let url = snapshot.plan.image.as_ref().map(|i| i.url.clone());
        self.theme = Theme::new(&snapshot.palette);
        self.theme.apply(ctx);
        match &mut self.state {
            Some(s) if s.snapshot.home.id == snapshot.home.id => s.replace(snapshot),
            _ => self.state = Some(HomeState::new(snapshot)),
        }
        if self.path() == Path::Hub {
            self.apply_hub_states();
        }
        self.start_hub();
        self.want_photos(Instant::now(), true);
        self.i18n = I18n::new(&self.language());
        if url != self.image_url {
            self.image = None;
            self.image_url = url.clone();
            self.image_retry_at = None;
            self.image_backoff = IMAGE_RETRY_FIRST;
            if let Some(url) = url {
                let cached = self.cache.image(&url);
                let _ = self.fetch.send(Fetch::Image { url, cached });
            }
        }
    }

    /// Takes in a message; true when the screen should be drawn again.
    fn handle(&mut self, msg: Msg, ctx: &egui::Context, time: f64) -> bool {
        match msg {
            Msg::Touch(_) => false,
            Msg::Snapshot(snapshot) => {
                self.linked();
                self.adopt(*snapshot, ctx);
                true
            }
            Msg::SnapshotSame => {
                let changed = self.unlinked || self.problem.is_some();
                self.linked();
                changed
            }
            Msg::FetchFailed(e) => {
                log(format!("snapshot: {e}"));
                self.problem = Some(e);
                self.state.is_none()
            }
            Msg::Image(url, img) => {
                if self.image_url.as_deref() != Some(url.as_str()) {
                    return false;
                }
                let [w, h] = img.resolution();
                let size = vec2(w as f32, h as f32);
                let texture = ctx.load_texture("plan", img, egui::TextureOptions::LINEAR);
                self.image = Some(PlanImage { texture, size });
                self.image_retry_at = None;
                self.image_backoff = IMAGE_RETRY_FIRST;
                true
            }
            Msg::Photo(url, img) => {
                if !matches!(self.photo_slots.get(&url), Some(PhotoSlot::Loading)) {
                    return false;
                }
                self.photo_slots.remove(&url);
                let texture =
                    ctx.load_texture(format!("photo {url}"), img, egui::TextureOptions::LINEAR);
                self.photos.insert(url, texture);
                true
            }
            Msg::PhotoFailed(url) => {
                if matches!(self.photo_slots.get(&url), Some(PhotoSlot::Loading)) {
                    self.photo_slots
                        .insert(url, PhotoSlot::Failed(Instant::now()));
                }
                false
            }
            Msg::ImageFailed(url) => {
                if self.image_url.as_deref() == Some(url.as_str()) {
                    self.image_retry_at = Some(Instant::now() + self.image_backoff);
                    self.image_backoff = (self.image_backoff * 2).min(IMAGE_RETRY_MAX);
                }
                false
            }
            Msg::StreamOpen => {
                self.conn = Conn::Online;
                self.linked();
                // Catch up with what happened while it was closed.
                self.refetch();
                true
            }
            Msg::StreamClosed(why) => {
                let changed = self.conn != Conn::Offline;
                if changed {
                    log(format!("stream closed: {why}"));
                }
                self.conn = Conn::Offline;
                changed
            }
            Msg::Event(event) => {
                // While the hub is the path, device data comes from it alone.
                if self.path() == Path::Hub
                    && matches!(
                        event,
                        StreamEvent::SensorData { .. } | StreamEvent::Availability { .. }
                    )
                {
                    return false;
                }
                let Some(s) = &mut self.state else {
                    return false;
                };
                match s.apply(&event) {
                    Applied::Changed => {
                        self.data_dirty = true;
                        true
                    }
                    Applied::Refetch => {
                        self.refetch();
                        false
                    }
                    // A ping: nothing to draw.
                    Applied::Nothing => false,
                }
            }
            Msg::CommandDone {
                device_id,
                request_id,
                result,
            } => self.command_done(device_id, request_id, result, time),
            Msg::Hub(event) => self.on_hub(event, time),
            Msg::Unlinked => {
                if !self.unlinked {
                    log("unlinked: the token was refused; cache wiped");
                }
                self.unlinked = true;
                self.unlinked_flag.store(true, Ordering::SeqCst);
                self.state = None;
                self.image = None;
                self.image_url = None;
                self.image_retry_at = None;
                self.photos.clear();
                self.photo_slots.clear();
                self.view.forget_home();
                self.cache.wipe();
                true
            }
        }
    }

    /// Asks for the pictures of the home's devices it has not got (those
    /// that failed, once `PHOTO_RETRY` has passed) and forgets the others.
    /// `keep`: also tell the card which ones to keep.
    fn want_photos(&mut self, now: Instant, keep: bool) {
        let Some(state) = &self.state else {
            return;
        };
        let mut wanted: Vec<String> = Vec::new();
        for d in state.devices() {
            if let Some(url) = &d.image
                && crate::api::photo_url_allowed(url)
                && !wanted.contains(url)
            {
                wanted.push(url.clone());
                if wanted.len() == PHOTOS_MAX {
                    break;
                }
            }
        }
        self.photos.retain(|u, _| wanted.contains(u));
        self.photo_slots.retain(|u, _| wanted.contains(u));
        for url in &wanted {
            if self.photos.contains_key(url) {
                continue;
            }
            let due = match self.photo_slots.get(url) {
                None => true,
                Some(PhotoSlot::Loading) => false,
                Some(PhotoSlot::Failed(at)) => now.saturating_duration_since(*at) >= PHOTO_RETRY,
            };
            if due {
                self.photo_slots.insert(url.clone(), PhotoSlot::Loading);
                let _ = self.photo_jobs.send(PhotoJob::Fetch(url.clone()));
            }
        }
        if keep {
            let _ = self.photo_jobs.send(PhotoJob::Keep(wanted));
        }
    }

    /// The pictures that failed, once their wait is over.
    fn retry_photos(&mut self, now: Instant) {
        let due = self.photo_slots.values().any(|s| {
            matches!(s, PhotoSlot::Failed(at) if now.saturating_duration_since(*at) >= PHOTO_RETRY)
        });
        if due {
            self.want_photos(now, false);
        }
    }

    /// The plan image again, when its retry is due.
    fn retry_image(&mut self, now: Instant) {
        if self.image_retry_at.is_some_and(|t| now >= t) {
            self.image_retry_at = None;
            if self.image.is_none()
                && let Some(url) = self.image_url.clone()
            {
                let _ = self.fetch.send(Fetch::Image { url, cached: None });
            }
        }
    }

    fn send(&mut self, device_id: &str, intent: &command::Intent, now: Instant, time: f64) {
        let path = self.path();
        let Some(state) = &mut self.state else {
            return;
        };
        let Some(device) = state.device(device_id) else {
            return;
        };
        let Some(req) = command::build(device, intent) else {
            let text = self.i18n.error("INVALID_COMMAND");
            self.view.command_failed(device_id, text, time);
            return;
        };
        // The hub never runs locks and alarms (a display's password crosses
        // the LAN in clear until it has TLS): the platform does, over HTTPS.
        let path = match path {
            Path::Hub if device.critical && self.conn == Conn::Online => Path::Cloud,
            Path::Hub if device.critical => {
                let text = self.i18n.error("HUB_NO_CRITICAL");
                self.view.command_failed(device_id, text, time);
                return;
            }
            other => other,
        };
        match (path, &self.hub) {
            (Path::Hub, Some(hub)) => {
                let job = HubCommand {
                    protocol: device.protocol.clone(),
                    unique_id: device.unique_id.clone(),
                    request: req.clone(),
                    asked: now,
                };
                state.set_pending(device_id, &req.request_id, &req.command, now);
                let _ = hub.send(job);
            }
            (Path::Cloud, _) => {
                state.set_pending(device_id, &req.request_id, &req.command, now);
                let _ = self.commands.send((req, now));
            }
            _ => {
                let text = self.i18n.error("NETWORK");
                self.view.command_failed(device_id, text, time);
            }
        }
    }
}

/// Whether a state stamped `incoming` may replace one stamped `shown`: the
/// later wins (ISO-8601 UTC, `toISOString` on both sides: they sort as text).
/// Unstamped loses to stamped; anything beats nothing.
fn newer(incoming: Option<&str>, shown: Option<&str>) -> bool {
    match (incoming, shown) {
        (_, None) => true,
        (None, Some(_)) => false,
        (Some(i), Some(s)) => i >= s,
    }
}

/// Points per pixel: finger-sized UI on 800-1920 px wide screens.
pub fn scale_for(width: u32) -> f32 {
    (width as f32 / 760.0).clamp(1.0, 2.2)
}

fn error_screen(screen: &mut Screen, message: &str) -> Result<()> {
    let gl = screen.gl().clone();
    let size = screen.size();
    let scale = scale_for(size.0);
    let mut painter = egui_glow::Painter::new(gl, "", None, false)
        .map_err(|e| anyhow::anyhow!("egui painter: {e}"))?;
    let ctx = egui::Context::default();
    let theme = Theme::default();
    theme.apply(&ctx);
    let mut raw = egui::RawInput {
        screen_rect: Some(Rect::from_min_size(
            Pos2::ZERO,
            vec2(size.0 as f32, size.1 as f32) / scale,
        )),
        ..Default::default()
    };
    raw.viewports
        .entry(ViewportId::ROOT)
        .or_default()
        .native_pixels_per_point = Some(scale);
    let mut out = ctx.run_ui(raw, |ui| {
        egui::CentralPanel::default_margins().show(ui, |ui| {
            ui.add_space(40.0);
            ui.heading("domotic-display: configuration error");
            ui.label(message);
            ui.label(format!(
                "Fix {} and restart the service.",
                crate::config::DEFAULT_ENV_FILE
            ));
        });
    });
    let prims = ctx.tessellate(std::mem::take(&mut out.shapes), out.pixels_per_point);
    painter.clear([size.0, size.1], [0.08, 0.09, 0.11, 1.0]);
    painter.paint_and_update_textures(
        [size.0, size.1],
        out.pixels_per_point,
        &prims,
        &mut out.textures_delta,
    );
    screen.present()?;
    painter.destroy();
    Ok(())
}

pub fn run() -> Result<()> {
    let config = match Config::load() {
        Ok(c) => c,
        Err(e) => {
            log(format!("configuration: {e:#}"));
            let mut screen = Screen::open(OffMethod::Dpms, None)?;
            error_screen(&mut screen, &format!("{e:#}"))?;
            // Keep the message on screen; systemd restarts us after a fix.
            loop {
                std::thread::sleep(Duration::from_secs(3600));
            }
        }
    };
    let mut screen = Screen::open(config.screen_off, config.kms_mode.as_deref())?;
    let size = screen.size();
    let scale = scale_for(size.0);
    log(format!(
        "{} · {}x{} · {}",
        screen.renderer, size.0, size.1, screen.output.name
    ));

    let (tx, rx) = mpsc::channel::<Msg>();
    let orientation = Orientation::from_env();
    let touch_info = touch::spawn(
        config.touch_device.clone(),
        orientation,
        tx.clone(),
        Msg::Touch,
    )
    .unwrap_or_else(|e| format!("none ({e:#})"));
    log(format!("touch: {touch_info}"));
    log(format!(
        "platform: {} ({:?})",
        config.api_url, config.connection
    ));

    let api = Arc::new(Api::new(&config.api_url, &config.token));
    let unlinked = Arc::new(AtomicBool::new(false));
    let (fetch_tx, fetch_rx) = mpsc::channel::<Fetch>();
    let (photo_tx, photo_rx) = mpsc::channel::<PhotoJob>();
    let (cmd_tx, cmd_rx) = mpsc::channel::<(CommandRequest, Instant)>();
    {
        let (api, tx) = (api.clone(), tx.clone());
        let cache = Cache::new(config.state_dir.clone());
        let unlinked = unlinked.clone();
        std::thread::Builder::new()
            .name("photos".into())
            .spawn(move || photo_thread(api, photo_rx, tx, cache, unlinked))?;
    }
    {
        let (api, tx) = (api.clone(), tx.clone());
        let cache = Cache::new(config.state_dir.clone());
        let unlinked = unlinked.clone();
        std::thread::Builder::new()
            .name("fetch".into())
            .spawn(move || fetch_thread(api, fetch_rx, tx, cache, unlinked))?;
    }
    {
        let (api, tx) = (api.clone(), tx.clone());
        std::thread::Builder::new()
            .name("commands".into())
            .spawn(move || command_thread(api, cmd_rx, tx))?;
    }
    {
        let (api, tx) = (api.clone(), tx.clone());
        std::thread::Builder::new()
            .name("stream".into())
            .spawn(move || stream_thread(api, tx))?;
    }
    let gl = screen.gl().clone();
    let mut painter = egui_glow::Painter::new(gl.clone(), "", None, false)
        .map_err(|e| anyhow::anyhow!("egui painter: {e}"))?;
    // Without it the 3D tab is hidden, the plan still works.
    let mut renderer = match Renderer::new(&gl) {
        Ok(r) => Some(r),
        Err(e) => {
            log(format!("3D view off: {e:#}"));
            None
        }
    };
    let ctx = egui::Context::default();

    let cache = Cache::new(config.state_dir.clone());
    let cached = cache.load();
    let mut pin_failures = cache.pin_failures();
    let mut show_names = cache.show_names();
    let mut lens = cache.lens();
    let mut rt = Runtime {
        i18n: I18n::new(config.language.as_deref().unwrap_or("en")),
        config,
        cache,
        state: None,
        view: {
            let mut v = View::new(pin_failures, 0.0);
            v.names.on = show_names;
            v.scene.lens = lens;
            v
        },
        theme: Theme::default(),
        conn: Conn::Connecting,
        unlinked: false,
        problem: None,
        image: None,
        image_url: None,
        data_dirty: false,
        unlinked_flag: unlinked,
        image_retry_at: None,
        image_backoff: IMAGE_RETRY_FIRST,
        photos: Photos::new(),
        photo_slots: HashMap::new(),
        photo_jobs: photo_tx,
        fetch: fetch_tx,
        commands: cmd_tx,
        tx,
        hub: None,
        hub_healthy: false,
        hub_heard: false,
        hub_states: HashMap::new(),
    };
    rt.theme.apply(&ctx);
    if let Some(snapshot) = cached {
        log("drawing the cached home until the platform answers");
        rt.adopt(snapshot, &ctx);
    }
    rt.refetch();

    let debug = Hooks::from_env();
    let started = Instant::now();
    let mut power = Power::new(rt.config.idle_off, started);
    let mut events: Vec<egui::Event> = Vec::new();
    let mut pointer = Pos2::ZERO;
    let mut next_frame = Some(Instant::now());
    let mut last_refetch = Instant::now();
    let mut shot = false;
    let mut injected: std::collections::VecDeque<Touch> = Default::default();

    loop {
        let now = Instant::now();
        let refetch_every = if rt.state.is_none() && !rt.unlinked {
            SNAPSHOT_RETRY
        } else {
            REFETCH_EVERY
        };
        let mut wake_at = [
            next_frame,
            power.deadline(),
            Some(last_refetch + refetch_every),
            rt.image_retry_at,
        ]
        .into_iter()
        .flatten()
        .min()
        .unwrap_or(now + Duration::from_secs(1));
        if rt
            .state
            .as_ref()
            .is_some_and(|s| s.devices().iter().any(|d| s.is_pending(&d.id)))
        {
            wake_at = wake_at.min(now + Duration::from_millis(250));
        }
        if debug.is_some() {
            let step = if injected.is_empty() { 250 } else { 16 };
            wake_at = wake_at.min(now + Duration::from_millis(step));
        }
        let timeout = wake_at
            .saturating_duration_since(now)
            .min(Duration::from_secs(60));
        let first = match rx.recv_timeout(timeout) {
            Ok(m) => Some(m),
            Err(RecvTimeoutError::Timeout) => None,
            Err(RecvTimeoutError::Disconnected) => {
                std::thread::sleep(timeout);
                None
            }
        };
        let now = Instant::now();
        let time = started.elapsed().as_secs_f64();

        if let Some(d) = &debug {
            if d.shot_requested() {
                shot = true;
                next_frame = Some(now);
            }
            if let Some(gesture) = d.gesture() {
                injected.extend(gesture);
            }
        }

        // Injected touches one per frame, so a drag moves as a finger does.
        let mut touches: Vec<Touch> = injected.pop_front().into_iter().collect();
        if !injected.is_empty() {
            next_frame = Some(now + Duration::from_millis(16));
        }
        for msg in first.into_iter().chain(rx.try_iter()) {
            match msg {
                Msg::Touch(t) => touches.push(t),
                other => {
                    if rt.handle(other, &ctx, time) {
                        next_frame = Some(now);
                    }
                }
            }
        }
        for t in touches {
            match power.touch(t, now) {
                Outcome::Wake => {
                    if let Err(e) = screen.set_power(true) {
                        log(format!("cannot turn the screen on: {e:#}"));
                    }
                    next_frame = Some(now);
                }
                Outcome::Swallow => {}
                Outcome::Pass => {
                    let to_points =
                        |x: f32, y: f32| pos2(x * size.0 as f32, y * size.1 as f32) / scale;
                    match t {
                        Touch::Down { x, y } => {
                            pointer = to_points(x, y);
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
                            events.push(egui::Event::PointerMoved(pointer));
                        }
                        Touch::Up => {
                            events.push(egui::Event::PointerButton {
                                pos: pointer,
                                button: egui::PointerButton::Primary,
                                pressed: false,
                                modifiers: Default::default(),
                            });
                            events.push(egui::Event::PointerGone);
                        }
                    }
                    next_frame = Some(now);
                }
            }
        }

        if now.duration_since(last_refetch) >= refetch_every {
            last_refetch = now;
            rt.refetch();
        }
        rt.retry_image(now);
        rt.retry_photos(now);
        if let Some(s) = &mut rt.state
            && s.expire(now)
        {
            next_frame = Some(now);
        }
        if rt.data_dirty
            && let Some(s) = &rt.state
            && rt.cache.save_data(s, now, false).unwrap_or(false)
        {
            rt.data_dirty = false;
        }
        if power.idle_over(now) {
            power.off();
            rt.view.screen_off();
            turn_off(&mut screen, &gl);
        }
        if !power.is_on() {
            next_frame = None;
            continue;
        }
        let pending = rt
            .state
            .as_ref()
            .is_some_and(|s| s.devices().iter().any(|d| s.is_pending(&d.id)));
        if !(next_frame.is_some_and(|t| now >= t) || pending) {
            continue;
        }

        // One frame.
        let mut raw = egui::RawInput {
            screen_rect: Some(Rect::from_min_size(
                Pos2::ZERO,
                vec2(size.0 as f32, size.1 as f32) / scale,
            )),
            time: Some(time),
            events: std::mem::take(&mut events),
            ..Default::default()
        };
        raw.viewports
            .entry(ViewportId::ROOT)
            .or_default()
            .native_pixels_per_point = Some(scale);
        let mut effects = Vec::new();
        let mut out = {
            let frame = Frame {
                state: rt.state.as_ref(),
                conn: rt.shown_conn(),
                unlinked: rt.unlinked,
                problem: rt.problem.as_deref(),
                image: rt.image.as_ref(),
                photos: &rt.photos,
                theme: &rt.theme,
                i18n: &rt.i18n,
                pin: rt.config.pin.as_deref(),
                scene_ok: renderer.is_some(),
                time,
            };
            ctx.run_ui(raw, |ui| effects = ui::draw(ui, &mut rt.view, &frame))
        };
        if rt.view.names.on != show_names {
            show_names = rt.view.names.on;
            if let Err(e) = rt.cache.save_show_names(show_names) {
                log(format!("cannot save the names preference: {e}"));
            }
        }
        if rt.view.scene.lens != lens {
            lens = rt.view.scene.lens;
            if let Err(e) = rt.cache.save_lens(lens) {
                log(format!("cannot save the lens: {e}"));
            }
        }
        if rt.view.pin_failures() != pin_failures {
            pin_failures = rt.view.pin_failures();
            if let Err(e) = rt.cache.save_pin_failures(pin_failures) {
                log(format!("cannot save the PIN tries: {e}"));
            }
        }
        let prims = ctx.tessellate(std::mem::take(&mut out.shapes), out.pixels_per_point);
        let bg = rt.theme.background;
        painter.clear(
            [size.0, size.1],
            [
                bg.r() as f32 / 255.0,
                bg.g() as f32 / 255.0,
                bg.b() as f32 / 255.0,
                1.0,
            ],
        );
        if rt.view.wants_scene(rt.state.as_ref())
            && let Some(s) = &rt.state
            && let Some(renderer) = &mut renderer
        {
            renderer.draw(
                &gl,
                s,
                &rt.view.scene,
                &rt.theme,
                size,
                out.pixels_per_point,
            );
        }
        painter.paint_and_update_textures(
            [size.0, size.1],
            out.pixels_per_point,
            &prims,
            &mut out.textures_delta,
        );
        if shot && let Some(d) = &debug {
            shot = false;
            match d.save_screen(&gl, size) {
                Ok(()) => log("screenshot saved"),
                Err(e) => log(format!("screenshot: {e:#}")),
            }
        }
        if let Err(e) = screen.present() {
            log(format!("present: {e:#}"));
        }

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

        for effect in effects {
            match effect {
                Effect::Send { device_id, intent } => {
                    rt.send(&device_id, &intent, now, time);
                    next_frame = Some(Instant::now());
                }
                Effect::ScreenOff => {
                    power.off();
                    rt.view.screen_off();
                    turn_off(&mut screen, &gl);
                }
            }
        }
    }
}

fn turn_off(screen: &mut Screen, gl: &glow::Context) {
    if screen.off_method() == OffMethod::Black {
        unsafe {
            gl.clear_color(0.0, 0.0, 0.0, 1.0);
            gl.clear(glow::COLOR_BUFFER_BIT);
        }
        let _ = screen.present();
    }
    if let Err(e) = screen.set_power(false) {
        log(format!("cannot turn the screen off: {e:#}"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A runtime without threads, screen or GPU: what `handle` decides.
    fn runtime(connection: Connection) -> Runtime {
        let vars: HashMap<String, String> = [
            ("CENTRAL_API_URL", "https://example.test"),
            (
                "DISPLAY_TOKEN",
                "dsp_abcdefghijklmnopqrstuvwxyz0123456789-_ABCD",
            ),
            ("DISPLAY_STATE_DIR", "/nonexistent/domotic-display-test"),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
        let mut config = Config::from_vars(&vars).unwrap();
        config.connection = connection;
        let (fetch, _) = mpsc::channel();
        let (commands, _) = mpsc::channel();
        let (tx, _) = mpsc::channel();
        Runtime {
            i18n: I18n::new("en"),
            cache: Cache::new(config.state_dir.clone()),
            config,
            state: None,
            view: View::new(0, 0.0),
            theme: Theme::default(),
            conn: Conn::Online,
            unlinked: false,
            problem: None,
            image: None,
            image_url: None,
            data_dirty: false,
            unlinked_flag: Arc::new(AtomicBool::new(false)),
            image_retry_at: None,
            image_backoff: IMAGE_RETRY_FIRST,
            photos: Photos::new(),
            photo_slots: HashMap::new(),
            photo_jobs: mpsc::channel().0,
            fetch,
            commands,
            tx,
            hub: None,
            hub_healthy: false,
            hub_heard: false,
            hub_states: HashMap::new(),
        }
    }

    fn fixture() -> Snapshot {
        let path = format!(
            "{}/contract/fixtures/snapshot.v1.json",
            env!("CARGO_MANIFEST_DIR")
        );
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    #[test]
    fn a_platform_snapshot_does_not_undo_what_the_hub_said() {
        let ctx = egui::Context::default();
        let mut rt = runtime(Connection::Auto);
        let mut snap = fixture();
        snap.devices[0].online = false;
        let (id, protocol, unique_id) = (
            snap.devices[0].id.clone(),
            snap.devices[0].protocol.clone(),
            snap.devices[0].unique_id.clone(),
        );
        rt.adopt(snap.clone(), &ctx);
        rt.on_hub(HubEvent::Healthy(true), 0.0);
        rt.on_hub(
            HubEvent::State(DeviceState {
                protocol,
                unique_id,
                data: serde_json::Map::new(),
                online: Some(true),
                // The hub always stamps it; this is later than the fixture.
                updated_at: Some("2030-01-01T00:00:00.000Z".into()),
            }),
            0.0,
        );
        let online = |rt: &Runtime| rt.state.as_ref().unwrap().device(&id).unwrap().online;
        assert!(online(&rt), "the hub's word is applied");
        // The platform answers late, with what it saw before.
        rt.adopt(snap.clone(), &ctx);
        assert!(online(&rt), "the hub is the path: its word stands");
        // Off the hub, the platform is the source again.
        rt.on_hub(HubEvent::Healthy(false), 0.0);
        rt.adopt(snap, &ctx);
        assert!(!online(&rt));
    }

    fn hub_state(d: &crate::contract::Device, data: Value, at: &str) -> DeviceState {
        DeviceState {
            protocol: d.protocol.clone(),
            unique_id: d.unique_id.clone(),
            data: data.as_object().unwrap().clone(),
            online: Some(true),
            updated_at: Some(at.into()),
        }
    }

    #[test]
    fn an_old_hub_state_does_not_undo_newer_platform_data() {
        let ctx = egui::Context::default();
        let mut rt = runtime(Connection::Auto);
        let mut snap = fixture();
        let d = &mut snap.devices[0];
        d.data.insert("state".into(), "UNLOCK".into());
        d.updated_at = Some("2026-12-05T12:00:00.000Z".into());
        let device = d.clone();
        rt.adopt(snap, &ctx);
        // What the hub kept from before its engine restarted.
        rt.on_hub(
            HubEvent::State(hub_state(
                &device,
                serde_json::json!({"state": "LOCK"}),
                "2026-12-05T11:00:00.000Z",
            )),
            0.0,
        );
        rt.on_hub(HubEvent::Healthy(true), 0.0);
        let shown = |rt: &Runtime| {
            rt.state.as_ref().unwrap().device(&device.id).unwrap().data["state"].clone()
        };
        assert_eq!(shown(&rt), "UNLOCK", "the platform saw it later");
        rt.on_hub(
            HubEvent::State(hub_state(
                &device,
                serde_json::json!({"state": "LOCK"}),
                "2026-12-05T12:00:01.000Z",
            )),
            0.0,
        );
        assert_eq!(shown(&rt), "LOCK", "a newer word from the hub wins");
    }

    #[test]
    fn a_state_resent_for_another_key_keeps_a_command_on_its_way() {
        let ctx = egui::Context::default();
        let mut rt = runtime(Connection::Auto);
        let snap = fixture();
        let device = snap.devices[0].clone();
        rt.adopt(snap, &ctx);
        rt.on_hub(HubEvent::Healthy(true), 0.0);
        rt.on_hub(
            HubEvent::State(hub_state(
                &device,
                serde_json::json!({"state": "OFF", "power": 0}),
                "2026-12-05T12:00:00.000Z",
            )),
            0.0,
        );
        let mut command = serde_json::Map::new();
        command.insert("state".into(), "ON".into());
        rt.state
            .as_mut()
            .unwrap()
            .set_pending(&device.id, "r1", &command, Instant::now());
        // The plug reports its power; its state is the old one, unchanged.
        rt.on_hub(
            HubEvent::State(hub_state(
                &device,
                serde_json::json!({"state": "OFF", "power": 5}),
                "2026-12-05T12:00:01.000Z",
            )),
            0.0,
        );
        let s = rt.state.as_ref().unwrap();
        assert!(s.is_pending(&device.id), "the ON on its way still shows");
        assert_eq!(s.device(&device.id).unwrap().data["power"], 5);
    }

    #[test]
    fn a_colour_on_a_lit_light_is_done_once_the_hub_takes_it() {
        // The hub passes on only the keys that change: the "ON" sent with a
        // colour to a light already on would never be reported.
        let ctx = egui::Context::default();
        let mut rt = runtime(Connection::Auto);
        let snap = fixture();
        let light = snap.devices[0].clone();
        rt.adopt(snap, &ctx);
        rt.on_hub(HubEvent::Healthy(true), 0.0);
        rt.on_hub(
            HubEvent::State(hub_state(
                &light,
                serde_json::json!({"state": "ON", "color": {"x": 0.45, "y": 0.41}}),
                "2026-12-05T12:00:00.000Z",
            )),
            0.0,
        );
        let req = crate::command::build(
            &light,
            &crate::command::Intent::Set {
                property: "color".into(),
                value: serde_json::json!({"hex": "#FF0018"}),
            },
        )
        .unwrap();
        rt.state.as_mut().unwrap().set_pending(
            &light.id,
            &req.request_id,
            &req.command,
            Instant::now(),
        );
        assert!(rt.state.as_ref().unwrap().is_pending(&light.id));
        rt.on_hub(
            HubEvent::State(hub_state(
                &light,
                serde_json::json!({"state": "ON", "color": {"x": 0.69, "y": 0.29}}),
                "2026-12-05T12:00:01.000Z",
            )),
            0.0,
        );
        rt.on_hub(
            HubEvent::Done {
                device_id: light.id.clone(),
                request_id: req.request_id.clone(),
                result: Ok(CommandResponse {
                    request_id: req.request_id.clone(),
                    ok: true,
                    code: None,
                    error: None,
                }),
            },
            0.0,
        );
        assert!(
            !rt.state.as_ref().unwrap().is_pending(&light.id),
            "nothing left to wait for"
        );
    }

    #[test]
    fn critical_commands_go_through_the_platform_even_on_the_hub() {
        let ctx = egui::Context::default();
        let mut rt = runtime(Connection::Auto);
        let snap = fixture();
        let lock = snap.devices.iter().find(|d| d.critical).unwrap().clone();
        let light = snap
            .devices
            .iter()
            .find(|d| !d.critical && d.primary.is_some())
            .unwrap()
            .clone();
        rt.adopt(snap, &ctx);
        let (hub_tx, hub_rx) = mpsc::channel();
        let (cloud_tx, cloud_rx) = mpsc::channel();
        rt.hub = Some(hub_tx);
        rt.commands = cloud_tx;
        rt.on_hub(HubEvent::Healthy(true), 0.0);
        let off = command::Intent::Primary { on: false };
        rt.send(&light.id, &off, Instant::now(), 0.0);
        assert!(hub_rx.try_recv().is_ok(), "the light: through the hub");
        rt.send(&lock.id, &off, Instant::now(), 0.0);
        assert!(
            hub_rx.try_recv().is_err(),
            "the lock: never through the hub"
        );
        assert_eq!(cloud_rx.try_recv().unwrap().0.device_id, lock.id);
        // Without the platform: refused here, with the reason.
        rt.conn = Conn::Offline;
        rt.send(&lock.id, &off, Instant::now(), 1.0);
        assert!(hub_rx.try_recv().is_err() && cloud_rx.try_recv().is_err());
        assert_eq!(
            rt.view.error(&lock.id),
            Some(rt.i18n.error("HUB_NO_CRITICAL").as_str())
        );
    }

    #[test]
    fn the_ui_scale_follows_the_screen_width() {
        assert_eq!(scale_for(760), 1.0);
        assert!((scale_for(1024) - 1.347).abs() < 0.01);
        assert_eq!(scale_for(640), 1.0);
        assert_eq!(scale_for(3840), 2.2);
    }

    /// A PNG with only its header: it claims `w`×`h`, it has no pixels.
    fn png_header(w: u32, h: u32) -> Vec<u8> {
        fn crc(bytes: &[u8]) -> u32 {
            let mut c = !0u32;
            for &b in bytes {
                c ^= b as u32;
                for _ in 0..8 {
                    c = if c & 1 != 0 {
                        0xEDB8_8320 ^ (c >> 1)
                    } else {
                        c >> 1
                    };
                }
            }
            !c
        }
        let mut ihdr = b"IHDR".to_vec();
        ihdr.extend_from_slice(&w.to_be_bytes());
        ihdr.extend_from_slice(&h.to_be_bytes());
        ihdr.extend_from_slice(&[8, 0, 0, 0, 0]); // 8-bit grey
        let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
        png.extend_from_slice(&13u32.to_be_bytes());
        png.extend_from_slice(&ihdr);
        png.extend_from_slice(&crc(&ihdr).to_be_bytes());
        png
    }

    #[test]
    fn an_image_claiming_huge_dimensions_is_refused_from_its_header() {
        let err = decode(&png_header(20_000, 20_000)).unwrap_err();
        assert!(
            matches!(
                err.downcast_ref::<image::ImageError>(),
                Some(image::ImageError::Limits(_))
            ),
            "{err:#}"
        );
    }

    fn png(w: u32, h: u32) -> Vec<u8> {
        let img = image::RgbaImage::from_pixel(w, h, image::Rgba([200, 10, 10, 255]));
        let mut out = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png)
            .unwrap();
        out
    }

    #[test]
    fn a_device_picture_becomes_a_small_square_and_bad_ones_are_refused() {
        let out = decode_photo(&png(300, 150)).unwrap();
        assert_eq!(out.resolution(), [PHOTO_SIDE as usize; 2]);
        // Padded, not stretched: the corners stay transparent.
        assert_eq!(out.pixels()[0].a(), 0);
        assert!(decode_photo(b"not a picture").is_err());
        assert!(decode_photo(&png_header(20_000, 20_000)).is_err());
    }

    const PHOTO_URL: &str = "https://www.zigbee2mqtt.io/images/devices/LED1545G12.png";

    fn with_photo_jobs(rt: &mut Runtime) -> mpsc::Receiver<PhotoJob> {
        let (tx, rx) = mpsc::channel();
        rt.photo_jobs = tx;
        rx
    }

    fn fetches(rx: &mpsc::Receiver<PhotoJob>) -> Vec<String> {
        rx.try_iter()
            .filter_map(|j| match j {
                PhotoJob::Fetch(u) => Some(u),
                PhotoJob::Keep(_) => None,
            })
            .collect()
    }

    #[test]
    fn a_device_picture_is_asked_once_and_shown_when_it_arrives() {
        let ctx = egui::Context::default();
        let mut rt = runtime(Connection::Cloud);
        let jobs = with_photo_jobs(&mut rt);
        rt.adopt(fixture(), &ctx);
        assert_eq!(fetches(&jobs), [PHOTO_URL]);
        // The same snapshot again: no second download.
        rt.adopt(fixture(), &ctx);
        assert!(fetches(&jobs).is_empty());
        let img = egui::ColorImage::filled([2, 2], egui::Color32::WHITE);
        assert!(rt.handle(Msg::Photo(PHOTO_URL.into(), img), &ctx, 0.0));
        assert!(rt.photos.contains_key(PHOTO_URL));
        // A picture nobody asked for is dropped.
        let img = egui::ColorImage::filled([2, 2], egui::Color32::WHITE);
        assert!(!rt.handle(Msg::Photo("https://x/other.png".into(), img), &ctx, 0.0));
        assert!(!rt.photos.contains_key("https://x/other.png"));
        // Unlinked: forgotten.
        rt.handle(Msg::Unlinked, &ctx, 0.0);
        assert!(rt.photos.is_empty());
    }

    #[test]
    fn a_picture_that_failed_is_asked_again_only_after_a_while() {
        let ctx = egui::Context::default();
        let mut rt = runtime(Connection::Cloud);
        let jobs = with_photo_jobs(&mut rt);
        rt.adopt(fixture(), &ctx);
        assert_eq!(fetches(&jobs).len(), 1);
        rt.handle(Msg::PhotoFailed(PHOTO_URL.into()), &ctx, 0.0);
        let now = Instant::now();
        rt.retry_photos(now);
        assert!(fetches(&jobs).is_empty());
        rt.retry_photos(now + PHOTO_RETRY);
        assert_eq!(fetches(&jobs), [PHOTO_URL]);
    }

    #[test]
    fn a_wide_plan_is_scaled_down_to_the_texture_limit() {
        let img = image::RgbImage::from_pixel(3000, 40, image::Rgb([200, 200, 200]));
        let mut png = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
            .unwrap();
        let out = decode(&png).unwrap();
        assert_eq!(out.resolution()[0], IMAGE_MAX_SIDE as usize);
    }
}
