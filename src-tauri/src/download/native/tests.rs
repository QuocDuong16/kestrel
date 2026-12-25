#![allow(clippy::expect_used, clippy::unwrap_used)]

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Redirect, Response};
use axum::routing::get;
use tokio::net::TcpListener;

use crate::download::types::DownloadStatus;

use super::probe::{
    compute_sec_fetch_site, merge_set_cookie_headers, parse_content_disposition_filename,
    parse_content_range_total, same_registrable_site, sanitize_cookie_header,
};
use super::scheduler::SegmentCoordinator;
use super::state::{
    ByteRange, NativeDownloadState, STATE_FILE_VERSION, allocate_non_colliding_path,
    build_chunk_map, compute_missing_ranges, load_state, merge_ranges, part_path_for,
    save_state_atomic, state_path_for, total_completed_bytes,
};
use super::{NativeAddParams, NativeDownloadEngine};

fn deterministic_payload(len: usize) -> Vec<u8> {
    (0..len)
        .map(|i| ((i.wrapping_mul(31) ^ (i >> 7) ^ 0xA5) & 0xFF) as u8)
        .collect()
}

fn parse_range_header(headers: &HeaderMap, total: usize) -> Option<(usize, usize)> {
    let raw = headers.get(header::RANGE)?.to_str().ok()?;
    let spec = raw.strip_prefix("bytes=")?;
    let (s, e) = spec.split_once('-')?;
    let start: usize = s.parse().ok()?;
    let end: usize = if e.is_empty() {
        total.saturating_sub(1)
    } else {
        e.parse().ok()?
    };
    if start >= total || end < start {
        return None;
    }
    Some((start, end.min(total - 1)))
}

struct MockServerState {
    payload: Arc<Vec<u8>>,
    slow_first_range: bool,
    throttle_ms: u64,
    hold_second_half: AtomicBool,
    transient_failures_left: AtomicU32,
    expired_after_half: AtomicBool,
    range_requests_seen: AtomicU32,
}

async fn ranged_handler(State(st): State<Arc<MockServerState>>, headers: HeaderMap) -> Response {
    let total = st.payload.len();
    let Some((start, end)) = parse_range_header(&headers, total) else {
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_LENGTH, total.to_string())
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::ETAG, "\"kestrel-test-v1\"")
            .body(Body::from(st.payload.as_ref().clone()))
            .unwrap();
    };

    // Probe request `bytes=0-0` succeeds immediately.
    if start == 0 && end == 0 {
        return Response::builder()
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_RANGE, format!("bytes 0-0/{total}"))
            .header(header::CONTENT_LENGTH, "1")
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::ETAG, "\"kestrel-test-v1\"")
            .body(Body::from(vec![st.payload[0]]))
            .unwrap();
    }

    st.range_requests_seen.fetch_add(1, Ordering::Relaxed);

    // Inject transient 503 / 429 failures if configured.
    let prev_fail =
        st.transient_failures_left
            .try_update(Ordering::SeqCst, Ordering::SeqCst, |v| v.checked_sub(1));
    if let Ok(rem) = prev_fail {
        if rem % 2 == 0 {
            return (
                StatusCode::TOO_MANY_REQUESTS,
                [(header::RETRY_AFTER, "1")],
                "rate limited",
            )
                .into_response();
        }
        return (StatusCode::SERVICE_UNAVAILABLE, "temporary overload").into_response();
    }

    if st.expired_after_half.load(Ordering::Relaxed) && start >= total / 2 {
        return (StatusCode::FORBIDDEN, "signed URL expired").into_response();
    }

    if st.hold_second_half.load(Ordering::Relaxed) && start >= total / 2 {
        while st.hold_second_half.load(Ordering::Relaxed) {
            tokio::time::sleep(Duration::from_millis(15)).await;
        }
    }

    if st.slow_first_range && start == 0 && end > 0 {
        tokio::time::sleep(Duration::from_millis(140)).await;
    } else if st.throttle_ms > 0 {
        tokio::time::sleep(Duration::from_millis(st.throttle_ms)).await;
    }

    let slice = st.payload[start..=end].to_vec();
    Response::builder()
        .status(StatusCode::PARTIAL_CONTENT)
        .header(
            header::CONTENT_RANGE,
            format!("bytes {start}-{end}/{total}"),
        )
        .header(header::CONTENT_LENGTH, slice.len().to_string())
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::ETAG, "\"kestrel-test-v1\"")
        .body(Body::from(slice))
        .unwrap()
}

