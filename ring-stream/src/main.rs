//! Bridge-facing ring reader. Stdout is one JSON object per line:
//!   {"type":"status","state":"connecting"|"connected"|"streaming"}
//!   {"type":"sample","t":<ms since epoch>,"x":..,"y":..,"z":..}
//!   {"type":"device","model":"Oura Ring 5","firmware":"2.2.2","serial":"…","hardware":"COR_08"}  (once, after auth)
//!   {"type":"battery","percent":N}                                                           (~every 3 min)
//!   {"type":"history","name":"<event name>","ts":<ring ds>,"unix":<est. s|null>,"decoded":{…}}
//!   {"type":"clock","ts":<ring ds>,"unix":<s>}                                               (each rtc_beacon)
//! Diagnostics go to stderr. On SIGINT/SIGTERM the real-time stream is turned
//! off before exiting, since it drains the ring battery otherwise.
//!
//! History is read from the ring's event buffer WITHOUT acknowledging it: only
//! `GetEvent(start, max>0)` reads, never the max=0 ack form, never a data flush,
//! never a time sync. The official app still receives every event later.
//! History reads share the notification channel with the accelerometer stream;
//! each reader filters frames by tag (0x33 = ACM, 0x11 / >= 0x41 = history,
//! 0x0d = battery), so the sample loop is never blocked.

use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use anyhow::{anyhow, Context, Result};
use oura_link::{ble::BleTransport, transport::Transport, OuraClient};
use oura_protocol::events::RingEvent;
use oura_protocol::protocol::{self, Packet};
use serde_json::json;
use tokio::signal::unix::{signal, SignalKind};
use tokio::sync::broadcast::error::RecvError;

/// Length of one real-time session; the ring auto-stops after the requested
/// minutes, so we re-arm in chunks for as long as the process runs.
const CHUNK: Duration = Duration::from_secs(10 * 60);
/// How often the history buffer is tailed.
const TAIL_EVERY: Duration = Duration::from_secs(20);
const BATTERY_EVERY: Duration = Duration::from_secs(180);
/// On start, re-read this much history before the newest event (deciseconds).
const BACKFILL_DS: u32 = 600;
/// Without an rtc_beacon, the newest event is assumed to be this old (seconds).
const ASSUMED_LAG_S: f64 = 15.0;
/// Events forwarded to the bridge (everything else stays on the ring untouched).
const FORWARD: &[&str] = &[
    "ibi_and_amplitude_event",
    "green_ibi_quality_event",
    "hrv_event",
    "temp_event",
    "temp_period",
    "sleep_temp_event",
    "motion_event",
    "wear_event",
    "state_change",
    "spo2_r_pi_event",
    "activity_information",
    "real_step_event_feature_1",
];

fn now_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis()
}

fn now_s() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs_f64()
}

fn status(state: &str) {
    println!(r#"{{"type":"status","state":"{state}"}}"#);
}

fn emit(v: serde_json::Value) {
    println!("{v}");
}

fn load_key(path: &str) -> Result<[u8; 16]> {
    let text = std::fs::read_to_string(path).with_context(|| format!("reading key file {path}"))?;
    let bytes = hex::decode(text.trim()).context("key file is not valid hex")?;
    bytes.try_into().map_err(|_| anyhow!("auth key must be exactly 16 bytes"))
}

/// Hardware code prefix → product (see open_oura docs/firmware-update.md).
fn model_for(hw: &str) -> &'static str {
    match hw.get(..4).unwrap_or("") {
        "COR_" => "Oura Ring 5",
        "ORE_" | "JAD_" => "Oura Ring 4",
        "BLB_" => "Oura Ring 3",
        _ => "Oura Ring",
    }
}

/// Requests with a known response tag still wait forever while ACM frames keep
/// the link busy (the quiet window never elapses), so every one is time-boxed.
async fn timed<T, E>(f: impl std::future::Future<Output = std::result::Result<T, E>>) -> Option<T> {
    match tokio::time::timeout(Duration::from_secs(6), f).await {
        Ok(Ok(v)) => Some(v),
        _ => None,
    }
}

