//! ring-peek <key-file> [log-file]
//!
//! Explores what the ring sends beyond the accelerometer stream: advertising
//! (ring + charging case), every GATT characteristic, notifications tagged by
//! characteristic, RSSI over time, and the on-demand real-time measurement.
//! It only reads, authenticates and starts time-boxed real-time streams (always
//! switched off again); it never changes settings or the auth key.

use std::collections::BTreeMap;
use std::fs::File;
use std::io::Write;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::{anyhow, Context, Result};
use btleplug::api::{Central, CharPropFlags, Characteristic, Manager as _, Peripheral as _, ScanFilter, WriteType};
use btleplug::platform::{Manager, Peripheral};
use futures::StreamExt;
use oura_link::transport::Transport;
use oura_link::OuraClient;
use oura_protocol::protocol;
use tokio::sync::broadcast;

struct Log {
    start: Instant,
    file: Mutex<File>,
    phase: Mutex<String>,
    /// (phase, characteristic, first byte) -> count
    counts: Mutex<BTreeMap<(String, String, String), usize>>,
}

impl Log {
    fn line(&self, s: &str) {
        let l = format!("{:7.2}s [{}] {}", self.start.elapsed().as_secs_f64(), self.phase.lock().unwrap(), s);
        println!("{l}");
        let _ = writeln!(self.file.lock().unwrap(), "{l}");
    }
    fn set_phase(&self, p: &str) {
        *self.phase.lock().unwrap() = p.to_string();
        self.line("=== phase start ===");
    }
}

fn short(u: &uuid::Uuid) -> String {
    let s = u.to_string();
    if s.ends_with("-a541-11e4-b6a0-0002a5d5c51b") { format!("oura:{}", &s[4..8]) } else { s[..8].to_string() }
}

struct ProbeTransport {
    peripheral: Peripheral,
    write_char: Characteristic,
    tx: broadcast::Sender<Vec<u8>>,
}

#[async_trait::async_trait]
impl Transport for ProbeTransport {
    async fn write(&self, data: &[u8]) -> oura_link::Result<()> {
        self.peripheral.write(&self.write_char, data, WriteType::WithResponse).await?;
        Ok(())
    }
    fn subscribe(&self) -> broadcast::Receiver<Vec<u8>> {
        self.tx.subscribe()
    }
}

fn load_key(path: &str) -> Result<[u8; 16]> {
    let text = std::fs::read_to_string(path).with_context(|| format!("reading {path}"))?;
    hex::decode(text.trim())?.try_into().map_err(|_| anyhow!("key must be 16 bytes"))
}

