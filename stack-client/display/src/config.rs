//! `/etc/domotic-display/display.env` (as the web shows it once), with
//! the process environment on top. Fails closed: a bad value is an error
//! at start, never a silent default.

use crate::kms::OffMethod;
use anyhow::{Result, anyhow, bail};
use std::collections::HashMap;
use std::path::PathBuf;
use std::time::Duration;

pub const DEFAULT_ENV_FILE: &str = "/etc/domotic-display/display.env";
const DEFAULT_STATE_DIR: &str = "/var/lib/domotic-display";
const LANGUAGES: [&str; 3] = ["en", "es", "fr"];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Connection {
    Cloud,
}

/// `Debug` by hand: the token and the PIN never reach a log.
#[derive(Clone)]
pub struct Config {
    /// `https://host[/prefix]` without `/api/v1` (the app adds it).
    pub api_url: String,
    pub token: String,
    pub connection: Connection,
    /// Forced UI language; else the snapshot's.
    pub language: Option<String>,
    /// Asked before critical actions (locks, alarms).
    pub pin: Option<String>,
    /// `None`: never turn off by itself.
    pub idle_off: Option<Duration>,
    pub screen_off: OffMethod,
    pub kms_mode: Option<String>,
    pub touch_device: Option<PathBuf>,
    pub state_dir: PathBuf,
}

impl std::fmt::Debug for Config {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Config")
            .field("api_url", &self.api_url)
            .field("token", &"<hidden>")
            .field("connection", &self.connection)
            .field("language", &self.language)
            .field("pin", &self.pin.as_ref().map(|_| "<hidden>"))
            .field("idle_off", &self.idle_off)
            .field("screen_off", &self.screen_off)
            .field("kms_mode", &self.kms_mode)
            .field("touch_device", &self.touch_device)
            .field("state_dir", &self.state_dir)
            .finish()
    }
}

/// `KEY=value` lines; `#` comments; optional matching quotes.
pub fn parse_env(text: &str) -> HashMap<String, String> {
    text.lines()
        .filter_map(|line| {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                return None;
            }
            let line = line.strip_prefix("export ").unwrap_or(line);
            let (k, v) = line.split_once('=')?;
            let mut v = v.trim();
            if !(v.starts_with('"') || v.starts_with('\'')) {
                // An inline comment, as in the web's template.
                v = v.split(" #").next().unwrap_or(v).trim();
            } else if v.len() >= 2 && v.ends_with(&v[..1]) {
                v = &v[1..v.len() - 1];
            }
            Some((k.trim().to_string(), v.to_string()))
        })
        .collect()
}

fn is_loopback(host: &str) -> bool {
    matches!(host, "localhost" | "127.0.0.1" | "[::1]")
}

/// The platform origin: https, or http only on this machine.
fn api_url(raw: &str) -> Result<String> {
    let url = raw.trim().trim_end_matches('/');
    let url = url.strip_suffix("/api/v1").unwrap_or(url);
    let (scheme, rest) = url
        .split_once("://")
        .ok_or_else(|| anyhow!("CENTRAL_API_URL must be a URL, not {raw:?}"))?;
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host_only = if host.starts_with('[') {
        host.split_inclusive(']').next().unwrap_or(host)
    } else {
        host.split(':').next().unwrap_or(host)
    };
    if host_only.is_empty() || rest.contains(['?', '#', '@']) {
        bail!("CENTRAL_API_URL must be a plain origin, not {raw:?}");
    }
    match scheme {
        "https" => Ok(url.to_string()),
        "http" if is_loopback(host_only) => Ok(url.to_string()),
        "http" => bail!("CENTRAL_API_URL must use https (http only for this machine)"),
        _ => bail!("CENTRAL_API_URL must use https, not {scheme}"),
    }
}

fn token(raw: &str) -> Result<String> {
    let ok = raw.len() <= 64
        && raw.len() > 20
        && raw.starts_with("dsp_")
        && raw[4..]
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if ok {
        Ok(raw.to_string())
    } else {
        bail!("DISPLAY_TOKEN is not a display token (dsp_…): create one in the web")
    }
}

fn flag(vars: &HashMap<String, String>, key: &str) -> Result<bool> {
    match vars.get(key).map(String::as_str) {
        None | Some("" | "0" | "false") => Ok(false),
        Some("1" | "true") => Ok(true),
        Some(other) => bail!("{key} must be 1 or 0, not {other:?}"),
    }
}

