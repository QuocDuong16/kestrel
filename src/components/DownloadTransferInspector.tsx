import {
  Activity,
  CheckCircle2,
  Cpu,
  Layers,
  Loader2,
  Radio,
  Zap,
} from "lucide-react";
import { useEffect, useState } from "react";

import { formatBytes, formatSpeed } from "../lib/format";
import {
  getDownloadDetails,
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
 * Inline IDM-style transfer inspector showing real `aria2c` chunk bitfields,
 * direct-offset assembly status, per-connection worker speeds (`aria2.getServers`),
 * and `yt-dlp` Video -> Audio -> FFmpeg Merge pipeline stages.
 */
export function DownloadTransferInspector({
  item,
}: DownloadTransferInspectorProps) {
  const [details, setDetails] = useState<DownloadTransferDetails | null>(null);

  const isLive =
    item.status === "active" ||
    item.status === "queued" ||
    item.status === "paused";

  useEffect(() => {
    let active = true;
    const fetchOnce = () => {
      void getDownloadDetails(item.id).then((res) => {
        if (active && res) {
          setDetails(res);
        }
      });
    };
    fetchOnce();
    if (!isLive) {
      return () => {
        active = false;
      };
    }
    const timer = window.setInterval(fetchOnce, DETAILS_POLL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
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
      className="mt-3 rounded-xl border border-border-subtle bg-recessed p-3 text-xs"
    >
      {/* Top summary strip */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-border-subtle bg-panel px-2 py-0.5 text-[11px] font-medium text-ink">
            <Activity className="h-3 w-3 text-sky-text" />
            <span>{phaseLabel}</span>
          </span>

          {item.engine === "aria2" && (
            <span
              data-testid="inspector-connection-count"
              className="inline-flex items-center gap-1 rounded-md border border-border-subtle bg-panel px-2 py-0.5 font-mono text-[11px] text-ink-secondary tabular-nums"
            >
              <Zap className="h-3 w-3 text-sunset-text" />
              <span>
                {item.status === "complete"
                  ? `${maxConnections} max threads`
                  : `${activeConnections} / ${maxConnections} streams active`}
              </span>
            </span>
          )}
        </div>

        <span className="inline-flex items-center gap-1.5 text-[11px] text-ink-muted">
          <Layers className="h-3 w-3 shrink-0 text-sky-text" />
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
                Segment Map (Multi-part Assembly)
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
                  Active Connections ({servers.length})
                </span>
                <span className="text-ink-muted">
                  Live speed per worker stream
                </span>
              </div>
              <div
                data-testid="inspector-server-grid"
                className="grid grid-cols-1 gap-1.5 sm:grid-cols-2"
              >
                {servers.map((conn) => {
                  const receiving = conn.status === "receiving";
                  return (
                    <div
                      key={conn.index}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-panel px-2.5 py-1.5 font-mono text-[11px] tabular-nums"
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
                          : "Connecting..."}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-lg border border-border-subtle bg-panel px-2.5 py-2 text-[11px] text-ink-muted">
              <Radio className="h-3.5 w-3.5 shrink-0 text-sky-text" />
              <span>
                {item.status === "complete"
                  ? "All segments written directly at final file offsets — ready to open immediately without temporary-file rebuilding."
                  : item.status === "paused"
                    ? "Transfer paused. Click Resume to reopen parallel connections from saved byte offsets."
                    : activeConnections > 0
                      ? `${activeConnections} stream${activeConnections > 1 ? "s" : ""} active · negotiating mirror telemetry.`
                      : "Waiting for server response to open parallel connections."}
              </span>
            </div>
          )}
        </div>
      ) : (
        /* yt-dlp 3-step pipeline: Video -> Audio -> FFmpeg Merge */
        <div className="mt-3 space-y-2.5">
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { key: "video", title: "1. Video Stream", sub: "Adaptive HD/4K" },
                { key: "audio", title: "2. Audio Stream", sub: "Best audio track" },
                { key: "merge", title: "3. FFmpeg Merge", sub: "Mux to MP4/MKV" },
              ] as const
            ).map((step) => {
              const state = ytdlpStageStatus(item, step.key);
              return (
                <div
                  key={step.key}
                  data-testid={`ytdlp-stage-${step.key}`}
                  data-state={state}
                  className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 ${
                    state === "active"
                      ? "border-sky-accent/60 bg-panel text-ink"
                      : state === "done"
                        ? "border-border-subtle bg-panel text-ink"
                        : "border-border-subtle bg-panel/60 text-ink-muted"
                  }`}
                >
                  {state === "done" ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-status-ready" />
                  ) : state === "active" ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-text" />
                  ) : (
                    <Cpu className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                  )}
                  <div className="min-w-0 leading-tight">
                    <div className="truncate text-[11px] font-semibold">
                      {step.title}
                    </div>
                    <div className="truncate text-[10px] text-ink-muted">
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
    </div>
  );
}