#[tokio::main]
async fn main() -> Result<()> {
    let mut args = std::env::args().skip(1);
    let key = load_key(&args.next().ok_or_else(|| anyhow!("usage: ring-peek <key-file> [log]"))?)?;
    let log_path = args.next().unwrap_or_else(|| "ring-probe.log".into());
    let log = Arc::new(Log {
        start: Instant::now(),
        file: Mutex::new(File::create(&log_path)?),
        phase: Mutex::new("scan".into()),
        counts: Mutex::new(BTreeMap::new()),
    });

    let adapter = Manager::new().await?.adapters().await?.into_iter().next().ok_or_else(|| anyhow!("no adapter"))?;

    // 1. Advertising: ring and charging case, with RSSI over ~8 s.
    log.set_phase("scan");
    adapter.start_scan(ScanFilter::default()).await?;
    println!("SCANNING");
    let mut ring: Option<Peripheral> = None;
    for _ in 0..16 {
        tokio::time::sleep(Duration::from_millis(500)).await;
        for p in adapter.peripherals().await? {
            let Some(pr) = p.properties().await? else { continue };
            let name = pr.local_name.clone().unwrap_or_default();
            let is_oura = pr.services.contains(&protocol::OURA_SERVICE) || name.to_lowercase().contains("oura");
            if !is_oura { continue; }
            let mfg: Vec<String> = pr.manufacturer_data.iter().map(|(k, v)| format!("{k:04x}:{}", hex::encode(v))).collect();
            let svc: Vec<String> = pr.services.iter().map(short).collect();
            log.line(&format!("adv name={name:?} rssi={:?} tx={:?} svc={svc:?} mfg={mfg:?}", pr.rssi, pr.tx_power_level));
            if pr.services.contains(&protocol::OURA_SERVICE) && ring.is_none() {
                ring = Some(p.clone());
            }
        }
    }
    let _ = adapter.stop_scan().await;
    let ring = ring.ok_or_else(|| anyhow!("ring not found"))?;

    // 2. GATT surface.
    log.set_phase("gatt");
    tokio::time::timeout(Duration::from_secs(30), async {
        if !ring.is_connected().await? { ring.connect().await?; }
        ring.discover_services().await
    }).await.map_err(|_| anyhow!("connect timeout"))??;
    for s in ring.services() {
        log.line(&format!("service {} ({})", s.uuid, short(&s.uuid)));
        for c in &s.characteristics {
            log.line(&format!("  char {} props={:?}", short(&c.uuid), c.properties));
        }
    }
    let chars: Vec<Characteristic> = ring.characteristics().into_iter().collect();
    for c in &chars {
        if c.properties.contains(CharPropFlags::READ) {
            match tokio::time::timeout(Duration::from_secs(3), ring.read(c)).await {
                Ok(Ok(v)) => log.line(&format!("read {} = {} ({} bytes)", short(&c.uuid), hex::encode(&v), v.len())),
                Ok(Err(e)) => log.line(&format!("read {} failed: {e}", short(&c.uuid))),
                Err(_) => log.line(&format!("read {} timed out", short(&c.uuid))),
            }
        }
    }

    // 3. Subscribe to every notify/indicate characteristic; log each frame with its source.
    let (tx, _) = broadcast::channel(512);
    {
        let mut stream = ring.notifications().await?;
        let tx = tx.clone();
        let log = log.clone();
        tokio::spawn(async move {
            while let Some(n) = stream.next().await {
                let src = short(&n.uuid);
                let tag = n.value.first().map(|b| format!("{b:02x}")).unwrap_or_default();
                let phase = log.phase.lock().unwrap().clone();
                *log.counts.lock().unwrap().entry((phase, src.clone(), tag)).or_default() += 1;
                // The accelerometer would flood the log; keep the first bytes of everything else.
                log.line(&format!("notify {src} {}", hex::encode(&n.value[..n.value.len().min(48)])));
                let _ = tx.send(n.value);
            }
        });
    }
    for c in &chars {
        if c.properties.intersects(CharPropFlags::NOTIFY | CharPropFlags::INDICATE) {
            match ring.subscribe(c).await {
                Ok(()) => log.line(&format!("subscribed {}", short(&c.uuid))),
                Err(e) => log.line(&format!("subscribe {} failed: {e}", short(&c.uuid))),
            }
        }
    }
    let write_char = chars.iter().find(|c| c.uuid == protocol::OURA_WRITE).cloned().ok_or_else(|| anyhow!("no write char"))?;

    // RSSI sampler (connected RSSI; CoreBluetooth may only refresh it occasionally).
    {
        let ring = ring.clone();
        let log = log.clone();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(1)).await;
                if let Ok(Some(p)) = ring.properties().await { log.line(&format!("rssi {:?}", p.rssi)); }
            }
        });
    }

    let client = OuraClient::new(ProbeTransport { peripheral: ring.clone(), write_char, tx });
    log.set_phase("auth");
    client.authenticate(&key).await.context("authenticating")?;
    log.line("authenticated");
    println!("CONNECTED - peek");

    // Read buffered history WITHOUT acknowledging it: plain GetEvent from a cursor,
    // never the max_events=0 "ack" form and no data flush. Then read the same range
    // again to prove the events are still on the ring for the official app.
    use oura_protocol::events::RingEvent;
    use oura_protocol::protocol::Packet;
    async fn read_range(client: &OuraClient<ProbeTransport>, log: &Log, from: u32, max_batches: usize) -> Vec<RingEvent> {
        let mut rx = client.transport().subscribe();
        let mut start = from;
        let mut all = Vec::new();
        for b in 0..max_batches {
            while rx.try_recv().is_ok() {}
            if client.transport().write(&protocol::req_get_event(start, 255, -1)).await.is_err() { break; }
            let mut packets: Vec<Packet> = Vec::new();
            let mut done = false;
            let deadline = Instant::now() + Duration::from_secs(8);
            while Instant::now() < deadline && !done {
                match tokio::time::timeout(Duration::from_millis(1500), rx.recv()).await {
                    Ok(Ok(frame)) => {
                        for p in Packet::parse_many(&frame) {
                            if p.tag == 0x11 { done = true; }
                            packets.push(p);
                        }
                    }
                    _ => break,
                }
            }
            let evs: Vec<RingEvent> = packets.iter().filter(|p| p.tag >= protocol::HISTORY_EVENT_PREFIX).map(RingEvent::from_packet).collect();
            let summary = packets.iter().find(|p| p.tag == 0x11).map(|p| hex::encode(&p.payload)).unwrap_or_default();
            log.line(&format!("batch {b} from {start}: {} events, summary {summary}", evs.len()));
            if evs.is_empty() { break; }
            let last = evs.iter().map(|e| e.timestamp).max().unwrap_or(start);
            all.extend(evs);
            if last < start { break; }
            start = last + 1;
            if !done { break; }
        }
        all
    }

    log.set_phase("peek 1");
    let first = read_range(&client, &log, 0, 12).await;
    let mut counts = std::collections::BTreeMap::new();
    for e in &first { *counts.entry(e.name).or_insert(0usize) += 1; }
    log.line(&format!("peek 1: {} events, range {:?}..{:?}", first.len(), first.iter().map(|e| e.timestamp).min(), first.iter().map(|e| e.timestamp).max()));
    for (n, c) in &counts { log.line(&format!("  {n:<28} x{c}")); }
    // Latest decoded sample of each kind, for the report.
    let mut latest: std::collections::BTreeMap<&str, &RingEvent> = std::collections::BTreeMap::new();
    for e in &first { if e.decoded.is_some() { latest.insert(e.name, e); } }
    for (n, e) in &latest {
        let d = serde_json::to_string(e.decoded.as_ref().unwrap()).unwrap_or_default();
        log.line(&format!("  latest {n} @{}: {}", e.timestamp, &d[..d.len().min(220)]));
    }

    log.set_phase("peek 2");
    let second = read_range(&client, &log, 0, 12).await;
    let same = first.len() == second.len() && first.iter().zip(&second).all(|(a, b)| a.timestamp == b.timestamp && a.tag == b.tag);
    log.line(&format!("peek 2: {} events — identical to peek 1: {same}", second.len()));

    log.set_phase("summary");
    for ((phase, src, tag), n) in log.counts.lock().unwrap().iter() {
        log.line(&format!("{phase:<22} {src:<10} tag {tag}  x{n}"));
    }
    let _ = ring.disconnect().await;
    Ok(())
}
