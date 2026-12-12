use std::net::TcpListener;
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

use reqwest::Client;
use serde::Deserialize;
use serde_json::{Value, json};
use tauri::AppHandle;
use tauri_plugin_shell::ShellExt;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tokio::process::Child as TokioChild;
use tracing::{debug, info, warn};
use uuid::Uuid;

use crate::settings::normalize_download_connections;

use super::routing::{compute_eta_seconds, compute_progress_percent};
use super::types::{DownloadConnectionInfo, DownloadEngine, DownloadItem, DownloadStatus};

/// High-speed multi-segment defaults tuned for Gigabit fiber + NVMe/NTFS stability.
pub const ARIA2_MIN_SPLIT_SIZE: &str = "4M";
pub const ARIA2_DISK_CACHE: &str = "64M";
pub const CHUNK_MAP_BUCKETS: usize = 32;

/// Fallback browser User-Agent for manual URLs so CDNs don't block `aria2/x.y.z`.
/// Overridden per-download whenever Chrome Extension supplies the live browser UA.
pub const DEFAULT_BROWSER_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/// Sidecar binary name resolved next to the app executable (`tauri-build` strips `binaries/`).
pub const ARIA2_SIDECAR_NAME: &str = "aria2c";

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

enum ManagedProcess {
    Sidecar(CommandChild),
    System(Box<TokioChild>),
}

pub struct Aria2Client {
    http: Client,
    rpc_url: String,
    secret_token: String,
    process: Mutex<Option<ManagedProcess>>,
}

#[derive(Debug, Deserialize)]
struct JsonRpcResponse<T> {
    result: Option<T>,
    error: Option<JsonRpcError>,
}

