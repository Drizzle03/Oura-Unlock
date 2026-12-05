//! ring-tail <key-file> [log-file]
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
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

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
    let key = load_key(&args.next().ok_or_else(|| anyhow!("usage: ring-tail <key-file> [log]"))?)?;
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
                if n.value.first() != Some(&0x33) {
                    log.line(&format!("notify {src} {}", hex::encode(&n.value[..n.value.len().min(48)])));
                }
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
    println!("CONNECTED - tail");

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

    // Map ring time (deciseconds since boot) to wall clock with the rtc_beacon seen on
    // the last peek (ring 104692539 ds = unix 1796067753 s), then tail the newest
    // history while the accelerometer stream runs, measuring how stale each event is.
    let now_unix = || SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs_f64();
    const BEACON_RING: f64 = 104_692_539.0;
    const BEACON_UNIX: f64 = 1_796_067_753.0;
    let ring_now = |u: f64| (BEACON_RING + (u - BEACON_UNIX) * 10.0) as u32;
    let to_unix = |ts: u32| BEACON_UNIX + (ts as f64 - BEACON_RING) / 10.0;

    let acm = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    {
        let mut rx = client.transport().subscribe();
        let acm = acm.clone();
        tokio::spawn(async move {
            while let Ok(f) = rx.recv().await { if f.first() == Some(&0x33) { acm.fetch_add(1, std::sync::atomic::Ordering::Relaxed); } }
        });
    }
    log.set_phase("tail");
    client.transport().write(&protocol::req_set_realtime(protocol::realtime::ACM, 2, 0)).await?;
    let mut cursor = ring_now(now_unix()) - 6000; // last 10 minutes
    log.line(&format!("start cursor {cursor} (≈ now - 10 min)"));
    let mut last_acm = 0usize;
    for round in 0..10 {
        let t0 = now_unix();
        let evs = read_range(&client, &log, cursor, 6).await;
        let mut kinds: std::collections::BTreeMap<&str, (usize, f64)> = std::collections::BTreeMap::new();
        for e in &evs {
            let lag = t0 - to_unix(e.timestamp);
            let k = kinds.entry(e.name).or_insert((0, f64::MAX));
            k.0 += 1; if lag < k.1 { k.1 = lag; }
        }
        let acm_now = acm.load(std::sync::atomic::Ordering::Relaxed);
        log.line(&format!("round {round}: {} new events, accel frames since last round {}", evs.len(), acm_now - last_acm));
        last_acm = acm_now;
        for (n, (c, lag)) in &kinds { log.line(&format!("  {n:<26} x{c:<4} freshest {lag:.0}s ago")); }
        for e in evs.iter().rev().take(40) {
            if let Some(d) = &e.decoded {
                if matches!(e.name, "ibi_and_amplitude_event" | "hrv_event" | "temp_event" | "state_change" | "motion_event") {
                    let s = serde_json::to_string(d).unwrap_or_default();
                    log.line(&format!("    {} {:.0}s ago {}", e.name, t0 - to_unix(e.timestamp), &s[..s.len().min(140)]));
                    break;
                }
            }
        }
        if let Some(max) = evs.iter().map(|e| e.timestamp).max() { cursor = max + 1; }
        if round == 4 { let _ = client.transport().write(&protocol::req_set_realtime(protocol::realtime::ACM, 2, 0)).await; }
        tokio::time::sleep(Duration::from_secs(30)).await;
    }
    let _ = client.transport().write(&protocol::req_realtime_off()).await;
    tokio::time::sleep(Duration::from_millis(500)).await;

    log.set_phase("summary");
    for ((phase, src, tag), n) in log.counts.lock().unwrap().iter() {
        log.line(&format!("{phase:<22} {src:<10} tag {tag}  x{n}"));
    }
    let _ = ring.disconnect().await;
    Ok(())
}