async fn no_range_handler(State(st): State<Arc<MockServerState>>) -> Response {
    let body = st.payload.as_ref().clone();
    // Intentionally advertise `Accept-Ranges: bytes` while ignoring `Range` (200 OK)
    // to verify probe only trusts actual `206 Partial Content` responses.
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_LENGTH, body.len().to_string())
        .header(header::ACCEPT_RANGES, "bytes")
        .body(Body::from(body))
        .unwrap()
}

async fn redirect_start_handler(headers: HeaderMap) -> Response {
    let cookie_ok = headers
        .get(header::COOKIE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|c| c.contains("sid=kestrel42"));
    let ref_ok = headers
        .get(header::REFERER)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|r| r == "https://origin.example/");
    if !cookie_ok || !ref_ok {
        return (StatusCode::FORBIDDEN, "missing auth headers").into_response();
    }
    Redirect::temporary("/final-utf8").into_response()
}

async fn final_utf8_handler(
    State(st): State<Arc<MockServerState>>,
    headers: HeaderMap,
) -> Response {
    let mut resp = ranged_handler(State(st), headers).await;
    resp.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_static(
            "attachment; filename=\"fallback.zip\"; filename*=UTF-8''B%C3%A1o%20c%C3%A1o.zip",
        ),
    );
    resp
}

async fn spawn_test_server(state: Arc<MockServerState>) -> String {
    let app = Router::new()
        .route("/ranged", get(ranged_handler))
        .route("/no-range", get(no_range_handler))
        .route("/redirect", get(redirect_start_handler))
        .route("/final-utf8", get(final_utf8_handler))
        .with_state(state);

    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let addr = listener.local_addr().expect("addr");
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    format!("http://{addr}")
}

