//! The platform's display API over HTTPS (ureq + rustls with the
//! pure-Rust graviola provider). Bearer token only; no redirects (a token
//! never follows one); every body has a size limit.

use crate::contract::{CommandRequest, CommandResponse, Snapshot, StreamEvent};
use crate::sse;
use std::io::{BufRead, BufReader, Read};
use std::sync::Arc;
use std::time::Duration;
use ureq::Agent;
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};

const SNAPSHOT_MAX: u64 = 4 << 20;
const IMAGE_MAX: u64 = 6 << 20;
const COMMAND_MAX: u64 = 16 << 10;
/// The stream pings every 15 s: three missed pings and it is dead.
const STREAM_READ_TIMEOUT: Duration = Duration::from_secs(45);
const LINE_MAX: usize = 256 << 10;

#[derive(Debug)]
pub enum ApiError {
    /// 401/403: the token was revoked (or the home disabled).
    Unauthorized,
    /// 429: too many requests or streams.
    Busy,
    Status(u16),
    /// It never reached the platform (no DNS, no connection, no TLS).
    Network(String),
    /// Lost after it was sent: it may have been done.
    Uncertain(String),
    Invalid(String),
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unauthorized => write!(f, "unauthorized (token revoked?)"),
            Self::Busy => write!(f, "busy (429)"),
            Self::Status(s) => write!(f, "HTTP {s}"),
            Self::Network(e) => write!(f, "network: {e}"),
            Self::Uncertain(e) => write!(f, "no answer: {e}"),
            Self::Invalid(e) => write!(f, "invalid answer: {e}"),
        }
    }
}

/// How a status code is taken (pure).
pub fn classify(status: u16) -> Result<(), ApiError> {
    match status {
        200..=299 | 304 => Ok(()),
        401 | 403 => Err(ApiError::Unauthorized),
        429 => Err(ApiError::Busy),
        s => Err(ApiError::Status(s)),
    }
}

fn net(e: ureq::Error) -> ApiError {
    ApiError::Network(e.to_string())
}

/// Whether a failed command could have reached the platform: only errors
/// before the request left (DNS, connect, TLS) mean "not sent".
fn command_error(e: ureq::Error) -> ApiError {
    use std::io::ErrorKind as K;
    use ureq::{Error as E, Timeout as T};
    let not_sent = match &e {
        E::Timeout(T::Resolve | T::Connect)
        | E::HostNotFound
        | E::ConnectionFailed
        | E::Tls(_)
        | E::Rustls(_)
        | E::BadUri(_) => true,
        E::Io(io) => matches!(
            io.kind(),
            K::ConnectionRefused
                | K::NotConnected
                | K::AddrNotAvailable
                | K::NetworkUnreachable
                | K::HostUnreachable
        ),
        _ => false,
    };
    if not_sent {
        ApiError::Network(e.to_string())
    } else {
        ApiError::Uncertain(e.to_string())
    }
}

pub enum SnapshotFetch {
    NotModified,
    New {
        snapshot: Box<Snapshot>,
        raw: Vec<u8>,
    },
}

/// Whether a plan image may be fetched: https, or http on this machine.
/// No userinfo: `http://127.0.0.1:1@lan-host/` would reach `lan-host`.
/// Where device pictures come from: zigbee2mqtt's own device pictures.
const PHOTO_BASE: &str = "https://www.zigbee2mqtt.io/images/devices/";

/// A device picture's URL is one of zigbee2mqtt's, by a plain file name (as
/// the platform makes it): never another host, path or query.
pub fn photo_url_allowed(url: &str) -> bool {
    url.strip_prefix(PHOTO_BASE).is_some_and(|name| {
        (1..=68).contains(&name.len())
            && !name.contains("..")
            && name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "._()+-".contains(c))
    })
}

pub fn image_url_allowed(url: &str) -> bool {
    let Some((scheme, rest)) = url.split_once("://") else {
        return false;
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') || url.contains('\\') {
        return false;
    }
    let host = if authority.starts_with('[') {
        authority.split_inclusive(']').next().unwrap_or("")
    } else {
        authority.split(':').next().unwrap_or("")
    };
    match scheme {
        "https" => !host.is_empty(),
        "http" => matches!(host, "127.0.0.1" | "localhost" | "[::1]"),
        _ => false,
    }
}

pub struct Api {
    base: String,
    auth: String,
    calls: Agent,
    /// Shorter than `model::PENDING_FOR`: the screen keeps showing a command
    /// as on its way only while it can still arrive.
    commands: Agent,
    /// Follows a few redirects (a CDN): images carry no token.
    images: Agent,
    stream: Agent,
}

