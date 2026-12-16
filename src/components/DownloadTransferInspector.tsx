import {
  Pulse,
  Check,
  CheckCircle,
  Copy,
  Cpu,
  ShieldCheck,
  Stack,
  CircleNotch,
  Broadcast,
  Lightning,
  WarningCircle,
} from "@phosphor-icons/react";
import { useEffect, useState } from "react";

import { formatBytes, formatSpeed } from "../lib/format";
import { useI18n } from "../lib/i18n";
import {
  computeDownloadChecksum,
  getDownloadDetails,
  type DownloadChecksum,
  type DownloadItem,
  type DownloadTransferDetails,
} from "../lib/tauri";
import { ChunkProgressBar } from "./ChunkProgressBar";

interface DownloadTransferInspectorProps {
  item: DownloadItem;
}

const DETAILS_POLL_MS = 750;

function ytdlpStageStatus(
  item: DownloadItem,
  stage: "video" | "audio" | "merge",
): "done" | "active" | "pending" {
  if (item.status === "complete") return "done";
  const phase = item.phase ?? "connecting";
  if (stage === "video") {
    if (phase === "downloading_audio" || phase === "merging") return "done";
    if (phase === "downloading_video" || phase === "connecting") return "active";
    return "pending";
  }
  if (stage === "audio") {
    if (phase === "merging") return "done";
    if (phase === "downloading_audio") return "active";
    return "pending";
  }
  if (phase === "merging") return "active";
  return "pending";
}

/**
 * Inline IDM-style transfer inspector showing live Kestrel Native segment maps,
 * direct-offset assembly status, per-connection worker speeds,
 * and `yt-dlp` Video -> Audio -> FFmpeg Merge pipeline stages.
 */
