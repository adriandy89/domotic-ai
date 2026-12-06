//! domotic-display: the home touch display for the Orange Pi.
//!
//! `domotic-display`       — the display (config: /etc/domotic-display/display.env).
//! `domotic-display info`  — outputs, modes and touchscreen found.
//! `domotic-display spike` — F0 hardware spike (see `spike.rs`).
//! `domotic-display touch-watch` — root helper: resets the touch's USB hub (see `usbwatch.rs`).

mod api;
mod app;
mod cache;
mod command;
mod config;
mod contract;
mod cube;
mod debug;
mod hub;
mod i18n;
mod kms;
mod lens;
mod model;
mod power;
mod scene3d;
mod sense;
mod spike;
mod sse;
mod touch;
mod ui;
mod usbwatch;

use anyhow::Result;

fn info() -> Result<()> {
    print!("{}", kms::describe());
    match touch::find(None) {
        Ok((path, dev)) => println!("touch: {} {}", path.display(), dev.name().unwrap_or("?")),
        Err(e) => println!("touch: {e:#}"),
    }
    Ok(())
}

fn main() -> Result<()> {
    match std::env::args().nth(1).as_deref() {
        Some("info") => info(),
        Some("spike") => spike::run(),
        Some("touch-watch") => usbwatch::run(),
        None | Some("run") => app::run(),
        _ => {
            eprintln!("usage: domotic-display [run | info | spike | touch-watch]");
            std::process::exit(2);
        }
    }
}