const COMMAND_TIMEOUT: Duration = Duration::from_secs(8);

fn agent(read_timeout: Option<Duration>, global: Option<Duration>, redirects: u32) -> Agent {
    let tls = TlsConfig::builder()
        .provider(TlsProvider::Rustls)
        .root_certs(RootCerts::WebPki)
        .unversioned_rustls_crypto_provider(Arc::new(rustls_graviola::default_provider()))
        .build();
    Agent::config_builder()
        .tls_config(tls)
        .http_status_as_error(false)
        .max_redirects(redirects)
        // Not the environment's proxy: a token to http://127.0.0.1 would cross it in clear.
        .proxy(None)
        .user_agent(concat!("domotic-display/", env!("CARGO_PKG_VERSION")))
        .timeout_connect(Some(Duration::from_secs(5)))
        .timeout_per_read(read_timeout)
        .timeout_global(global)
        .build()
        .new_agent()
}

impl Api {
    /// `base`: the platform origin (config `api_url`), without `/api/v1`.
    pub fn new(base: &str, token: &str) -> Self {
        Self {
            base: format!("{base}/api/v1"),
            auth: format!("Bearer {token}"),
            calls: agent(
                Some(Duration::from_secs(20)),
                Some(Duration::from_secs(30)),
                0,
            ),
            commands: agent(Some(COMMAND_TIMEOUT), Some(COMMAND_TIMEOUT), 0),
            images: agent(
                Some(Duration::from_secs(20)),
                Some(Duration::from_secs(60)),
                3,
            ),
            stream: agent(Some(STREAM_READ_TIMEOUT), None, 0),
        }
    }

    /// The render model; `NotModified` when `etag` still matches.
    pub fn snapshot(&self, etag: Option<&str>) -> Result<SnapshotFetch, ApiError> {
        let mut req = self
            .calls
            .get(format!("{}/display/snapshot", self.base))
            .header("Authorization", &self.auth);
        if let Some(e) = etag {
            req = req.header("If-None-Match", format!("\"{e}\""));
        }
        let mut res = req.call().map_err(net)?;
        let status = res.status().as_u16();
        classify(status)?;
        if status == 304 {
            return Ok(SnapshotFetch::NotModified);
        }
        let raw = res
            .body_mut()
            .with_config()
            .limit(SNAPSHOT_MAX)
            .read_to_vec()
            .map_err(net)?;
        let snapshot: Snapshot =
            serde_json::from_slice(&raw).map_err(|e| ApiError::Invalid(e.to_string()))?;
        if snapshot.contract != crate::contract::CONTRACT_VERSION {
            return Err(ApiError::Invalid(format!(
                "contract {} (this display speaks {})",
                snapshot.contract,
                crate::contract::CONTRACT_VERSION
            )));
        }
        Ok(SnapshotFetch::New {
            snapshot: Box::new(snapshot),
            raw,
        })
    }

    pub fn command(&self, request: &CommandRequest) -> Result<CommandResponse, ApiError> {
        let mut res = self
            .commands
            .post(format!("{}/display/command", self.base))
            .header("Authorization", &self.auth)
            .send_json(request)
            .map_err(command_error)?;
        let status = res.status().as_u16();
        let body = res
            .body_mut()
            .with_config()
            .limit(COMMAND_MAX)
            .read_to_vec()
            .unwrap_or_default();
        // A refusal (403 critical, 404, 400) still answers {ok:false, code}.
        if let Ok(answer) = serde_json::from_slice::<CommandResponse>(&body) {
            if status == 401 {
                return Err(ApiError::Unauthorized);
            }
            return Ok(answer);
        }
        classify(status)?;
        Err(ApiError::Invalid(format!(
            "HTTP {status} without an answer"
        )))
    }

    /// The plan image (a public web asset: sent without the token).
    pub fn image(&self, url: &str) -> Result<Vec<u8>, ApiError> {
        self.public_image(url, IMAGE_MAX)
    }

    /// A device's picture (zigbee2mqtt's site: no token either).
    pub fn photo(&self, url: &str) -> Result<Vec<u8>, ApiError> {
        if !photo_url_allowed(url) {
            return Err(ApiError::Invalid("not a zigbee2mqtt picture".into()));
        }
        self.public_image(url, crate::cache::PHOTO_MAX)
    }