impl Config {
    /// From `vars` (the env file, then the environment on top).
    pub fn from_vars(vars: &HashMap<String, String>) -> Result<Self> {
        let get = |k: &str| vars.get(k).map(String::as_str).filter(|v| !v.is_empty());
        let api_url =
            api_url(get("CENTRAL_API_URL").ok_or_else(|| anyhow!("CENTRAL_API_URL is missing"))?)?;
        let token =
            token(get("DISPLAY_TOKEN").ok_or_else(|| anyhow!("DISPLAY_TOKEN is missing"))?)?;
        let connection = match get("CONNECTION").unwrap_or("cloud") {
            // `auto` picks the hub when one is healthy; without hub support
            // (F5) that is always the cloud.
            "cloud" | "auto" => Connection::Cloud,
            "hub" => bail!("CONNECTION=hub is not available in this version yet: use cloud"),
            other => bail!("CONNECTION must be cloud, auto or hub, not {other:?}"),
        };
        let language = match get("DISPLAY_LANG") {
            None => None,
            Some(l) if LANGUAGES.contains(&l) => Some(l.to_string()),
            Some(l) => bail!("DISPLAY_LANG must be en, es or fr, not {l:?}"),
        };
        let pin = match get("DISPLAY_PIN") {
            None => None,
            Some(p) if (4..=8).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit()) => {
                Some(p.to_string())
            }
            Some(_) => bail!("DISPLAY_PIN must be 4 to 8 digits"),
        };
        let idle_off = match get("SCREEN_IDLE_MINUTES") {
            None => Some(Duration::from_secs(5 * 60)),
            Some(m) => match m.parse::<u64>() {
                Ok(0) => None,
                Ok(m) if m <= 24 * 60 => Some(Duration::from_secs(m * 60)),
                _ => bail!("SCREEN_IDLE_MINUTES must be 0 (never) to 1440, not {m:?}"),
            },
        };
        let screen_off = OffMethod::parse(get("SCREEN_OFF").unwrap_or("dpms"))?;
        let kms_mode = match get("KMS_MODE") {
            None => None,
            Some(m)
                if m.split_once('x')
                    .is_some_and(|(w, h)| w.parse::<u16>().is_ok() && h.parse::<u16>().is_ok()) =>
            {
                Some(m.to_string())
            }
            Some(m) => bail!("KMS_MODE must look like 1024x600, not {m:?}"),
        };
        // Validated here so a typo stops the start, not the first touch.
        flag(vars, "TOUCH_SWAP_XY")?;
        flag(vars, "TOUCH_INVERT_X")?;
        flag(vars, "TOUCH_INVERT_Y")?;
        Ok(Self {
            api_url,
            token,
            connection,
            language,
            pin,
            idle_off,
            screen_off,
            kms_mode,
            touch_device: get("TOUCH_DEVICE").map(PathBuf::from),
            state_dir: PathBuf::from(get("DISPLAY_STATE_DIR").unwrap_or(DEFAULT_STATE_DIR)),
        })
    }

    pub fn load() -> Result<Self> {
        Self::from_vars(&vars()?)
    }
}

/// The env file (`DISPLAY_ENV_FILE` or the default), then the environment on top.
pub fn vars() -> Result<HashMap<String, String>> {
    let path = std::env::var("DISPLAY_ENV_FILE").unwrap_or_else(|_| DEFAULT_ENV_FILE.into());
    let mut vars = match std::fs::read_to_string(&path) {
        Ok(text) => parse_env(&text),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => HashMap::new(),
        Err(e) => bail!("cannot read {path}: {e}"),
    };
    vars.extend(std::env::vars());
    Ok(vars)
}

#[cfg(test)]
mod tests {
    use super::*;

    const TOKEN: &str = "dsp_abcdefghijklmnopqrstuvwxyz0123456789-_ABCD";

