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

use super::routing::{compute_eta_seconds, compute_progress_percent};
use super::types::{DownloadEngine, DownloadItem, DownloadStatus};

/// High-speed multi-segment defaults matching IDM-style transfer acceleration.
pub const ARIA2_MAX_CONNECTIONS: &str = "16";
pub const ARIA2_SPLIT: &str = "16";
pub const ARIA2_MIN_SPLIT_SIZE: &str = "1M";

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
    pub dir: String,
    #[serde(default)]
    pub error_message: Option<String>,
    #[serde(default)]
    pub files: Vec<Aria2FileRecord>,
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

pub fn build_aria2_args(port: u16, secret: &str, download_dir: &Path) -> Vec<String> {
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
        ARIA2_MAX_CONNECTIONS.to_string(),
        "-s".to_string(),
        ARIA2_SPLIT.to_string(),
        "-k".to_string(),
        ARIA2_MIN_SPLIT_SIZE.to_string(),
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
    pub fn new(download_dir: &Path) -> Result<(Self, Vec<String>), String> {
        let port = find_free_loopback_port()?;
        let secret_token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        let args = build_aria2_args(port, &secret_token, download_dir);
        let http = Client::builder()
            .timeout(Duration::from_secs(5))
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

    async fn call<T: for<'de> Deserialize<'de>>(
        &self,
        method: &str,
        extra_params: Vec<Value>,
    ) -> Result<T, String> {
        let mut params = Vec::with_capacity(extra_params.len() + 1);
        params.push(Value::String(format!("token:{}", self.secret_token)));
        params.extend(extra_params);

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

    pub async fn get_version(&self) -> Result<Value, String> {
        self.call("aria2.getVersion", Vec::new()).await
    }

    pub async fn add_uri(
        &self,
        url: &str,
        save_dir: &Path,
        filename: Option<&str>,
        user_agent: Option<&str>,
        referer: Option<&str>,
        headers: &[String],
    ) -> Result<String, String> {
        let mut options = serde_json::Map::new();
        options.insert(
            "dir".to_string(),
            Value::String(save_dir.display().to_string()),
        );
        options.insert("split".to_string(), Value::String(ARIA2_SPLIT.to_string()));
        options.insert(
            "max-connection-per-server".to_string(),
            Value::String(ARIA2_MAX_CONNECTIONS.to_string()),
        );
        options.insert(
            "min-split-size".to_string(),
            Value::String(ARIA2_MIN_SPLIT_SIZE.to_string()),
        );
        options.insert("continue".to_string(), Value::String("true".to_string()));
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

    pub async fn list_all(&self) -> Result<Vec<Aria2StatusRecord>, String> {
        let keys = json!([
            "gid",
            "status",
            "totalLength",
            "completedLength",
            "downloadSpeed",
            "connections",
            "dir",
            "errorMessage",
            "files"
        ]);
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

/// Converts a raw `aria2` RPC status record into a normalized `DownloadItem`.
pub fn record_to_download_item(
    record: &Aria2StatusRecord,
    fallback_url: &str,
    fallback_filename: &str,
    created_at_ms: u64,
) -> DownloadItem {
    let total_bytes = record.total_length.parse::<u64>().unwrap_or(0);
    let completed_bytes = record.completed_length.parse::<u64>().unwrap_or(0);
    let speed_bytes_per_sec = record.download_speed.parse::<u64>().unwrap_or(0);
    let connections = record.connections.parse::<u32>().unwrap_or(0);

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
        status,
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
        ARIA2_SIDECAR_NAME, Aria2FileRecord, Aria2StatusRecord, Aria2UriRecord, build_aria2_args,
        record_to_download_item,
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
        let args = build_aria2_args(16800, "secret123", Path::new("/tmp/downloads"));
        assert!(args.contains(&"--enable-rpc=true".to_string()));
        assert!(args.contains(&"--rpc-listen-all=false".to_string()));
        assert!(args.contains(&"--rpc-listen-port=16800".to_string()));
        assert!(args.contains(&"--rpc-secret=secret123".to_string()));
        assert!(args.contains(&"-x".to_string()));
        assert!(args.contains(&"16".to_string()));
        assert!(args.contains(&"-s".to_string()));
        assert!(args.contains(&"-k".to_string()));
        assert!(args.contains(&"1M".to_string()));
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
            dir: "/downloads".to_string(),
            error_message: None,
            files: vec![Aria2FileRecord {
                path: "/downloads/installer.iso".to_string(),
                uris: vec![Aria2UriRecord {
                    uri: "https://example.com/installer.iso".to_string(),
                }],
            }],
        };

        let item = record_to_download_item(&rec, "https://fallback", "fallback.bin", 42);
        assert_eq!(item.status, DownloadStatus::Active);
        assert_eq!(item.filename, "installer.iso");
        assert_eq!(item.connections, 16);
        assert!((item.progress - 25.0).abs() < f64::EPSILON);
        assert_eq!(item.eta_seconds, Some(6));
    }
}
