//! domotic-display: the home touch display for the Orange Pi.
//!
//! `domotic-display info`  — outputs, modes and touchscreen found.
//! `domotic-display spike` — F0 hardware spike (see `spike.rs`).

mod cube;
mod kms;
mod spike;
mod touch;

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
        _ => {
            eprintln!("usage: domotic-display info | spike");
            std::process::exit(2);
        }
    }
}