/// Ring time (deciseconds since boot) ↔ unix seconds.
struct Clock {
    anchor: Option<(u32, f64)>,
    /// true once anchored by an rtc_beacon rather than estimated.
    exact: bool,
}

impl Clock {
    fn unix(&self, ts: u32) -> Option<f64> {
        self.anchor.map(|(rts, unix)| unix + (ts as f64 - rts as f64) / 10.0)
    }
}

/// One read-only GetEvent batch from `start`: (events, got the 0x11 summary).
async fn read_batch(client: &OuraClient<BleTransport>, start: u32, max: u8) -> Result<(Vec<RingEvent>, bool)> {
    let mut rx = client.transport().subscribe();
    while rx.try_recv().is_ok() {}
    // max > 0 is a plain read; max == 0 would acknowledge (delete) — never sent.
    debug_assert!(max > 0);
    client.transport().write(&protocol::req_get_event(start, max.max(1), -1)).await?;
    let mut events = Vec::new();
    let deadline = Instant::now() + Duration::from_secs(8);
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Ok((events, false));
        }
        match tokio::time::timeout(left.min(Duration::from_millis(2500)), rx.recv()).await {
            Ok(Ok(frame)) => {
                if frame.first() == Some(&protocol::realtime::ACM_RESPONSE_TAG) {
                    continue;
                }
                let mut done = false;
                for p in Packet::parse_many(&frame) {
                    if p.tag == 0x11 {
                        done = true;
                    } else if p.tag >= protocol::HISTORY_EVENT_PREFIX {
                        events.push(RingEvent::from_packet(&p));
                    }
                }
                if done {
                    return Ok((events, true));
                }
            }
            Ok(Err(RecvError::Lagged(_))) => continue,
            Ok(Err(RecvError::Closed)) => return Err(anyhow!("link closed")),
            Err(_) => return Ok((events, false)),
        }
    }
}

/// Newest event timestamp, by binary search on the start cursor with 1-event reads.
async fn find_newest(client: &OuraClient<BleTransport>) -> Result<Option<u32>> {
    let (first, _) = read_batch(client, 0, 1).await?;
    let Some(oldest) = first.iter().map(|e| e.timestamp).min() else { return Ok(None) };
    let (mut lo, mut hi) = (oldest, u32::MAX / 2);
    if lo >= hi {
        return Ok(Some(lo));
    }
    let mut newest = lo;
    while hi - lo > 20 {
        let mid = lo + (hi - lo) / 2;
        let (evs, _) = read_batch(client, mid, 1).await?;
        match evs.iter().map(|e| e.timestamp).filter(|&t| t >= mid).max() {
            Some(t) => {
                lo = mid;
                newest = newest.max(t);
            }
            None => hi = mid,
        }
    }
    Ok(Some(newest))
}

/// Read everything from `cursor` (up to a few batches), emit the relevant events,
/// and return the next cursor.
async fn tail_once(client: &OuraClient<BleTransport>, clock: &mut Clock, mut cursor: u32) -> Result<u32> {
    for _ in 0..8 {
        let (evs, complete) = read_batch(client, cursor, 255).await?;
        if evs.is_empty() {
            break;
        }
        // Anchor the clock first so the whole batch maps with the freshest beacon.
        for e in evs.iter().filter(|e| e.name == "rtc_beacon") {
            let unix = e.decoded.as_ref().and_then(|d| d.get("unix_time")).and_then(|v| v.as_f64());
            if let Some(unix) = unix.filter(|&u| u > 1.6e9) {
                if clock.anchor.map_or(true, |(ts, _)| e.timestamp >= ts) || !clock.exact {
                    clock.anchor = Some((e.timestamp, unix));
                    clock.exact = true;
                }
                emit(json!({ "type": "clock", "ts": e.timestamp, "unix": unix }));
            }
        }
        for e in &evs {
            if !FORWARD.contains(&e.name) {
                continue;
            }
            let Some(decoded) = &e.decoded else { continue };
            emit(json!({ "type": "history", "name": e.name, "ts": e.timestamp, "unix": clock.unix(e.timestamp), "decoded": decoded }));
        }
        let max = evs.iter().map(|e| e.timestamp).max().unwrap_or(cursor);
        if max < cursor {
            break;
        }
        cursor = max + 1;
        if !complete || evs.len() < 200 {
            break;
        }
    }
    Ok(cursor)
}