export function DownloadTransferInspector({
  item,
}: DownloadTransferInspectorProps) {
  const { tx } = useI18n();
  const [details, setDetails] = useState<DownloadTransferDetails | null>(null);
  const [checksum, setChecksum] = useState<DownloadChecksum | null>(null);
  const [hashing, setHashing] = useState(false);
  const [hashError, setHashError] = useState<string | null>(null);
  const [expectedHash, setExpectedHash] = useState("");
  const [copiedHash, setCopiedHash] = useState<"sha256" | "md5" | null>(null);

  const handleComputeChecksum = async () => {
    setHashing(true);
    setHashError(null);
    try {
      const res = await computeDownloadChecksum(item.id);
      setChecksum(res);
    } catch (err) {
      setHashError(err instanceof Error ? err.message : String(err));
    } finally {
      setHashing(false);
    }
  };

  const handleCopyHash = async (kind: "sha256" | "md5", val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedHash(kind);
      window.setTimeout(() => setCopiedHash(null), 1500);
    } catch {
      // Clipboard write unavailable in headless preview.
    }
  };

  const normalizedExpected = expectedHash.trim().toLowerCase();
  const hashMatchState =
    checksum && normalizedExpected.length >= 16
      ? normalizedExpected === checksum.sha256 ||
        normalizedExpected === checksum.md5
        ? "match"
        : "mismatch"
      : null;

  const isLive =
    item.status === "active" ||
    item.status === "queued" ||
    item.status === "paused";

  useEffect(() => {
    let active = true;
    let timerId: number | null = null;
    let consecutiveEmptyServerPolls = 0;

    const scheduleNext = () => {
      if (!active || !isLive) return;
      timerId = window.setTimeout(() => {
        void pollOnce();
      }, DETAILS_POLL_MS);
    };

    const pollOnce = async () => {
      try {
        const res = await getDownloadDetails(item.id);
        if (!active || !res) {
          scheduleNext();
          return;
        }
        setDetails((prev) => {
          const sameItem = prev !== null && prev.id === res.id;
          const isStillActive = res.status === "active";

          let nextServers = res.servers;
          if (isStillActive && res.servers.length === 0 && sameItem && prev.servers.length > 0) {
            consecutiveEmptyServerPolls += 1;
            if (consecutiveEmptyServerPolls <= 2) {
              nextServers = prev.servers;
            }
          } else {
            consecutiveEmptyServerPolls = 0;
          }

          const nextChunkMap =
            isStillActive && res.chunkMap.length === 0 && sameItem && prev.chunkMap.length > 0
              ? prev.chunkMap
              : res.chunkMap;

          return {
            ...res,
            servers: nextServers,
            chunkMap: nextChunkMap,
          };
        });
      } catch {
        // Keep last-known telemetry on transient RPC hiccups.
      } finally {
        scheduleNext();
      }
    };

    void pollOnce();

    return () => {
      active = false;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [item.id, isLive]);

  const chunkMap =
    details?.chunkMap && details.chunkMap.length > 0
      ? details.chunkMap
      : (item.chunkMap ?? []);
  const numPieces = details?.numPieces || item.numPieces || 0;
  const completedPieces = details?.completedPieces ?? item.completedPieces ?? 0;
  const pieceLength = details?.pieceLength || item.pieceLength || 0;
  const maxConnections =
    details?.maxConnections ||
    item.maxConnections ||
    (item.engine === "aria2" ? 16 : 1);
  const activeConnections =
    details?.activeConnections ?? item.connections ?? 0;
  const servers = details?.servers ?? [];
  const phaseLabel =
    details?.phaseLabel || item.phaseLabel || (item.status === "complete" ? "Complete" : "Transferring");
  const assemblyMode =
    details?.assemblyMode ||
    (item.engine === "aria2"
      ? "Direct-offset write · pieces assemble in place with zero rebuild wait"
      : "Adaptive streams · FFmpeg muxes video + audio upon completion");

  return (
    <div
      data-testid="download-transfer-inspector"
      onClick={(event) => event.stopPropagation()}
      className="mt-3 border-t border-border-subtle pt-3 text-xs"
    >
      {/* Top summary strip — flat inline telemetry, no nested pill cards */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3 text-[11.5px]">
          <span className="inline-flex items-center gap-1.5 font-medium text-ink">
            <Pulse className="h-3.5 w-3.5 text-sky-text" />
            <span>{phaseLabel}</span>
          </span>

          {item.engine === "aria2" && (
            <span
              data-testid="inspector-connection-count"
              className="inline-flex items-center gap-1 font-mono text-[11px] text-ink-secondary tabular-nums"
            >
              <Lightning className="h-3 w-3 text-sunset-text" />
              <span>
                {item.status === "complete"
                  ? `${maxConnections} max threads`
                  : `${activeConnections} / ${maxConnections} streams active`}
              </span>
            </span>
          )}
        </div>

        <span className="inline-flex items-center gap-1.5 text-[11px] text-ink-muted">
          <Stack className="h-3 w-3 shrink-0 text-sky-text" />
          <span>{assemblyMode}</span>
        </span>
      </div>

      {/* Engine-specific body */}
      {item.engine === "aria2" ? (
        <div className="mt-3 space-y-3">
          {/* Segmented Chunk Map */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-secondary">
              <span className="font-medium text-ink">
                {tx("Segment Map", "Bản đồ phân mảnh")}
              </span>
              <span className="font-mono tabular-nums text-ink-muted">
                {numPieces > 0
                  ? `${completedPieces} / ${numPieces} pieces${
                      pieceLength > 0 ? ` · ${formatBytes(pieceLength)}/piece` : ""
                    }`
                  : item.status === "complete"
                    ? "Single-piece direct write"
                    : "Allocating segments..."}
              </span>
            </div>
            <ChunkProgressBar
              progress={item.progress}
              status={item.status}
              phase={item.phase}
              chunkMap={chunkMap}
              size="inspector"
              tone="dashboard"
            />
          </div>

          {/* Live Per-Connection Worker Grid (from aria2.getServers) */}
          {servers.length > 0 ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-ink-secondary">
                <span className="font-medium text-ink">
                  {tx(
                    `Active Connections (${servers.length})`,
                    `Kết nối đang chạy (${servers.length})`,
                  )}
                </span>
                <span className="text-ink-muted">
                  {tx("Speed per stream", "Tốc độ từng luồng")}
                </span>
              </div>
              <div
                data-testid="inspector-server-grid"
                className="grid grid-cols-1 gap-x-4 gap-y-1 rounded-lg bg-recessed px-3 py-2 sm:grid-cols-2"
              >
                {servers.map((conn) => {
                  const receiving = conn.status === "receiving";
                  return (
                    <div
                      key={conn.index}
                      className="flex items-center justify-between gap-2 py-0.5 font-mono text-[11px] tabular-nums"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                            receiving
                              ? "bg-status-ready-dot"
                              : "animate-pulse bg-sunset-accent"
                          }`}
                        />
                        <span className="shrink-0 font-semibold text-ink">
                          #{conn.index}
                        </span>
                        <span className="truncate text-ink-muted">
                          {conn.host}
                        </span>
                      </div>
                      <span
                        className={`shrink-0 font-medium ${
                          receiving ? "text-sky-text" : "text-ink-muted"
                        }`}
                      >
                        {receiving
                          ? formatSpeed(conn.speedBytesPerSec)
                          : conn.status === "retrying"
                            ? "Retrying..."
                            : "Connecting..."}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-[11px] text-ink-muted">
              <Broadcast className="h-3.5 w-3.5 shrink-0 text-sky-text" />
              <span>
                {item.status === "complete"
                  ? "Segments assembled directly at final offsets — ready without rebuild wait."
                  : item.status === "paused"
                    ? "Paused — resume to reopen parallel connections from saved byte offsets."
                    : activeConnections > 0
                      ? `${activeConnections} stream${activeConnections > 1 ? "s" : ""} active · reading server telemetry.`
                      : "Waiting for server response to open parallel connections."}
              </span>
            </div>
          )}
        </div>
      ) : (
        /* yt-dlp 3-step pipeline: Video -> Audio -> FFmpeg Merge */
        <div className="mt-3 space-y-2.5">
          <div className="grid grid-cols-3 divide-x divide-border-subtle overflow-hidden rounded-lg border border-border-subtle bg-recessed">
            {(
              [
                { key: "video", title: "1. Video", sub: "Adaptive HD/4K" },
                { key: "audio", title: "2. Audio", sub: "Best track" },
                { key: "merge", title: "3. FFmpeg Merge", sub: "Mux MP4/MKV" },
              ] as const
            ).map((step) => {
              const state = ytdlpStageStatus(item, step.key);
              return (
                <div
                  key={step.key}
                  data-testid={`ytdlp-stage-${step.key}`}
                  data-state={state}
                  className={`flex items-center gap-2 px-2.5 py-2 ${
                    state === "active"
                      ? "bg-sky-soft text-ink"
                      : state === "done"
                        ? "text-ink"
                        : "text-ink-muted"
                  }`}
                >
                  {state === "done" ? (
                    <CheckCircle className="h-3.5 w-3.5 shrink-0 text-status-ready" />
                  ) : state === "active" ? (
                    <CircleNotch className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-text" />
                  ) : (
                    <Cpu className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                  )}
                  <div className="min-w-0 leading-tight">
                    <div className="truncate text-[11px] font-semibold">
                      {step.title}
                    </div>
                    <div className="truncate text-[11px] text-ink-muted">
                      {step.sub}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <ChunkProgressBar
            progress={item.progress}
            status={item.status}
            phase={item.phase}
            size="inspector"
            tone="dashboard"
          />
        </div>
      )}

      {/* File Integrity Checksum Verifier (SHA-256 & MD5) for Completed Downloads */}
      {item.status === "complete" && (
        <div
          data-testid="inspector-checksum-section"
          className="mt-3 border-t border-border-subtle pt-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ink">
              <ShieldCheck className="h-3.5 w-3.5 text-sky-text" weight="duotone" />
              <span>{tx("File Integrity (SHA-256 / MD5)", "Kiểm tra toàn vẹn tệp (SHA-256 / MD5)")}</span>
            </span>
            {!checksum && (
              <button
                type="button"
                data-testid="inspector-compute-checksum"
                disabled={hashing}
                onClick={() => void handleComputeChecksum()}
                className="inline-flex h-6.5 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-2.5 text-[11px] font-medium text-ink transition-colors hover:border-sky-accent hover:bg-subtle-hover disabled:opacity-55"
              >
                {hashing ? (
                  <>
                    <CircleNotch className="h-3 w-3 animate-spin text-sky-text" />
                    <span>{tx("Computing hash...", "Đang tính mã băm...")}</span>
                  </>
                ) : (
                  <span>{tx("Verify Checksum", "Kiểm tra mã băm")}</span>
                )}
              </button>
            )}
          </div>

          {hashError && (
            <p className="mt-1.5 text-[11px] text-status-error">{hashError}</p>
          )}

          {checksum && (
            <div className="mt-2 space-y-2 rounded-lg bg-recessed px-3 py-2 font-mono text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="shrink-0 text-ink-muted">SHA-256</span>
                <span className="min-w-0 flex-1 truncate text-ink select-all">
                  {checksum.sha256}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyHash("sha256", checksum.sha256)}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-sky-text hover:underline"
                >
                  {copiedHash === "sha256" ? (
                    <Check className="h-3 w-3" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>{copiedHash === "sha256" ? "Copied" : "Copy"}</span>
                </button>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="shrink-0 text-ink-muted">MD5</span>
                <span className="min-w-0 flex-1 truncate text-ink select-all">
                  {checksum.md5}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyHash("md5", checksum.md5)}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-sky-text hover:underline"
                >
                  {copiedHash === "md5" ? (
                    <Check className="h-3 w-3" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>{copiedHash === "md5" ? "Copied" : "Copy"}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle pt-2 font-sans">
                <input
                  type="text"
                  data-testid="inspector-checksum-compare"
                  value={expectedHash}
                  onChange={(e) => setExpectedHash(e.target.value)}
                  placeholder={tx(
                    "Paste expected SHA-256 or MD5 to compare...",
                    "Dán mã SHA-256 hoặc MD5 gốc để đối chiếu...",
                  )}
                  className="min-w-[200px] flex-1 rounded-md border border-border-subtle bg-panel px-2 py-1 font-mono text-[11px] text-ink placeholder:font-sans placeholder:text-ink-muted focus:border-sky-accent focus:outline-none"
                />
                {hashMatchState === "match" && (
                  <span
                    data-testid="inspector-checksum-match"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-status-ready"
                  >
                    <CheckCircle className="h-3.5 w-3.5" weight="fill" />
                    <span>{tx("Match verified", "Khớp hoàn toàn")}</span>
                  </span>
                )}
                {hashMatchState === "mismatch" && (
                  <span
                    data-testid="inspector-checksum-mismatch"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-status-error"
                  >
                    <WarningCircle className="h-3.5 w-3.5" weight="fill" />
                    <span>{tx("Mismatch", "Không khớp")}</span>
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