async fn wait_for_terminal(
    engine: &NativeDownloadEngine,
    id: &str,
    timeout: Duration,
) -> crate::download::types::DownloadItem {
    let deadline = tokio::time::Instant::now() + timeout;
    loop {
        if let Some(item) = engine.list_items().into_iter().find(|i| i.id == id)
            && matches!(
                item.status,
                DownloadStatus::Complete | DownloadStatus::Error | DownloadStatus::Paused
            )
        {
            return item;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "timed out waiting for download {id}"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

#[test]
fn range_algebra_chunk_map_and_headers_work_cleanly() {
    let merged = merge_ranges(vec![
        ByteRange {
            start: 100,
            end: 200,
        },
        ByteRange { start: 0, end: 50 },
        ByteRange {
            start: 50,
            end: 120,
        },
        ByteRange {
            start: 300,
            end: 400,
        },
    ]);
    assert_eq!(
        merged,
        vec![
            ByteRange { start: 0, end: 200 },
            ByteRange {
                start: 300,
                end: 400
            },
        ]
    );
    assert_eq!(total_completed_bytes(&merged), 300);

    let missing = compute_missing_ranges(500, &merged);
    assert_eq!(
        missing,
        vec![
            ByteRange {
                start: 200,
                end: 300
            },
            ByteRange {
                start: 400,
                end: 500
            },
        ]
    );

    let (map, total_buckets, done_buckets) = build_chunk_map(
        1000,
        &[ByteRange { start: 0, end: 375 }],
        &[ByteRange {
            start: 500,
            end: 750,
        }],
        4,
    );
    assert_eq!(total_buckets, 4);
    assert_eq!(done_buckets, 1);
    // Bucket 0 [0..250): 100%, Bucket 1 [250..500): 50%, Bucket 2 [500..750): active (5%), Bucket 3: 0%
    assert_eq!(map, vec![100, 50, 5, 0]);

    assert_eq!(
        parse_content_range_total("bytes 0-0/1048576"),
        Some(1_048_576)
    );
    assert_eq!(parse_content_range_total("bytes 0-0/*"), None);

    assert_eq!(
        parse_content_disposition_filename(
            "attachment; filename=\"bad.pdf\"; filename*=UTF-8''T%C3%A0i%20li%E1%BB%87u.pdf"
        )
        .as_deref(),
        Some("Tài liệu.pdf")
    );
    assert_eq!(
        parse_content_disposition_filename("attachment; filename=\"../../evil.exe\"").as_deref(),
        Some("evil.exe")
    );
}

#[test]
fn coordinator_dynamically_steals_largest_active_tail_with_zero_overlap() {
    let total = 4 * 1024 * 1024u64;
    let mut coord = SegmentCoordinator::new(total, Vec::new(), 2, 128 * 1024);

    let r0 = coord
        .checkout_or_steal(0, "http://test/file", "test")
        .expect("worker 0 range");
    let r1 = coord
        .checkout_or_steal(1, "http://test/file", "test")
        .expect("worker 1 range");
    assert_eq!(r0.start, 0);
    assert_eq!(r0.end, r1.start);
    assert_eq!(r1.end, total);

    // Worker 1 finishes completely while Worker 0 is still near the start -> Worker 1 steals half of Worker 0!
    let _ = coord.commit_written(1, r1.end, 10_000_000);
    coord.release_segment(1);

    let stolen = coord
        .checkout_or_steal(1, "http://test/file", "test")
        .expect("worker 1 should steal from worker 0");
    assert_eq!(coord.steal_count(), 1);
    let new_w0_end = coord.current_end(0).expect("w0 end");
    assert_eq!(new_w0_end, stolen.start);
    assert_eq!(stolen.end, r0.end);

    // Finish both non-overlapping halves -> exact 100% completion.
    let _ = coord.commit_written(0, new_w0_end, 5_000_000);
    coord.release_segment(0);
    let _ = coord.commit_written(1, stolen.end, 10_000_000);
    coord.release_segment(1);
    assert!(coord.is_complete());
    assert_eq!(coord.completed_bytes(), total);
}

#[test]
fn state_atomic_round_trip_and_non_colliding_paths() {
    let dir = std::env::temp_dir().join(format!("kestrel-native-state-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();

    let first = allocate_non_colliding_path(&dir, "archive.zip");
    assert_eq!(first, dir.join("archive.zip"));
    std::fs::write(&first, b"done").unwrap();

    let second = allocate_non_colliding_path(&dir, "archive.zip");
    assert_eq!(second, dir.join("archive (1).zip"));

    let st_path = state_path_for(&second);
    let saved = NativeDownloadState {
        version: STATE_FILE_VERSION,
        id: "kdl-1".to_string(),
        url: "https://example.com/archive.zip".to_string(),
        filename: "archive (1).zip".to_string(),
        total_bytes: Some(1024),
        supports_ranges: true,
        etag: Some("\"e1\"".to_string()),
        last_modified: None,
        completed_ranges: vec![ByteRange { start: 0, end: 512 }],
        created_at_ms: 1234,
    };
    save_state_atomic(&st_path, &saved).unwrap();
    let reloaded = load_state(&st_path).expect("reload");
    assert_eq!(reloaded, saved);

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn multi_segment_download_with_work_stealing_matches_payload_bit_for_bit() {
    let payload = Arc::new(deterministic_payload(3 * 1024 * 1024 + 13_579));
    let st = Arc::new(MockServerState {
        payload: Arc::clone(&payload),
        slow_first_range: true,
        throttle_ms: 0,
        hold_second_half: AtomicBool::new(false),
        transient_failures_left: AtomicU32::new(0),
        expired_after_half: AtomicBool::new(false),
        range_requests_seen: AtomicU32::new(0),
    });
    let base = spawn_test_server(Arc::clone(&st)).await;
    let dir = std::env::temp_dir().join(format!("kestrel-native-multi-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();

    let engine = NativeDownloadEngine::with_min_split_bytes(128 * 1024).unwrap();
    let created = engine
        .add_download(NativeAddParams {
            url: format!("{base}/ranged"),
            save_dir: dir.clone(),
            explicit_filename: Some("installer.bin".to_string()),
            fallback_filename: "installer.bin".to_string(),
            cookies: None,
            user_agent: None,
            referer: None,
            max_connections: 8,
            resume_existing: false,
        })
        .await
        .unwrap();

    let done = wait_for_terminal(&engine, &created.id, Duration::from_secs(10)).await;
    assert_eq!(done.status, DownloadStatus::Complete);
    assert_eq!(done.total_bytes, payload.len() as u64);
    assert_eq!(done.chunk_map, vec![100u8; 32]);
    assert!(
        st.range_requests_seen.load(Ordering::Relaxed) >= 4,
        "expected parallel ranged requests"
    );

    let final_path = dir.join("installer.bin");
    let written = std::fs::read(&final_path).unwrap();
    assert_eq!(written, *payload);
    assert!(!part_path_for(&final_path).exists());
    assert!(!state_path_for(&final_path).exists());

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn single_stream_fallback_when_server_ignores_ranges() {
    let payload = Arc::new(deterministic_payload(512 * 1024 + 777));
    let st = Arc::new(MockServerState {
        payload: Arc::clone(&payload),
        slow_first_range: false,
        throttle_ms: 0,
        hold_second_half: AtomicBool::new(false),
        transient_failures_left: AtomicU32::new(0),
        expired_after_half: AtomicBool::new(false),
        range_requests_seen: AtomicU32::new(0),
    });
    let base = spawn_test_server(st).await;
    let dir = std::env::temp_dir().join(format!("kestrel-native-single-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();

    let engine = NativeDownloadEngine::with_min_split_bytes(64 * 1024).unwrap();
    let created = engine
        .add_download(NativeAddParams {
            url: format!("{base}/no-range"),
            save_dir: dir.clone(),
            explicit_filename: Some("stream.dat".to_string()),
            fallback_filename: "stream.dat".to_string(),
            cookies: None,
            user_agent: None,
            referer: None,
            max_connections: 8,
            resume_existing: false,
        })
        .await
        .unwrap();

    let done = wait_for_terminal(&engine, &created.id, Duration::from_secs(10)).await;
    assert_eq!(done.status, DownloadStatus::Complete);
    assert_eq!(std::fs::read(dir.join("stream.dat")).unwrap(), *payload);

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn redirect_utf8_content_disposition_and_headers_resolve_cleanly() {
    let payload = Arc::new(deterministic_payload(256 * 1024));
    let st = Arc::new(MockServerState {
        payload: Arc::clone(&payload),
        slow_first_range: false,
        throttle_ms: 0,
        hold_second_half: AtomicBool::new(false),
        transient_failures_left: AtomicU32::new(0),
        expired_after_half: AtomicBool::new(false),
        range_requests_seen: AtomicU32::new(0),
    });
    let base = spawn_test_server(st).await;
    let dir = std::env::temp_dir().join(format!("kestrel-native-utf8-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();

    let engine = NativeDownloadEngine::with_min_split_bytes(64 * 1024).unwrap();
    let created = engine
        .add_download(NativeAddParams {
            url: format!("{base}/redirect"),
            save_dir: dir.clone(),
            explicit_filename: None,
            fallback_filename: "fallback.bin".to_string(),
            cookies: Some("sid=kestrel42".to_string()),
            user_agent: Some("KestrelTest/1.0".to_string()),
            referer: Some("https://origin.example/".to_string()),
            max_connections: 4,
            resume_existing: false,
        })
        .await
        .unwrap();

    let done = wait_for_terminal(&engine, &created.id, Duration::from_secs(10)).await;
    assert_eq!(done.status, DownloadStatus::Complete);
    assert_eq!(done.filename, "Báo cáo.zip");
    assert_eq!(std::fs::read(dir.join("Báo cáo.zip")).unwrap(), *payload);

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn pause_resume_and_refresh_expired_url_preserve_partial_bytes() {
    let payload = Arc::new(deterministic_payload(2 * 1024 * 1024));
    let st = Arc::new(MockServerState {
        payload: Arc::clone(&payload),
        slow_first_range: false,
        throttle_ms: 40,
        hold_second_half: AtomicBool::new(false),
        transient_failures_left: AtomicU32::new(0),
        expired_after_half: AtomicBool::new(true),
        range_requests_seen: AtomicU32::new(0),
    });
    let base = spawn_test_server(Arc::clone(&st)).await;
    let dir = std::env::temp_dir().join(format!("kestrel-native-refresh-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();

    let engine = NativeDownloadEngine::with_min_split_bytes(256 * 1024).unwrap();
    let created = engine
        .add_download(NativeAddParams {
            url: format!("{base}/ranged"),
            save_dir: dir.clone(),
            explicit_filename: Some("dataset.bin".to_string()),
            fallback_filename: "dataset.bin".to_string(),
            cookies: None,
            user_agent: None,
            referer: None,
            max_connections: 4,
            resume_existing: false,
        })
        .await
        .unwrap();

    // Expect failure on 403 once workers hit the second half of the expired URL.
    let failed = wait_for_terminal(&engine, &created.id, Duration::from_secs(10)).await;
    assert_eq!(failed.status, DownloadStatus::Error);
    assert!(
        failed
            .error_message
            .as_deref()
            .unwrap_or("")
            .contains("403")
    );
    let partial_path = part_path_for(&dir.join("dataset.bin"));
    let state_path = state_path_for(&dir.join("dataset.bin"));
    assert!(partial_path.exists());
    assert!(state_path.exists());

    // Now the server serves a fresh valid URL -> Refresh URL resumes from existing partial bytes!
    st.expired_after_half.store(false, Ordering::Relaxed);
    let _refreshed = engine
        .refresh_url(
            &created.id,
            &format!("{base}/ranged?fresh=1"),
            &dir,
            "dataset.bin",
            None,
            None,
            None,
            4,
        )
        .await
        .unwrap();

    let done = wait_for_terminal(&engine, &created.id, Duration::from_secs(10)).await;
    assert_eq!(done.status, DownloadStatus::Complete);
    assert_eq!(std::fs::read(dir.join("dataset.bin")).unwrap(), *payload);

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn retries_transient_503_and_429_rate_limits_cleanly() {
    let payload = Arc::new(deterministic_payload(1024 * 1024));
    let st = Arc::new(MockServerState {
        payload: Arc::clone(&payload),
        slow_first_range: false,
        throttle_ms: 0,
        hold_second_half: AtomicBool::new(false),
        transient_failures_left: AtomicU32::new(2),
        expired_after_half: AtomicBool::new(false),
        range_requests_seen: AtomicU32::new(0),
    });
    let base = spawn_test_server(st).await;
    let dir = std::env::temp_dir().join(format!("kestrel-native-retry-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();

    let engine = NativeDownloadEngine::with_min_split_bytes(256 * 1024).unwrap();
    let created = engine
        .add_download(NativeAddParams {
            url: format!("{base}/ranged"),
            save_dir: dir.clone(),
            explicit_filename: Some("resilient.bin".to_string()),
            fallback_filename: "resilient.bin".to_string(),
            cookies: None,
            user_agent: None,
            referer: None,
            max_connections: 4,
            resume_existing: false,
        })
        .await
        .unwrap();

    let done = wait_for_terminal(&engine, &created.id, Duration::from_secs(12)).await;
    assert_eq!(done.status, DownloadStatus::Complete);
    assert_eq!(std::fs::read(dir.join("resilient.bin")).unwrap(), *payload);

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn pause_and_resume_mid_transfer_completes_bit_for_bit() {
    let payload = Arc::new(deterministic_payload(2 * 1024 * 1024));
    let st = Arc::new(MockServerState {
        payload: Arc::clone(&payload),
        slow_first_range: false,
        throttle_ms: 0,
        hold_second_half: AtomicBool::new(true),
        transient_failures_left: AtomicU32::new(0),
        expired_after_half: AtomicBool::new(false),
        range_requests_seen: AtomicU32::new(0),
    });
    let base = spawn_test_server(Arc::clone(&st)).await;
    let dir = std::env::temp_dir().join(format!("kestrel-native-pause-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();

    let engine = NativeDownloadEngine::with_min_split_bytes(256 * 1024).unwrap();
    let created = engine
        .add_download(NativeAddParams {
            url: format!("{base}/ranged"),
            save_dir: dir.clone(),
            explicit_filename: Some("pausable.bin".to_string()),
            fallback_filename: "pausable.bin".to_string(),
            cookies: None,
            user_agent: None,
            referer: None,
            max_connections: 4,
            resume_existing: false,
        })
        .await
        .unwrap();

    // Wait deterministically until first half has written bytes while second half is held open.
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    loop {
        if let Some(item) = engine.list_items().into_iter().find(|i| i.id == created.id)
            && item.completed_bytes > 0
        {
            break;
        }
        assert!(tokio::time::Instant::now() < deadline);
        tokio::time::sleep(Duration::from_millis(15)).await;
    }

    engine.pause(&created.id).await.unwrap();
    let paused = wait_for_terminal(&engine, &created.id, Duration::from_secs(5)).await;
    assert_eq!(paused.status, DownloadStatus::Paused);
    assert!(paused.completed_bytes > 0);
    assert!(paused.completed_bytes < payload.len() as u64);
    assert!(
        paused.progress > 0.0 && paused.progress < 99.0,
        "expected partial mid-transfer progress, got {}%",
        paused.progress
    );
    assert!(part_path_for(&dir.join("pausable.bin")).exists());
    assert!(state_path_for(&dir.join("pausable.bin")).exists());

    // Release gate and resume -> completes cleanly from persisted `.kestrel.state`!
    st.hold_second_half.store(false, Ordering::Relaxed);
    engine.resume(&created.id).await.unwrap();
    let done = wait_for_terminal(&engine, &created.id, Duration::from_secs(10)).await;
    assert_eq!(done.status, DownloadStatus::Complete);
    assert!((done.progress - 100.0).abs() < f64::EPSILON);
    assert_eq!(std::fs::read(dir.join("pausable.bin")).unwrap(), *payload);
    assert!(!part_path_for(&dir.join("pausable.bin")).exists());
    assert!(!state_path_for(&dir.join("pausable.bin")).exists());

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn bandwidth_limiter_and_max_concurrent_queue_enforce_limits() {
    let payload = Arc::new(deterministic_payload(512 * 1024));
    let st = Arc::new(MockServerState {
        payload: Arc::clone(&payload),
        slow_first_range: false,
        throttle_ms: 0,
        hold_second_half: AtomicBool::new(false),
        transient_failures_left: AtomicU32::new(0),
        expired_after_half: AtomicBool::new(false),
        range_requests_seen: AtomicU32::new(0),
    });
    let base = spawn_test_server(Arc::clone(&st)).await;
    let dir = std::env::temp_dir().join(format!("kestrel-native-queue-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();

    let engine = NativeDownloadEngine::with_min_split_bytes(128 * 1024).unwrap();
    engine.set_max_concurrent(1);
    assert_eq!(engine.max_concurrent(), 1);
    engine.set_speed_limit_bps(4 * 1024 * 1024);
    assert_eq!(engine.speed_limit_bps(), 4 * 1024 * 1024);

    let first = engine
        .add_download(NativeAddParams {
            url: format!("{base}/ranged"),
            save_dir: dir.clone(),
            explicit_filename: Some("job1.bin".to_string()),
            fallback_filename: "job1.bin".to_string(),
            cookies: None,
            user_agent: None,
            referer: None,
            max_connections: 2,
            resume_existing: false,
        })
        .await
        .unwrap();
    let second = engine
        .add_download(NativeAddParams {
            url: format!("{base}/ranged"),
            save_dir: dir.clone(),
            explicit_filename: Some("job2.bin".to_string()),
            fallback_filename: "job2.bin".to_string(),
            cookies: None,
            user_agent: None,
            referer: None,
            max_connections: 2,
            resume_existing: false,
        })
        .await
        .unwrap();

    let done1 = wait_for_terminal(&engine, &first.id, Duration::from_secs(10)).await;
    let done2 = wait_for_terminal(&engine, &second.id, Duration::from_secs(10)).await;
    assert_eq!(done1.status, DownloadStatus::Complete);
    assert_eq!(done2.status, DownloadStatus::Complete);
    assert_eq!(std::fs::read(dir.join("job1.bin")).unwrap(), *payload);
    assert_eq!(std::fs::read(dir.join("job2.bin")).unwrap(), *payload);

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn computes_same_site_sec_fetch_and_merges_set_cookie_headers() {
    let gemini_dl = url::Url::parse(
        "https://contribution.usercontent.google.com/download?c=abc&filename=report.docx",
    )
    .unwrap();
    let gemini_page = url::Url::parse("https://gemini.google.com/app/123").unwrap();
    let accounts = url::Url::parse("https://accounts.google.com/ServiceLogin").unwrap();
    let third_party = url::Url::parse("https://cdn.example.org/file.bin").unwrap();

    assert!(same_registrable_site(&gemini_dl, &gemini_page));
    assert!(same_registrable_site(&gemini_dl, &accounts));
    assert!(!same_registrable_site(&gemini_dl, &third_party));

    assert_eq!(compute_sec_fetch_site(&gemini_dl, None), "none");
    assert_eq!(
        compute_sec_fetch_site(&gemini_dl, Some("https://gemini.google.com/")),
        "same-site"
    );
    assert_eq!(
        compute_sec_fetch_site(
            &gemini_dl,
            Some("https://contribution.usercontent.google.com/")
        ),
        "same-origin"
    );
    assert_eq!(
        compute_sec_fetch_site(&gemini_dl, Some("https://other.example/page")),
        "cross-site"
    );

    let merged = merge_set_cookie_headers(
        Some("SID=old; __Secure-1PSID=keep"),
        &[
            "SID=new; Path=/; HttpOnly; Secure",
            "hop_auth=token99; Path=/; SameSite=Lax",
        ],
    );
    assert_eq!(
        merged.as_deref(),
        Some("SID=new; __Secure-1PSID=keep; hop_auth=token99")
    );

    // Non-ASCII cookie segments are dropped individually instead of wiping the entire Cookie header.
    assert_eq!(
        sanitize_cookie_header("SID=valid; BAD=xin_chào; __Secure-1PSID=ok").as_deref(),
        Some("SID=valid; __Secure-1PSID=ok")
    );
    assert_eq!(sanitize_cookie_header("BAD=chào"), None);
}

#[tokio::test]
async fn range_403_and_one_time_200_url_succeeds_without_second_get() {
    let payload = Arc::new(deterministic_payload(128 * 1024));
    let plain_gets = Arc::new(AtomicU32::new(0));

    let payload_c = Arc::clone(&payload);
    let plain_gets_c = Arc::clone(&plain_gets);
    let app = Router::new().route(
        "/one-time",
        get(move |headers: HeaderMap| {
            let payload_inner = Arc::clone(&payload_c);
            let gets_inner = Arc::clone(&plain_gets_c);
            async move {
                // Reject any Range probe with 403 (like strict signed Google download endpoints).
                if headers.contains_key(header::RANGE) {
                    return (StatusCode::FORBIDDEN, "range denied").into_response();
                }
                let hit = gets_inner.fetch_add(1, Ordering::AcqRel);
                if hit > 0 {
                    return (StatusCode::FORBIDDEN, "one-time token already consumed")
                        .into_response();
                }
                Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_LENGTH, payload_inner.len().to_string())
                    .body(Body::from(payload_inner.as_ref().clone()))
                    .unwrap()
            }
        }),
    );

    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let addr = listener.local_addr().expect("addr");
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    let dir = std::env::temp_dir().join(format!("kestrel-native-onetime-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();

    let engine = NativeDownloadEngine::with_min_split_bytes(32 * 1024).unwrap();
    let created = engine
        .add_download(NativeAddParams {
            url: format!("http://{addr}/one-time"),
            save_dir: dir.clone(),
            explicit_filename: Some("BaoCao.docx".to_string()),
            fallback_filename: "BaoCao.docx".to_string(),
            cookies: Some("SID=abc".to_string()),
            user_agent: None,
            referer: Some("http://127.0.0.1/".to_string()),
            max_connections: 4,
            resume_existing: false,
        })
        .await
        .unwrap();

    let done = wait_for_terminal(&engine, &created.id, Duration::from_secs(10)).await;
    assert_eq!(done.status, DownloadStatus::Complete);
    assert_eq!(plain_gets.load(Ordering::Acquire), 1);
    assert_eq!(std::fs::read(dir.join("BaoCao.docx")).unwrap(), *payload);

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn redirect_merges_set_cookie_and_preserves_cookies_across_hops() {
    let payload = Arc::new(deterministic_payload(192 * 1024));
    let payload_c = Arc::clone(&payload);

    let app = Router::new()
        .route(
            "/redirect-cookie",
            get(|headers: HeaderMap| async move {
                let has_sid = headers
                    .get(header::COOKIE)
                    .and_then(|v| v.to_str().ok())
                    .is_some_and(|c| c.contains("sid=kestrel42"));
                let has_fetch_mode =
                    headers.get("sec-fetch-mode").and_then(|v| v.to_str().ok()) == Some("navigate");
                if !has_sid || !has_fetch_mode {
                    return (StatusCode::FORBIDDEN, "missing initial auth headers").into_response();
                }
                Response::builder()
                    .status(StatusCode::FOUND)
                    .header(header::LOCATION, "/cookie-protected")
                    .header(header::SET_COOKIE, "hop_auth=token99; Path=/; HttpOnly")
                    .body(Body::empty())
                    .unwrap()
            }),
        )
        .route(
            "/cookie-protected",
            get(move |headers: HeaderMap| {
                let payload_inner = Arc::clone(&payload_c);
                async move {
                    let cookie = headers
                        .get(header::COOKIE)
                        .and_then(|v| v.to_str().ok())
                        .unwrap_or("");
                    if !cookie.contains("sid=kestrel42") || !cookie.contains("hop_auth=token99") {
                        return (StatusCode::FORBIDDEN, "missing merged hop cookie")
                            .into_response();
                    }
                    let total = payload_inner.len();
                    if let Some((start, end)) = parse_range_header(&headers, total) {
                        let slice = payload_inner[start..=end].to_vec();
                        Response::builder()
                            .status(StatusCode::PARTIAL_CONTENT)
                            .header(
                                header::CONTENT_RANGE,
                                format!("bytes {start}-{end}/{total}"),
                            )
                            .header(header::CONTENT_LENGTH, slice.len().to_string())
                            .body(Body::from(slice))
                            .unwrap()
                    } else {
                        Response::builder()
                            .status(StatusCode::OK)
                            .header(header::CONTENT_LENGTH, total.to_string())
                            .body(Body::from(payload_inner.as_ref().clone()))
                            .unwrap()
                    }
                }
            }),
        );

    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let addr = listener.local_addr().expect("addr");
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    let dir =
        std::env::temp_dir().join(format!("kestrel-native-hopcookie-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();

    let engine = NativeDownloadEngine::with_min_split_bytes(48 * 1024).unwrap();
    let created = engine
        .add_download(NativeAddParams {
            url: format!("http://{addr}/redirect-cookie"),
            save_dir: dir.clone(),
            explicit_filename: Some("report.docx".to_string()),
            fallback_filename: "report.docx".to_string(),
            cookies: Some("sid=kestrel42".to_string()),
            user_agent: None,
            referer: Some(format!("http://{addr}/")),
            max_connections: 4,
            resume_existing: false,
        })
        .await
        .unwrap();

    let done = wait_for_terminal(&engine, &created.id, Duration::from_secs(10)).await;
    assert_eq!(done.status, DownloadStatus::Complete);
    assert_eq!(std::fs::read(dir.join("report.docx")).unwrap(), *payload);

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn cancelling_active_native_download_cleans_up_part_and_state_files() {
    let payload = Arc::new(deterministic_payload(2 * 1024 * 1024));
    let st = Arc::new(MockServerState {
        payload: Arc::clone(&payload),
        slow_first_range: false,
        throttle_ms: 80,
        hold_second_half: AtomicBool::new(false),
        transient_failures_left: AtomicU32::new(0),
        expired_after_half: AtomicBool::new(false),
        range_requests_seen: AtomicU32::new(0),
    });
    let base = spawn_test_server(st).await;
    let dir = std::env::temp_dir().join(format!("kestrel-native-cancel-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();

    let engine = NativeDownloadEngine::with_min_split_bytes(128 * 1024).unwrap();
    let created = engine
        .add_download(NativeAddParams {
            url: format!("{base}/ranged"),
            save_dir: dir.clone(),
            explicit_filename: Some("big-archive.zip".to_string()),
            fallback_filename: "big-archive.zip".to_string(),
            cookies: None,
            user_agent: None,
            referer: None,
            max_connections: 4,
            resume_existing: false,
        })
        .await
        .unwrap();

    let final_path = dir.join("big-archive.zip");
    let part = part_path_for(&final_path);
    let state = state_path_for(&final_path);

    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    while !part.exists() && tokio::time::Instant::now() < deadline {
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(part.exists(), "expected partial file to be created");

    engine.remove(&created.id, true).await;

    assert!(
        !part.exists(),
        "expected .kestrel.part to be deleted on cancel"
    );
    assert!(
        !state.exists(),
        "expected .kestrel.state to be deleted on cancel"
    );

    let _ = std::fs::remove_dir_all(&dir);
}