/// Device info, battery polling and the history tail. Never returns; errors are
/// logged and retried so the accelerometer stream is never taken down by them.
async fn health_loop(client: &OuraClient<BleTransport>) {
    let mut clock = Clock { anchor: None, exact: false };
    let mut cursor: Option<u32> = None;
    let mut next_battery = Instant::now();
    loop {
        if Instant::now() >= next_battery {
            next_battery = Instant::now() + BATTERY_EVERY;
            match timed(client.battery()).await {
                Some(b) => emit(json!({ "type": "battery", "percent": b.percent })),
                None => eprintln!("ring-stream: battery read failed"),
            }
        }
        if cursor.is_none() {
            match find_newest(client).await {
                Ok(Some(newest)) => {
                    clock.anchor = Some((newest, now_s() - ASSUMED_LAG_S));
                    cursor = Some(newest.saturating_sub(BACKFILL_DS));
                    eprintln!("ring-stream: newest history event at ring ts {newest}");
                }
                Ok(None) => eprintln!("ring-stream: history buffer is empty"),
                Err(e) => eprintln!("ring-stream: finding newest history failed: {e}"),
            }
        }
        if let Some(c) = cursor {
            match tail_once(client, &mut clock, c).await {
                Ok(next) => cursor = Some(next),
                Err(e) => eprintln!("ring-stream: history read failed: {e}"),
            }
        }
        tokio::time::sleep(TAIL_EVERY).await;
    }
}

async fn device_info(client: &OuraClient<BleTransport>) {
    let Some(info) = timed(client.firmware()).await else {
        eprintln!("ring-stream: firmware read failed");
        return;
    };
    let serial = timed(client.serial()).await.unwrap_or_default();
    let hardware = timed(client.hardware_id()).await.unwrap_or_default();
    emit(json!({
        "type": "device",
        "model": model_for(&hardware),
        "firmware": info.firmware_version,
        "serial": serial,
        "hardware": hardware,
    }));
}

#[tokio::main]
async fn main() -> Result<()> {
    let mut args = std::env::args().skip(1);
    let key_path = args.next().ok_or_else(|| anyhow!("usage: ring-stream <key-file> [name-filter]"))?;
    let name = args.next().unwrap_or_else(|| "Oura".into());
    let key = load_key(&key_path)?;

    status("connecting");
    let transport = BleTransport::connect(&name, None, Duration::from_secs(25))
        .await
        .context("connecting to ring")?;
    let client = OuraClient::new(transport);
    client.authenticate(&key).await.context("authenticating")?;
    status("connected");

    let mut sigint = signal(SignalKind::interrupt())?;
    let mut sigterm = signal(SignalKind::terminate())?;

    let work = async {
        device_info(&client).await;
        status("streaming");
        let stream = async {
            loop {
                client
                    .stream_accelerometer(CHUNK, |s| {
                        println!(r#"{{"type":"sample","t":{},"x":{},"y":{},"z":{}}}"#, now_ms(), s.x, s.y, s.z);
                    })
                    .await?;
            }
            #[allow(unreachable_code)]
            Ok::<(), anyhow::Error>(())
        };
        // health_loop never finishes; the stream decides when we are done.
        tokio::select! {
            r = stream => r,
            _ = health_loop(&client) => Ok(()),
        }
    };

    let result = tokio::select! {
        r = work => r,
        _ = sigint.recv() => Ok(()),
        _ = sigterm.recv() => Ok(()),
    };

    // Dropping the stream future skips its own teardown, so always send OFF here.
    let _ = client.transport().write(&oura_protocol::protocol::req_realtime_off()).await;
    let _ = client.transport().disconnect().await;
    eprintln!("ring-stream: stopped");
    result
}