    fn public_image(&self, url: &str, limit: u64) -> Result<Vec<u8>, ApiError> {
        if !image_url_allowed(url) {
            return Err(ApiError::Invalid("image must be https".into()));
        }
        // An https image never redirects to http.
        let mut res = self
            .images
            .get(url)
            .config()
            .https_only(url.starts_with("https://"))
            .build()
            .call()
            .map_err(net)?;
        classify(res.status().as_u16())?;
        res.body_mut()
            .with_config()
            .limit(limit)
            .read_to_vec()
            .map_err(net)
    }

    /// Opens the live stream and hands each event to `on_event` until the
    /// connection ends (`Ok`) or fails. `on_open` runs once it is accepted.
    pub fn stream(
        &self,
        mut on_open: impl FnMut(),
        mut on_event: impl FnMut(StreamEvent),
    ) -> Result<(), ApiError> {
        let res = self
            .stream
            .get(format!("{}/display/stream", self.base))
            .header("Authorization", &self.auth)
            .header("Accept", "text/event-stream")
            .call()
            .map_err(net)?;
        classify(res.status().as_u16())?;
        on_open();
        let reader = res.into_body().into_reader();
        let mut lines = BufReader::new(reader.take(u64::MAX));
        let mut parser = sse::Parser::default();
        let mut line = String::new();
        loop {
            line.clear();
            let n = (&mut lines)
                .take(LINE_MAX as u64)
                .read_line(&mut line)
                .map_err(|e| ApiError::Network(e.to_string()))?;
            if n == 0 {
                return Ok(());
            }
            if n >= LINE_MAX && !line.ends_with('\n') {
                return Err(ApiError::Invalid("stream line too long".into()));
            }
            if let Some(data) = parser.line(line.trim_end_matches('\n'))
                && let Some(event) = StreamEvent::parse(&data)
            {
                on_event(event);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_codes_map_to_what_the_display_does() {
        assert!(classify(200).is_ok());
        assert!(classify(304).is_ok());
        assert!(matches!(classify(401), Err(ApiError::Unauthorized)));
        assert!(matches!(classify(403), Err(ApiError::Unauthorized)));
        assert!(matches!(classify(429), Err(ApiError::Busy)));
        assert!(matches!(classify(503), Err(ApiError::Status(503))));
    }

    #[test]
    fn device_pictures_come_only_from_zigbee2mqtt() {
        assert!(photo_url_allowed(
            "https://www.zigbee2mqtt.io/images/devices/LED1545G12.png"
        ));
        assert!(photo_url_allowed(
            "https://www.zigbee2mqtt.io/images/devices/TS0601_(x)+v2.png"
        ));
        for bad in [
            "https://www.zigbee2mqtt.io/images/devices/",
            "https://www.zigbee2mqtt.io/images/devices/a/b.png",
            "https://www.zigbee2mqtt.io/images/devices/../x.png",
            "https://www.zigbee2mqtt.io/images/devices/x.png?y=1",
            "https://www.zigbee2mqtt.io/images/devices/x%2F.png",
            "https://www.zigbee2mqtt.io.evil.com/images/devices/x.png",
            "https://www.zigbee2mqtt.io@evil.com/images/devices/x.png",
            "http://www.zigbee2mqtt.io/images/devices/x.png",
            "https://192.168.1.1/images/devices/x.png",
        ] {
            assert!(!photo_url_allowed(bad), "{bad}");
        }
    }

    #[test]
    fn plan_images_are_https_or_loopback() {
        assert!(image_url_allowed(
            "https://app.example.com/homes/home-1.jpg"
        ));
        assert!(image_url_allowed("http://127.0.0.1:8080/plan.jpg"));
        assert!(!image_url_allowed("http://app.example.com/plan.jpg"));
        assert!(!image_url_allowed("http://127.0.0.1.evil.com/plan.jpg"));
        assert!(!image_url_allowed("file:///etc/passwd"));
        assert!(!image_url_allowed("http://127.0.0.1:1@lan-host/plan.png"));
        assert!(!image_url_allowed("http://localhost:@10.0.0.1/"));
        assert!(!image_url_allowed("https://user@cdn.example.com/plan.jpg"));
        assert!(!image_url_allowed("http://127.0.0.1\\@evil.com/"));
        assert!(!image_url_allowed("HTTP://127.0.0.1/plan.png"));
        assert!(!image_url_allowed("https:///plan.png"));
        assert!(image_url_allowed("http://127.0.0.1/plan.png?v=2"));
        assert!(image_url_allowed("http://[::1]:8099/plan.png"));
        assert!(image_url_allowed("https://cdn.example.com/p.jpg?sig=a@b"));
    }
}
