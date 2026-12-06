//! The display API, contract v1, as the platform sends it
//! (`libs/models/src/display/contract.ts`). Readers ignore fields they do
//! not know; an unknown kind or role is kept as text and drawn as `other`.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::HashMap;

pub const CONTRACT_VERSION: u32 = 1;

pub type Vec2 = [f32; 2];
pub type Vec3 = [f32; 3];

/// A device value: what `data` and `on`/`off` hold.
pub type Scalar = Value;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub contract: u32,
    pub revision: String,
    pub generated_at: String,
    pub home: Home,
    pub display: DisplayInfo,
    pub palette: Palette,
    pub plan: Plan,
    pub scene: Option<Scene>,
    pub devices: Vec<Device>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Home {
    pub id: String,
    pub unique_id: String,
    pub name: String,
    pub timezone: Option<String>,
    pub connected: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayInfo {
    pub id: String,
    pub name: String,
    pub language: String,
    pub allow_control: bool,
    pub allow_critical: bool,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
pub struct Palette {
    #[serde(default)]
    pub rooms: HashMap<String, String>,
    #[serde(default)]
    pub floors: HashMap<String, String>,
    #[serde(default)]
    pub parts: HashMap<String, String>,
    #[serde(default)]
    pub ui: HashMap<String, String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PlanKind {
    Image,
    Layout,
    None,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Plan {
    pub preferred: PlanKind,
    pub image: Option<PlanImage>,
    #[serde(default)]
    pub levels: Vec<PlanLevel>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct PlanImage {
    pub url: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct PlanLevel {
    pub id: String,
    pub name: String,
    pub shapes: PlanShapes,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
pub struct ViewBox {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct PlanShapes {
    #[serde(rename = "viewBox")]
    pub view_box: ViewBox,
    #[serde(default)]
    pub rooms: Vec<PlanRoom>,
    #[serde(default)]
    pub walls: Vec<PlanWall>,
    #[serde(default)]
    pub openings: Vec<PlanOpening>,
    #[serde(default)]
    pub devices: Vec<PlanDevice>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct PlanRoom {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub points: Vec<Vec2>,
    pub area: f32,
    pub label: Vec2,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct PlanWall {
    pub id: String,
    pub pieces: Vec<Vec<Vec2>>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanOpening {
    pub id: String,
    pub wall_id: String,
    pub kind: String,
    pub a: Vec2,
    pub b: Vec2,
    pub thickness: f32,
    pub swing: Option<Swing>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Swing {
    pub hinge: Vec2,
    pub closed: Vec2,
    pub open: Vec2,
    pub radius: f32,
    pub sweep: u8,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanDevice {
    pub device_id: String,
    pub at: Vec2,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Scene {
    pub levels: Vec<SceneLevel>,
    pub bounds: Option<Bounds>,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
pub struct Bounds {
    pub min: Vec3,
    pub max: Vec3,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct SceneLevel {
    pub id: String,
    pub name: String,
    pub elevation: f32,
    pub height: f32,
    #[serde(default)]
    pub floors: Vec<SceneFloor>,
    #[serde(default)]
    pub walls: Vec<SceneWall>,
    #[serde(default)]
    pub boxes: Vec<SceneBox>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneFloor {
    pub room_id: String,
    pub kind: String,
    pub floor: String,
    pub polygon: Vec<Vec2>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct SceneWall {
    pub id: String,
    /// Unit vector (x, z) pointing out of the home.
    pub out: Vec2,
}

/// A box: centre `p` (world, metres), rotation `r` about Y, size `s`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct SceneBox {
    pub p: Vec3,
    pub r: f32,
    pub s: Vec3,
    pub role: String,
    pub color: Option<String>,
    pub wall: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: String,
    pub unique_id: String,
    pub protocol: String,
    pub name: String,
    /// Its model's picture (https), for the marker; else its icon.
    #[serde(default)]
    pub image: Option<String>,
    /// The room it stands in on the layout; none outside every room, not
    /// placed, or from an older platform.
    #[serde(default)]
    pub room: Option<Room>,
    pub kind: String,
    pub critical: bool,
    pub online: bool,
    pub pos2d: Option<Pos2d>,
    pub place3d: Option<Place3d>,
    pub primary: Option<Primary>,
    #[serde(default)]
    pub controls: Vec<Control>,
    #[serde(default)]
    pub readings: Vec<Reading>,
    #[serde(default)]
    pub data: Map<String, Value>,
    pub updated_at: Option<String>,
}

/// A room, for the device cards: `order` sorts the rooms (level, name).
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct Room {
    pub id: String,
    pub name: String,
    pub order: u32,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
pub struct Pos2d {
    pub x: f32,
    pub y: f32,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Place3d {
    pub level_id: String,
    pub position: Vec3,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Primary {
    pub property: String,
    pub on: Scalar,
    pub off: Scalar,
}

/// A control the quick panel shows. An unknown type is skipped (never
/// guessed into a command).
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Control {
    Binary {
        property: String,
        on: Scalar,
        off: Scalar,
    },
    Numeric {
        property: String,
        min: f64,
        max: f64,
        step: Option<f64>,
        unit: Option<String>,
    },
    Enum {
        property: String,
        values: Vec<Scalar>,
    },
    /// A light's colour, picked among `presets` (`#rrggbb`); sent as
    /// `{"hex": …}`, which the platform turns into the bulb's own format.
    Color {
        property: String,
        presets: Vec<String>,
    },
    #[serde(other)]
    Unknown,
}

impl Control {
    pub fn property(&self) -> Option<&str> {
        match self {
            Self::Binary { property, .. }
            | Self::Numeric { property, .. }
            | Self::Enum { property, .. }
            | Self::Color { property, .. } => Some(property),
            Self::Unknown => None,
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reading {
    pub property: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub unit: Option<String>,
    pub device_class: Option<String>,
    /// Binary, when the platform says: the value that means on (open,
    /// detected…) and off. zigbee2mqtt's `contact` is on when `false`.
    #[serde(default)]
    pub on: Option<Value>,
    #[serde(default)]
    pub off: Option<Value>,
}

/// One `data:` line of `GET /display/stream`. Unknown topics are `Other`
/// (ignored), so a newer platform does not break an older display.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(tag = "topic", content = "payload")]
pub enum StreamEvent {
    #[serde(rename = "sensor.data", rename_all = "camelCase")]
    SensorData {
        device_id: String,
        timestamp: Value,
        data: Map<String, Value>,
    },
    #[serde(rename = "device.availability", rename_all = "camelCase")]
    Availability { device_id: String, online: bool },
    #[serde(rename = "home.status")]
    HomeStatus { connected: bool },
    #[serde(rename = "display.model.changed")]
    ModelChanged {},
    #[serde(rename = "ping")]
    Ping { timestamp: f64 },
    #[serde(other)]
    Other,
}

#[derive(Deserialize)]
struct Framed {
    topic: String,
    #[serde(default)]
    payload: Value,
}

impl StreamEvent {
    const KNOWN: [&'static str; 5] = [
        "sensor.data",
        "device.availability",
        "home.status",
        "display.model.changed",
        "ping",
    ];

    /// Parses a `data:` payload. A topic this display does not know is
    /// `Other`; malformed JSON or a known topic with a bad payload is `None`.
    pub fn parse(data: &str) -> Option<Self> {
        let framed: Framed = serde_json::from_str(data).ok()?;
        if !Self::KNOWN.contains(&framed.topic.as_str()) {
            return Some(Self::Other);
        }
        serde_json::from_value(serde_json::json!({
            "topic": framed.topic,
            "payload": framed.payload,
        }))
        .ok()
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandRequest {
    pub request_id: String,
    pub device_id: String,
    pub command: Map<String, Value>,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandResponse {
    pub request_id: String,
    pub ok: bool,
    pub code: Option<String>,
    pub error: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(name: &str) -> String {
        let path = format!("{}/contract/fixtures/{name}", env!("CARGO_MANIFEST_DIR"));
        std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))
    }

    #[test]
    fn the_snapshot_fixture_deserializes() {
        let s: Snapshot = serde_json::from_str(&fixture("snapshot.v1.json")).unwrap();
        assert_eq!(s.contract, CONTRACT_VERSION);
        assert_eq!(s.revision.len(), 64);
        assert_eq!(s.plan.preferred, PlanKind::Layout);
        assert!(!s.plan.levels[0].shapes.rooms.is_empty());
        let scene = s.scene.as_ref().unwrap();
        assert!(!scene.levels[0].boxes.is_empty());
        assert!(s.devices.iter().any(|d| d.critical));
        let light = s.devices.iter().find(|d| d.kind == "light").unwrap();
        assert_eq!(light.primary.as_ref().unwrap().property, "state");
        assert!(matches!(light.controls[0], Control::Numeric { .. }));
    }

    #[test]
    fn a_light_may_carry_its_colour_swatches() {
        let s: Snapshot = serde_json::from_str(&fixture("snapshot.v1.json")).unwrap();
        let light = s.devices.iter().find(|d| d.kind == "light").unwrap();
        let Control::Color { property, presets } = &light.controls[1] else {
            panic!("no colour: {:?}", light.controls);
        };
        assert_eq!(property, "color");
        assert_eq!(presets.len(), 9);
        assert_eq!(presets[0], "#FF0018");
        assert_eq!(light.controls[1].property(), Some("color"));
    }

    #[test]
    fn a_device_may_carry_its_picture() {
        let s: Snapshot = serde_json::from_str(&fixture("snapshot.v1.json")).unwrap();
        let images: Vec<Option<&str>> = s.devices.iter().map(|d| d.image.as_deref()).collect();
        assert_eq!(
            images,
            [
                Some("https://www.zigbee2mqtt.io/images/devices/LED1545G12.png"),
                None, // null
                None, // absent: a platform from before the field
                None,
            ]
        );
    }

    #[test]
    fn every_stream_event_fixture_parses() {
        let lines: Vec<Value> = serde_json::from_str(&fixture("stream-events.v1.json")).unwrap();
        let events: Vec<StreamEvent> = lines
            .iter()
            .map(|v| StreamEvent::parse(&v.to_string()).unwrap())
            .collect();
        assert!(matches!(events[0], StreamEvent::SensorData { .. }));
        assert!(matches!(
            events[1],
            StreamEvent::Availability { online: false, .. }
        ));
        assert_eq!(events[2], StreamEvent::HomeStatus { connected: true });
        assert_eq!(events[3], StreamEvent::ModelChanged {});
        assert!(matches!(events[4], StreamEvent::Ping { .. }));
    }

    #[test]
    fn the_command_fixture_round_trips() {
        let v: Value = serde_json::from_str(&fixture("command.v1.json")).unwrap();
        let req: CommandRequest = serde_json::from_value(v["request"].clone()).unwrap();
        assert_eq!(serde_json::to_value(&req).unwrap(), v["request"]);
        let refused: CommandResponse = serde_json::from_value(v["responses"][1].clone()).unwrap();
        assert!(!refused.ok);
        assert_eq!(refused.code.as_deref(), Some("FORBIDDEN_CRITICAL"));
    }

    #[test]
    fn unknown_topics_and_control_types_are_tolerated() {
        assert_eq!(
            StreamEvent::parse(r#"{"topic":"home.renamed","payload":{"x":1}}"#),
            Some(StreamEvent::Other)
        );
        assert_eq!(StreamEvent::parse("not json"), None);
        let c: Control =
            serde_json::from_str(r#"{"type":"text","property":"name","max":32}"#).unwrap();
        assert!(matches!(c, Control::Unknown));
        assert_eq!(c.property(), None);
    }
}
