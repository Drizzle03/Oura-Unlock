//! Bridge-facing ring reader. Stdout is one JSON object per line:
//!   {"type":"status","state":"connecting"|"connected"|"streaming"}
//!   {"type":"sample","t":<ms since epoch>,"x":..,"y":..,"z":..}
//! Diagnostics go to stderr. On SIGINT/SIGTERM the real-time stream is turned
//! off before exiting, since it drains the ring battery otherwise.

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use anyhow::{anyhow, Context, Result};
use oura_link::{ble::BleTransport, transport::Transport, OuraClient};
use tokio::signal::unix::{signal, SignalKind};

/// Length of one real-time session; the ring auto-stops after the requested
/// minutes, so we re-arm in chunks for as long as the process runs.
const CHUNK: Duration = Duration::from_secs(10 * 60);

fn now_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis()
}

fn status(state: &str) {
    println!(r#"{{"type":"status","state":"{state}"}}"#);
}

fn load_key(path: &str) -> Result<[u8; 16]> {
    let text = std::fs::read_to_string(path).with_context(|| format!("reading key file {path}"))?;
    let bytes = hex::decode(text.trim()).context("key file is not valid hex")?;
    bytes.try_into().map_err(|_| anyhow!("auth key must be exactly 16 bytes"))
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

    status("streaming");
    let stream = async {
        loop {
            client
                .stream_accelerometer(CHUNK, |s| {
                    println!(
                        r#"{{"type":"sample","t":{},"x":{},"y":{},"z":{}}}"#,
                        now_ms(),
                        s.x,
                        s.y,
                        s.z
                    );
                })
                .await?;
        }
        #[allow(unreachable_code)]
        Ok::<(), anyhow::Error>(())
    };

    let result = tokio::select! {
        r = stream => r,
        _ = sigint.recv() => Ok(()),
        _ = sigterm.recv() => Ok(()),
    };

    // Dropping the stream future skips its own teardown, so always send OFF here.
    let _ = client.transport().write(&oura_protocol::protocol::req_realtime_off()).await;
    let _ = client.transport().disconnect().await;
    eprintln!("ring-stream: stopped");
    result
}