#[derive(Debug, Deserialize)]
struct JsonRpcError {
    code: i64,
    message: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Aria2StatusRecord {
    pub gid: String,
    pub status: String,
    #[serde(default)]
    pub total_length: String,
    #[serde(default)]
    pub completed_length: String,
    #[serde(default)]
    pub download_speed: String,
    #[serde(default)]
    pub connections: String,
    #[serde(default)]
    pub num_pieces: String,
    #[serde(default)]
    pub piece_length: String,
    #[serde(default)]
    pub bitfield: Option<String>,
    #[serde(default)]
    pub verified_length: Option<String>,
    #[serde(default)]
    pub verify_integrity_pending: Option<String>,
    #[serde(default)]
    pub dir: String,
    #[serde(default)]
    pub error_message: Option<String>,
    #[serde(default)]
    pub files: Vec<Aria2FileRecord>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Aria2FileServersRecord {
    #[serde(default)]
    servers: Vec<Aria2ServerEntry>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Aria2ServerEntry {
    #[serde(default)]
    uri: String,
    #[serde(default)]
    current_uri: String,
    #[serde(default)]
    download_speed: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Aria2FileRecord {
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub uris: Vec<Aria2UriRecord>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Aria2UriRecord {
    #[serde(default)]
    pub uri: String,
}

fn find_free_loopback_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|err| format!("failed to allocate local RPC port: {err}"))?;
    let port = listener
        .local_addr()
        .map_err(|err| format!("failed to inspect local RPC port: {err}"))?
        .port();
    Ok(port)
}

pub fn build_aria2_args(
    port: u16,
    secret: &str,
    download_dir: &Path,
    max_connections: u32,
) -> Vec<String> {
    let conn = normalize_download_connections(max_connections).to_string();
    vec![
        "--enable-rpc=true".to_string(),
        "--rpc-listen-all=false".to_string(),
        format!("--rpc-listen-port={port}"),
        format!("--rpc-secret={secret}"),
        // Force IPv4 so aria2c on Windows never stalls or fails with WSAENETUNREACH (10051)
        // when dual-stack CDNs (Cloudflare, Meta, Google, etc.) publish AAAA records on
        // IPv4-only routers or VPN/WARP interfaces without an IPv6 default route.
        "--disable-ipv6=true".to_string(),
        "--max-tries=5".to_string(),
        "--retry-wait=2".to_string(),
        "--connect-timeout=15".to_string(),
        "--timeout=30".to_string(),
        format!("--user-agent={DEFAULT_BROWSER_USER_AGENT}"),
        "-x".to_string(),
        conn.clone(),
        "-s".to_string(),
        conn,
        "-k".to_string(),
        ARIA2_MIN_SPLIT_SIZE.to_string(),
        format!("--disk-cache={ARIA2_DISK_CACHE}"),
        "--file-allocation=none".to_string(),
        "--continue=true".to_string(),
        "--max-concurrent-downloads=5".to_string(),
        "--auto-file-renaming=true".to_string(),
        "--allow-overwrite=false".to_string(),
        "--quiet=true".to_string(),
        format!("--dir={}", download_dir.display()),
    ]
}

impl Aria2Client {
    pub fn new(download_dir: &Path, max_connections: u32) -> Result<(Self, Vec<String>), String> {
        let port = find_free_loopback_port()?;
        let secret_token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        let args = build_aria2_args(port, &secret_token, download_dir, max_connections);
        let http = Client::builder()
            .timeout(Duration::from_secs(8))
            .pool_max_idle_per_host(2)
            .build()
            .map_err(|err| format!("failed to build aria2 RPC HTTP client: {err}"))?;

        let client = Self {
            http,
            rpc_url: format!("http://127.0.0.1:{port}/jsonrpc"),
            secret_token,
            process: Mutex::new(None),
        };
        Ok((client, args))
    }

    /// Spawns `aria2c` via Tauri v2 sidecar (`externalBin`), falling back to host `aria2c`
    /// on Linux development setups when sidecar placeholders are used.
    pub async fn start(&self, app: &AppHandle, args: &[String]) -> Result<(), String> {
        // Attempt 1: Tauri v2 bundled sidecar (placed next to the main executable as `aria2c[.exe]`).
        // `set_process_group(true)` binds the child to a Windows Job Object (`KILL_ON_JOB_CLOSE`)
        // so the OS terminates `aria2c.exe` automatically if Kestrel exits or updates abruptly.
        match app.shell().sidecar(ARIA2_SIDECAR_NAME) {
            Ok(cmd) => match cmd.args(args).set_process_group(true).spawn() {
                Ok((mut rx, child)) => {
                    if let Ok(mut guard) = self.process.lock() {
                        *guard = Some(ManagedProcess::Sidecar(child));
                    }
                    tauri::async_runtime::spawn(async move {
                        while let Some(event) = rx.recv().await {
                            if let CommandEvent::Stderr(line) = event {
                                let text = String::from_utf8_lossy(&line);
                                debug!(stderr = %text.trim(), "aria2c sidecar stderr");
                            }
                        }
                    });

                    if self.wait_until_ready().await.is_ok() {
                        info!(rpc_url = %self.rpc_url, "aria2c sidecar RPC daemon ready");
                        return Ok(());
                    }
                    self.kill_process();
                    debug!("aria2c sidecar did not become ready; checking system aria2c fallback");
                }
                Err(err) => {
                    debug!(error = %err, "failed to spawn aria2c sidecar");
                }
            },
            Err(err) => {
                debug!(error = %err, "aria2c sidecar unavailable");
            }
        }

        // Attempt 2: System `aria2c` on PATH (helpful on Linux dev before `make sidecars-fetch`).
        // Always set `CREATE_NO_WINDOW` on Windows so a fallback launch never flashes a console.
        let mut fallback_cmd = tokio::process::Command::new("aria2c");
        #[cfg(target_os = "windows")]
        fallback_cmd.creation_flags(CREATE_NO_WINDOW);
        let child = fallback_cmd
            .args(args)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|err| {
                format!(
                    "aria2c engine unavailable (install aria2 or run `make sidecars-fetch`): {err}"
                )
            })?;

        if let Ok(mut guard) = self.process.lock() {
            *guard = Some(ManagedProcess::System(Box::new(child)));
        }

        self.wait_until_ready().await?;
        info!(rpc_url = %self.rpc_url, "system aria2c RPC daemon ready");
        Ok(())
    }

    async fn wait_until_ready(&self) -> Result<(), String> {
        for _ in 0..20 {
            if self.get_version().await.is_ok() {
                return Ok(());
            }
            tokio::time::sleep(Duration::from_millis(120)).await;
        }
        Err("aria2c RPC daemon did not respond within startup timeout".to_string())
    }

    async fn call_raw<T: for<'de> Deserialize<'de>>(
        &self,
        method: &str,
        params: Vec<Value>,
    ) -> Result<T, String> {
        let payload = json!({
            "jsonrpc": "2.0",
            "id": Uuid::new_v4().to_string(),
            "method": method,
            "params": params,
        });

        let response = self
            .http
            .post(&self.rpc_url)
            .json(&payload)
            .send()
            .await
            .map_err(|err| format!("aria2 RPC request failed ({method}): {err}"))?;

        let parsed: JsonRpcResponse<T> = response
            .json()
            .await
            .map_err(|err| format!("invalid aria2 RPC JSON response ({method}): {err}"))?;

        if let Some(err) = parsed.error {
            return Err(format!("aria2 RPC error {}: {}", err.code, err.message));
        }
        parsed
            .result
            .ok_or_else(|| format!("aria2 RPC returned empty result for {method}"))
    }

    async fn call<T: for<'de> Deserialize<'de>>(
        &self,
        method: &str,
        extra_params: Vec<Value>,
    ) -> Result<T, String> {
        let mut params = Vec::with_capacity(extra_params.len() + 1);
        params.push(Value::String(format!("token:{}", self.secret_token)));
        params.extend(extra_params);
        self.call_raw(method, params).await
    }

    pub async fn get_version(&self) -> Result<Value, String> {
        self.call("aria2.getVersion", Vec::new()).await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn add_uri(
        &self,
        url: &str,
        save_dir: &Path,
        filename: Option<&str>,
        user_agent: Option<&str>,
        referer: Option<&str>,
        headers: &[String],
        max_connections: u32,
        resume_existing: bool,
    ) -> Result<String, String> {
        let conn = normalize_download_connections(max_connections).to_string();
        let mut options = serde_json::Map::new();
        options.insert(
            "dir".to_string(),
            Value::String(save_dir.display().to_string()),
        );
        options.insert("split".to_string(), Value::String(conn.clone()));
        options.insert("max-connection-per-server".to_string(), Value::String(conn));
        options.insert(
            "min-split-size".to_string(),
            Value::String(ARIA2_MIN_SPLIT_SIZE.to_string()),
        );
        options.insert("continue".to_string(), Value::String("true".to_string()));
        if resume_existing {
            // Preserve the existing partial file + `.aria2` control map on disk and continue
            // downloading remaining bytes from the freshly supplied URL.
            options.insert(
                "auto-file-renaming".to_string(),
                Value::String("false".to_string()),
            );
            options.insert(
                "allow-overwrite".to_string(),
                Value::String("false".to_string()),
            );
        }
        if let Some(out) = filename {
            options.insert("out".to_string(), Value::String(out.to_string()));
        }
        if let Some(ua) = user_agent.map(str::trim).filter(|v| !v.is_empty()) {
            options.insert("user-agent".to_string(), Value::String(ua.to_string()));
        }
        if let Some(ref_val) = referer.map(str::trim).filter(|v| !v.is_empty()) {
            options.insert("referer".to_string(), Value::String(ref_val.to_string()));
        }
        if !headers.is_empty() {
            options.insert(
                "header".to_string(),
                Value::Array(headers.iter().cloned().map(Value::String).collect()),
            );
        }

        self.call("aria2.addUri", vec![json!([url]), Value::Object(options)])
            .await
    }

    pub async fn set_max_connections(&self, max_connections: u32) -> Result<(), String> {
        let conn = normalize_download_connections(max_connections).to_string();
        let mut options = serde_json::Map::new();
        options.insert("split".to_string(), Value::String(conn.clone()));
        options.insert("max-connection-per-server".to_string(), Value::String(conn));
        options.insert(
            "min-split-size".to_string(),
            Value::String(ARIA2_MIN_SPLIT_SIZE.to_string()),
        );
        let _: String = self
            .call("aria2.changeGlobalOption", vec![Value::Object(options)])
            .await?;
        Ok(())
    }

    /// Fetches active, waiting, and stopped records atomically in a single `system.multicall`
    /// RPC request (1 HTTP roundtrip instead of 3, avoiding both RPC contention and mid-transition
    /// gaps where a transfer disappears between separate `tellActive`/`tellStopped` calls).
    pub async fn list_all(&self) -> Result<Vec<Aria2StatusRecord>, String> {
        let keys = json!([
            "gid",
            "status",
            "totalLength",
            "completedLength",
            "downloadSpeed",
            "connections",
            "numPieces",
            "pieceLength",
            "bitfield",
            "verifiedLength",
            "verifyIntegrityPending",
            "dir",
            "errorMessage",
            "files"
        ]);
        let token = Value::String(format!("token:{}", self.secret_token));
        let batch = json!([
            {
                "methodName": "aria2.tellActive",
                "params": [token.clone(), keys.clone()]
            },
            {
                "methodName": "aria2.tellWaiting",
                "params": [token.clone(), 0, 100, keys.clone()]
            },
            {
                "methodName": "aria2.tellStopped",
                "params": [token, 0, 100, keys.clone()]
            }
        ]);

        if let Ok(results) = self
            .call_raw::<Vec<Value>>("system.multicall", vec![batch])
            .await
            && let Ok(parsed) = parse_multicall_status_records(&results)
        {
            return Ok(parsed);
        }

        // Fallback to individual calls if a custom aria2 build rejects `system.multicall`.
        let token = Value::String(format!("token:{}", self.secret_token));
        let batch = json!([
            {
                "methodName": "aria2.tellActive",
                "params": [token.clone(), keys.clone()]
            },
            {
                "methodName": "aria2.tellWaiting",
                "params": [token.clone(), 0, 100, keys.clone()]
            },
            {
                "methodName": "aria2.tellStopped",
                "params": [token, 0, 100, keys.clone()]
            }
        ]);

        if let Ok(results) = self
            .call_raw::<Vec<Value>>("system.multicall", vec![batch])
            .await
            && let Ok(parsed) = parse_multicall_status_records(&results)
        {
            return Ok(parsed);
        }

        // Fallback to individual calls if a custom aria2 build rejects `system.multicall`.
        let active: Vec<Aria2StatusRecord> =
            self.call("aria2.tellActive", vec![keys.clone()]).await?;
        let waiting: Vec<Aria2StatusRecord> = self
            .call(
                "aria2.tellWaiting",
                vec![json!(0), json!(100), keys.clone()],
            )
            .await?;
        let stopped: Vec<Aria2StatusRecord> = self
            .call("aria2.tellStopped", vec![json!(0), json!(100), keys])
            .await?;

        let mut all = Vec::with_capacity(active.len() + waiting.len() + stopped.len());
        all.extend(active);
        all.extend(waiting);
        all.extend(stopped);
        Ok(all)
    }

    pub async fn get_servers(&self, gid: &str) -> Result<Vec<DownloadConnectionInfo>, String> {
        let records: Vec<Aria2FileServersRecord> = self
            .call("aria2.getServers", vec![Value::String(gid.to_string())])
            .await?;
        Ok(flatten_aria2_servers(&records))
    }

    pub async fn pause(&self, gid: &str) -> Result<String, String> {
        self.call("aria2.forcePause", vec![Value::String(gid.to_string())])
            .await
    }

    pub async fn unpause(&self, gid: &str) -> Result<String, String> {
        self.call("aria2.unpause", vec![Value::String(gid.to_string())])
            .await
    }

    pub async fn force_remove(&self, gid: &str) -> Result<String, String> {
        self.call("aria2.forceRemove", vec![Value::String(gid.to_string())])
            .await
    }

    pub async fn remove_download_result(&self, gid: &str) -> Result<String, String> {
        self.call(
            "aria2.removeDownloadResult",
            vec![Value::String(gid.to_string())],
        )
        .await
    }

    pub async fn purge_download_result(&self) -> Result<String, String> {
        self.call("aria2.purgeDownloadResult", Vec::new()).await
    }

    pub fn kill_process(&self) {
        if let Ok(mut guard) = self.process.lock()
            && let Some(proc) = guard.take()
        {
            match proc {
                ManagedProcess::Sidecar(child) => {
                    if let Err(err) = child.kill() {
                        warn!(error = %err, "failed to terminate aria2c sidecar cleanly");
                    }
                }
                ManagedProcess::System(mut child) => {
                    let _ = child.start_kill();
                }
            }
        }
    }
}

impl Drop for Aria2Client {
    fn drop(&mut self) {
        self.kill_process();
    }
}

/// Unwraps aria2's `system.multicall` response `[[active...], [waiting...], [stopped...]]`
/// into a single flat `Vec<Aria2StatusRecord>`. Rejects the batch if any sub-call returned an
/// RPC fault object so the caller never mistakes a partial failure for an empty queue.
pub fn parse_multicall_status_records(results: &[Value]) -> Result<Vec<Aria2StatusRecord>, String> {
    if results.len() != 3 {
        return Err(format!(
            "unexpected system.multicall result length: {}",
            results.len()
        ));
    }
    let mut all = Vec::new();
    for entry in results {
        let Some(wrapper) = entry.as_array() else {
            return Err("aria2 multicall sub-call returned a fault object".to_string());
        };
        let Some(first) = wrapper.first() else {
            return Err("aria2 multicall sub-call returned empty wrapper".to_string());
        };
        let records: Vec<Aria2StatusRecord> = serde_json::from_value(first.clone())
            .map_err(|err| format!("failed to parse aria2 multicall records: {err}"))?;
        all.extend(records);
    }
    Ok(all)
}

fn extract_host_from_uri(uri: &str) -> String {
    let trimmed = uri.trim();
    if let Some((_, rest)) = trimmed.split_once("://") {
        let authority = rest.split('/').next().unwrap_or("");
        let host_port = authority.rsplit('@').next().unwrap_or(authority);
        if !host_port.is_empty() {
            return host_port.to_string();
        }
    }
    "mirror".to_string()
}

fn flatten_aria2_servers(records: &[Aria2FileServersRecord]) -> Vec<DownloadConnectionInfo> {
    let mut out = Vec::new();
    let mut idx = 1u32;
    for file in records {
        for srv in &file.servers {
            let active_uri = if !srv.current_uri.trim().is_empty() {
                srv.current_uri.trim().to_string()
            } else {
                srv.uri.trim().to_string()
            };
            let speed = srv.download_speed.parse::<u64>().unwrap_or(0);
            let status = if speed > 0 {
                "receiving".to_string()
            } else {
                "connecting".to_string()
            };
            let host = extract_host_from_uri(&active_uri);
            out.push(DownloadConnectionInfo {
                index: idx,
                uri: active_uri,
                host,
                speed_bytes_per_sec: speed,
                status,
            });
            idx = idx.saturating_add(1);
        }
    }
    out
}

/// Decodes aria2's hex `bitfield` (MSB-first per byte) into `(completed_pieces, bucket_percents)`
/// where `bucket_percents` has at most `max_buckets` entries in `0..=100`.
pub fn summarize_bitfield_chunks(
    bitfield_hex: &str,
    num_pieces: u32,
    max_buckets: usize,
) -> (u32, Vec<u8>) {
    let hex = bitfield_hex.trim();
    if hex.is_empty() || max_buckets == 0 {
        return (0, Vec::new());
    }

    let mut piece_bits: Vec<bool> = Vec::with_capacity(hex.len() * 4);
    for ch in hex.bytes() {
        let nibble = match ch {
            b'0'..=b'9' => ch - b'0',
            b'a'..=b'f' => ch - b'a' + 10,
            b'A'..=b'F' => ch - b'A' + 10,
            _ => continue,
        };
        for shift in (0..4).rev() {
            piece_bits.push(((nibble >> shift) & 1) == 1);
        }
    }

    let total_pieces = if num_pieces > 0 {
        (num_pieces as usize).min(piece_bits.len())
    } else {
        piece_bits.len()
    };
    if total_pieces == 0 {
        return (0, Vec::new());
    }
    piece_bits.truncate(total_pieces);

    let completed = piece_bits.iter().filter(|&&done| done).count() as u32;
    let bucket_count = total_pieces.min(max_buckets);
    let mut buckets = Vec::with_capacity(bucket_count);

    for bucket_idx in 0..bucket_count {
        let start = bucket_idx * total_pieces / bucket_count;
        let end = ((bucket_idx + 1) * total_pieces / bucket_count).max(start + 1);
        let slice = &piece_bits[start..end.min(total_pieces)];
        let done_in_bucket = slice.iter().filter(|&&done| done).count();
        let pct = ((done_in_bucket * 100) / slice.len().max(1)).min(100) as u8;
        buckets.push(pct);
    }

    (completed, buckets)
}

/// Converts a raw `aria2` RPC status record into a normalized `DownloadItem`.
pub fn record_to_download_item(
    record: &Aria2StatusRecord,
    fallback_url: &str,
    fallback_filename: &str,
    created_at_ms: u64,
    max_connections: u32,
) -> DownloadItem {
    let total_bytes = record.total_length.parse::<u64>().unwrap_or(0);
    let completed_bytes = record.completed_length.parse::<u64>().unwrap_or(0);
    let speed_bytes_per_sec = record.download_speed.parse::<u64>().unwrap_or(0);
    let connections = record.connections.parse::<u32>().unwrap_or(0);
    let num_pieces = record.num_pieces.parse::<u32>().unwrap_or(0);
    let piece_length = record.piece_length.parse::<u64>().unwrap_or(0);

    let first_file = record.files.first();
    let file_path = first_file
        .map(|file| file.path.clone())
        .filter(|path| !path.is_empty())
        .unwrap_or_else(|| {
            Path::new(&record.dir)
                .join(fallback_filename)
                .display()
                .to_string()
        });

    let filename = Path::new(&file_path)
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| !name.is_empty())
        .unwrap_or(fallback_filename)
        .to_string();

    let url = first_file
        .and_then(|file| file.uris.first())
        .map(|entry| entry.uri.clone())
        .filter(|uri| !uri.is_empty())
        .unwrap_or_else(|| fallback_url.to_string());

    let status = match record.status.as_str() {
        "active" => DownloadStatus::Active,
        "waiting" => DownloadStatus::Queued,
        "paused" => DownloadStatus::Paused,
        "complete" => DownloadStatus::Complete,
        "error" => DownloadStatus::Error,
        "removed" => DownloadStatus::Removed,
        _ => DownloadStatus::Queued,
    };

    let progress = if status == DownloadStatus::Complete {
        100.0
    } else {
        compute_progress_percent(total_bytes, completed_bytes)
    };
    let eta_seconds = if status == DownloadStatus::Active {
        compute_eta_seconds(total_bytes, completed_bytes, speed_bytes_per_sec)
    } else {
        None
    };

    let (completed_pieces, chunk_map) = if status == DownloadStatus::Complete {
        let total = num_pieces.max(1);
        let buckets = (total as usize).clamp(1, CHUNK_MAP_BUCKETS);
        (total, vec![100u8; buckets])
    } else if let Some(bf) = record.bitfield.as_deref() {
        summarize_bitfield_chunks(bf, num_pieces, CHUNK_MAP_BUCKETS)
    } else {
        (0, Vec::new())
    };

    let is_verifying = record
        .verify_integrity_pending
        .as_deref()
        .is_some_and(|v| v.eq_ignore_ascii_case("true"))
        || record
            .verified_length
            .as_deref()
            .and_then(|v| v.parse::<u64>().ok())
            .is_some_and(|v| v > 0 && status == DownloadStatus::Active);

    let (phase, phase_label) = match status {
        DownloadStatus::Complete => (
            "complete".to_string(),
            "Direct-offset assembled · Ready".to_string(),
        ),
        DownloadStatus::Paused => ("paused".to_string(), "Paused".to_string()),
        DownloadStatus::Error => ("error".to_string(), "Transfer failed".to_string()),
        DownloadStatus::Queued => ("queued".to_string(), "Waiting in queue".to_string()),
        DownloadStatus::Removed => ("removed".to_string(), "Cancelled".to_string()),
        DownloadStatus::Active => {
            if is_verifying {
                ("verifying".to_string(), "Verifying integrity".to_string())
            } else if connections == 0 && speed_bytes_per_sec == 0 && completed_bytes == 0 {
                (
                    "connecting".to_string(),
                    "Connecting to server...".to_string(),
                )
            } else {
                let streams = connections.max(1);
                let label = if streams == 1 {
                    "1 stream · Direct-offset write".to_string()
                } else {
                    format!("{streams} parallel streams · Direct-offset write")
                };
                ("downloading".to_string(), label)
            }
        }
    };

    DownloadItem {
        id: record.gid.clone(),
        gid: Some(record.gid.clone()),
        engine: DownloadEngine::Aria2,
        url,
        filename,
        save_dir: record.dir.clone(),
        file_path,
        total_bytes,
        completed_bytes,
        speed_bytes_per_sec,
        progress,
        eta_seconds,
        connections,
        max_connections: normalize_download_connections(max_connections).max(connections),
        status,
        phase: Some(phase),
        phase_label: Some(phase_label),
        num_pieces,
        completed_pieces,
        piece_length,
        chunk_map,
        error_message: record
            .error_message
            .clone()
            .filter(|msg| !msg.trim().is_empty()),
        created_at_ms,
        completed_at_ms: None,
        duration_secs: None,
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::{
        ARIA2_SIDECAR_NAME, Aria2FileRecord, Aria2FileServersRecord, Aria2ServerEntry,
        Aria2StatusRecord, Aria2UriRecord, build_aria2_args, flatten_aria2_servers,
        record_to_download_item, summarize_bitfield_chunks,
    };
    use crate::download::types::DownloadStatus;

    #[test]
    fn sidecar_name_omits_subdirectory_prefix() {
        assert_eq!(ARIA2_SIDECAR_NAME, "aria2c");
        assert!(!ARIA2_SIDECAR_NAME.contains('/'));
        assert!(!ARIA2_SIDECAR_NAME.contains('\\'));
    }

    #[test]
    fn builds_high_speed_aria2_arguments() {
        let args = build_aria2_args(16800, "secret123", Path::new("/tmp/downloads"), 16);
        assert!(args.contains(&"--enable-rpc=true".to_string()));
        assert!(args.contains(&"--rpc-listen-all=false".to_string()));
        assert!(args.contains(&"--rpc-listen-port=16800".to_string()));
        assert!(args.contains(&"--rpc-secret=secret123".to_string()));
        assert!(args.contains(&"-x".to_string()));
        assert!(args.contains(&"16".to_string()));
        assert!(args.contains(&"-s".to_string()));
        assert!(args.contains(&"-k".to_string()));
        assert!(args.contains(&"4M".to_string()));
        assert!(args.contains(&"--disk-cache=64M".to_string()));
        assert!(args.contains(&"--file-allocation=none".to_string()));
        assert!(args.contains(&"--continue=true".to_string()));
        assert!(args.contains(&"--disable-ipv6=true".to_string()));
        assert!(args.contains(&"--max-tries=5".to_string()));
        assert!(args.contains(&"--retry-wait=2".to_string()));
        assert!(args.contains(&"--connect-timeout=15".to_string()));
        assert!(args.contains(&"--timeout=30".to_string()));
        assert!(
            args.iter()
                .any(|arg| arg.starts_with("--user-agent=Mozilla/5.0"))
        );

        let args_8 = build_aria2_args(16800, "secret123", Path::new("/tmp/downloads"), 8);
        assert!(args_8.contains(&"8".to_string()));
        assert!(!args_8.contains(&"16".to_string()));
    }

    #[test]
    fn maps_aria2_status_record_to_download_item() {
        let rec = Aria2StatusRecord {
            gid: "2089b05ecca3d829".to_string(),
            status: "active".to_string(),
            total_length: "1000000".to_string(),
            completed_length: "250000".to_string(),
            download_speed: "125000".to_string(),
            connections: "16".to_string(),
            num_pieces: "8".to_string(),
            piece_length: "131072".to_string(),
            bitfield: Some("a5".to_string()), // 1010_0101 -> 4 completed pieces out of 8
            verified_length: None,
            verify_integrity_pending: None,
            dir: "/downloads".to_string(),
            error_message: None,
            files: vec![Aria2FileRecord {
                path: "/downloads/installer.iso".to_string(),
                uris: vec![Aria2UriRecord {
                    uri: "https://example.com/installer.iso".to_string(),
                }],
            }],
        };

        let item = record_to_download_item(&rec, "https://fallback", "fallback.bin", 42, 16);
        assert_eq!(item.status, DownloadStatus::Active);
        assert_eq!(item.filename, "installer.iso");
        assert_eq!(item.connections, 16);
        assert_eq!(item.max_connections, 16);
        assert_eq!(item.num_pieces, 8);
        assert_eq!(item.completed_pieces, 4);
        assert_eq!(item.chunk_map, vec![100, 0, 100, 0, 0, 100, 0, 100]);
        assert_eq!(item.phase.as_deref(), Some("downloading"));
        assert!((item.progress - 25.0).abs() < f64::EPSILON);
        assert_eq!(item.eta_seconds, Some(6));
    }

    #[test]
    fn summarizes_large_bitfields_and_flattens_aria2_servers() {
        // 64 pieces: first 32 done (`ffffffff`), next 32 empty (`00000000`) -> 32 buckets
        let (done, buckets) = summarize_bitfield_chunks("ffffffff00000000", 64, 32);
        assert_eq!(done, 32);
        assert_eq!(buckets.len(), 32);
        assert!(buckets[..16].iter().all(|&v| v == 100));
        assert!(buckets[16..].iter().all(|&v| v == 0));

        let servers = flatten_aria2_servers(&[Aria2FileServersRecord {
            servers: vec![
                Aria2ServerEntry {
                    uri: "https://cdn1.example.com/big.iso".to_string(),
                    current_uri: "https://edge-01.cdn.example.com/big.iso".to_string(),
                    download_speed: "2048000".to_string(),
                },
                Aria2ServerEntry {
                    uri: "https://cdn1.example.com/big.iso".to_string(),
                    current_uri: String::new(),
                    download_speed: "0".to_string(),
                },
            ],
        }]);
        assert_eq!(servers.len(), 2);
        assert_eq!(servers[0].index, 1);
        assert_eq!(servers[0].host, "edge-01.cdn.example.com");
        assert_eq!(servers[0].status, "receiving");
        assert_eq!(servers[1].index, 2);
        assert_eq!(servers[1].host, "cdn1.example.com");
        assert_eq!(servers[1].status, "connecting");
    }

    #[test]
    fn parses_atomic_system_multicall_batch_and_rejects_partial_faults() {
        let valid = vec![
            serde_json::json!([[{
                "gid": "a1",
                "status": "active",
                "totalLength": "1000",
                "completedLength": "500",
                "downloadSpeed": "100",
                "connections": "8",
                "dir": "/downloads",
                "files": []
            }]]),
            serde_json::json!([[]]),
            serde_json::json!([[{
                "gid": "s1",
                "status": "complete",
                "totalLength": "200",
                "completedLength": "200",
                "downloadSpeed": "0",
                "connections": "0",
                "dir": "/downloads",
                "files": []
            }]]),
        ];
        let parsed =
            super::parse_multicall_status_records(&valid).unwrap_or_else(|_| unreachable!());
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].gid, "a1");
        assert_eq!(parsed[1].gid, "s1");

        // A fault object inside any sub-call must fail the entire batch so callers preserve
        // last-known items instead of emitting a truncated/empty list.
        let with_fault = vec![
            serde_json::json!([[]]),
            serde_json::json!({"faultCode": 1, "faultString": "busy"}),
            serde_json::json!([[]]),
        ];
        assert!(super::parse_multicall_status_records(&with_fault).is_err());
    }
}