    fn vars(extra: &[(&str, &str)]) -> HashMap<String, String> {
        let mut v: HashMap<String, String> = [
            ("CENTRAL_API_URL", "https://app.example.com"),
            ("DISPLAY_TOKEN", TOKEN),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
        for (k, val) in extra {
            v.insert(k.to_string(), val.to_string());
        }
        v
    }

    #[test]
    fn the_web_template_parses() {
        let text = format!(
            "# /etc/domotic-display/display.env (chmod 600)\n\
             CENTRAL_API_URL=https://app.example.com\nDISPLAY_TOKEN={TOKEN}\n\
             CONNECTION=cloud\nDISPLAY_LANG=es\n\n# Optional\n\
             # DISPLAY_PIN=1234            # asked before locks and alarms\n\
             SCREEN_IDLE_MINUTES=5       # turn the screen off after inactivity\n"
        );
        let c = Config::from_vars(&parse_env(&text)).unwrap();
        assert_eq!(c.api_url, "https://app.example.com");
        assert_eq!(c.language.as_deref(), Some("es"));
        assert_eq!(c.pin, None);
        assert_eq!(c.idle_off, Some(Duration::from_secs(300)));
        assert_eq!(c.connection, Connection::Cloud);
    }

    #[test]
    fn the_api_url_is_https_or_loopback() {
        assert!(
            Config::from_vars(&vars(&[("CENTRAL_API_URL", "http://app.example.com")])).is_err()
        );
        assert!(Config::from_vars(&vars(&[("CENTRAL_API_URL", "ftp://x")])).is_err());
        assert!(Config::from_vars(&vars(&[("CENTRAL_API_URL", "https://u:p@x.com")])).is_err());
        let c = Config::from_vars(&vars(&[(
            "CENTRAL_API_URL",
            "http://127.0.0.1:3000/api/v1/",
        )]))
        .unwrap();
        assert_eq!(c.api_url, "http://127.0.0.1:3000");
        let c = Config::from_vars(&vars(&[("CENTRAL_API_URL", "https://x.com/domotic")])).unwrap();
        assert_eq!(c.api_url, "https://x.com/domotic");
    }

    #[test]
    fn a_missing_or_foreign_token_stops_the_start() {
        let mut v = vars(&[]);
        v.remove("DISPLAY_TOKEN");
        assert!(Config::from_vars(&v).is_err());
        assert!(
            Config::from_vars(&vars(&[(
                "DISPLAY_TOKEN",
                "mcp_abcdefghijklmnopqrstuvwxyz"
            )]))
            .is_err()
        );
        assert!(Config::from_vars(&vars(&[("DISPLAY_TOKEN", "dsp_short")])).is_err());
        assert!(
            Config::from_vars(&vars(&[(
                "DISPLAY_TOKEN",
                "dsp_abcdefghijklmnopqrstuv wxyz"
            )]))
            .is_err()
        );
    }

    #[test]
    fn debug_output_hides_the_token_and_the_pin() {
        let vars: HashMap<String, String> = [
            ("CENTRAL_API_URL", "https://p.example.com"),
            ("DISPLAY_TOKEN", "dsp_secret-token-value-123456"),
            ("DISPLAY_PIN", "4321"),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
        let text = format!("{:?}", Config::from_vars(&vars).unwrap());
        assert!(
            !text.contains("secret-token") && !text.contains("4321"),
            "{text}"
        );
    }

    #[test]
    fn unknown_values_are_errors_not_defaults() {
        for (k, v) in [
            ("CONNECTION", "lan"),
            ("CONNECTION", "hub"),
            ("DISPLAY_LANG", "de"),
            ("DISPLAY_PIN", "12a4"),
            ("DISPLAY_PIN", "123"),
            ("SCREEN_IDLE_MINUTES", "-1"),
            ("SCREEN_OFF", "sleep"),
            ("KMS_MODE", "big"),
            ("TOUCH_SWAP_XY", "yes"),
        ] {
            assert!(Config::from_vars(&vars(&[(k, v)])).is_err(), "{k}={v}");
        }
    }

    #[test]
    fn zero_idle_minutes_never_turns_off() {
        let c = Config::from_vars(&vars(&[
            ("SCREEN_IDLE_MINUTES", "0"),
            ("CONNECTION", "auto"),
        ]))
        .unwrap();
        assert_eq!(c.idle_off, None);
        assert_eq!(c.connection, Connection::Cloud);
    }

    #[test]
    fn quotes_and_export_are_accepted() {
        let v = parse_env("export DISPLAY_PIN=\"0042\"\nX='a # b'\n");
        assert_eq!(v["DISPLAY_PIN"], "0042");
        assert_eq!(v["X"], "a # b");
    }
}
