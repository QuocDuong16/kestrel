import { ArrowDown, ArrowUp, Check, Copy } from "@phosphor-icons/react";
import { useEffect, useState } from "react";

import { formatSpeed } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { getSystemGlance, type NetworkHealthSummary } from "../../lib/tauri";

interface ThroughputSample {
  down: number;
  up: number;
}

const MAX_SAMPLES = 28;
const CHART_W = 240;
const CHART_H = 74;

function buildLinePath(values: number[], maxVal: number): string {
  if (values.length === 0) return "";
  const safeMax = Math.max(1024, maxVal);
  const stepX = values.length > 1 ? CHART_W / (values.length - 1) : CHART_W;
  return values
    .map((val, idx) => {
      const x = Math.round(idx * stepX * 10) / 10;
      const ratio = Math.min(1, Math.max(0, val / safeMax));
      const y = Math.round((CHART_H - 4 - ratio * (CHART_H - 10)) * 10) / 10;
      return `${idx === 0 ? "M" : "L"}${x},${y}`;
    })
    .join(" ");
}

function buildAreaPath(values: number[], maxVal: number): string {
  const line = buildLinePath(values, maxVal);
  if (!line) return "";
  return `${line} L${CHART_W},${CHART_H} L0,${CHART_H} Z`;
}

interface NetworkHealthCardProps {
  network: NetworkHealthSummary;
}

export function NetworkHealthCard({ network }: NetworkHealthCardProps) {
  const { tx } = useI18n();
  const [samples, setSamples] = useState<ThroughputSample[]>(() =>
    Array.from({ length: 12 }, () => ({ down: 0, up: 0 })),
  );
  const [copiedIp, setCopiedIp] = useState(false);

  // Poll real-time Up/Down throughput ONLY while the Network Diagnostics card is expanded.
  useEffect(() => {
    let active = true;
    const poll = () => {
      void getSystemGlance()
        .then((glance) => {
          if (!active) return;
          setSamples((prev) => [
            ...prev.slice(-(MAX_SAMPLES - 1)),
            {
              down: Math.max(0, glance.netDownBytesPerSec),
              up: Math.max(0, glance.netUpBytesPerSec),
            },
          ]);
        })
        .catch(() => {});
    };
    poll();
    const timer = window.setInterval(poll, 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const latest = samples[samples.length - 1] ?? { down: 0, up: 0 };
  const downSeries = samples.map((s) => s.down);
  const upSeries = samples.map((s) => s.up);
  const maxRate = Math.max(
    64 * 1024,
    ...downSeries,
    ...upSeries,
  );

  const downLine = buildLinePath(downSeries, maxRate);
  const downArea = buildAreaPath(downSeries, maxRate);
  const upLine = buildLinePath(upSeries, maxRate);

  const handleCopyIpv4 = () => {
    if (!network.ipv4Address) return;
    void navigator.clipboard?.writeText(network.ipv4Address).catch(() => {});
    setCopiedIp(true);
    window.setTimeout(() => setCopiedIp(false), 1600);
  };

  const rows: { label: string; value: string; copyable?: boolean }[] = [
    {
      label: tx("Connection", "Kết nối"),
      value: network.connectionType
        ? network.linkSpeedMbps
          ? `${network.connectionType} · ${network.linkSpeedMbps >= 1000 ? `${(network.linkSpeedMbps / 1000).toFixed(network.linkSpeedMbps % 1000 === 0 ? 0 : 1)} Gbps` : `${network.linkSpeedMbps} Mbps`}`
          : network.connectionType
        : "--",
    },
    {
      label: tx("Adapter", "Card mạng"),
      value: network.adapterName ?? "--",
    },
    {
      label: tx("IPv4 address", "Địa chỉ IPv4"),
      value: network.ipv4Address ?? "--",
      copyable: Boolean(network.ipv4Address),
    },
    {
      label: tx("IPv6 address", "Địa chỉ IPv6"),
      value: network.ipv6Address ?? "--",
    },
    {
      label: tx("Subnet mask", "Mặt nạ mạng"),
      value: network.subnetMask ?? "--",
    },
    {
      label: tx("Default gateway", "Cổng mặc định"),
      value: network.defaultGateway ?? "--",
    },
    {
      label: tx("DNS servers", "Máy chủ DNS"),
      value:
        network.dnsServers && network.dnsServers.length > 0
          ? network.dnsServers.join(", ")
          : "--",
    },
  ];

  return (
    <div
      data-testid="health-network-details"
      className="grid grid-cols-1 gap-3 border-t border-border-subtle bg-recessed/70 px-5 py-3.5 md:grid-cols-2"
    >
      {/* Left: Real-time Speed Graph */}
      <div className="flex flex-col justify-between rounded-xl border border-border-subtle bg-panel p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-ink">
            {tx("Real-time speed", "Tốc độ thời gian thực")}
          </span>
          <span className="font-mono text-[11px] font-medium tabular-nums text-status-ready">
            {network.latencyMs !== null
              ? tx(`Latency ${network.latencyMs} ms`, `Độ trễ ${network.latencyMs} ms`)
              : network.connected
                ? tx("Online", "Trực tuyến")
                : tx("Offline", "Ngoại tuyến")}
          </span>
        </div>

        <div className="mt-3 flex items-center gap-3">
          <div className="flex w-24 shrink-0 flex-col gap-2 font-mono text-[11.5px] tabular-nums">
            <div className="flex items-center gap-1 text-sunset-text">
              <ArrowUp className="h-3 w-3 shrink-0" weight="bold" />
              <span className="truncate">{formatSpeed(latest.up)}</span>
            </div>
            <div className="flex items-center gap-1 text-sky-text">
              <ArrowDown className="h-3 w-3 shrink-0" weight="bold" />
              <span className="truncate">{formatSpeed(latest.down)}</span>
            </div>
          </div>

          <svg
            data-testid="health-network-sparkline"
            viewBox={`0 0 ${CHART_W} ${CHART_H}`}
            preserveAspectRatio="none"
            className="h-[74px] min-w-0 flex-1 overflow-visible rounded-lg border border-border-subtle/70 bg-recessed/60"
            role="img"
            aria-label="Real-time network upload and download throughput graph"
          >
            <defs>
              <linearGradient
                id="kestrel-net-down-grad"
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop
                  offset="0%"
                  stopColor="var(--sky-accent)"
                  stopOpacity="0.28"
                />
                <stop
                  offset="100%"
                  stopColor="var(--sky-accent)"
                  stopOpacity="0.02"
                />
              </linearGradient>
            </defs>
            {/* Subtle horizontal reference grid lines */}
            <line
              x1="0"
              y1={CHART_H * 0.33}
              x2={CHART_W}
              y2={CHART_H * 0.33}
              stroke="var(--border-subtle)"
              strokeDasharray="2 3"
              strokeWidth="0.75"
            />
            <line
              x1="0"
              y1={CHART_H * 0.66}
              x2={CHART_W}
              y2={CHART_H * 0.66}
              stroke="var(--border-subtle)"
              strokeDasharray="2 3"
              strokeWidth="0.75"
            />
            {downArea && (
              <path d={downArea} fill="url(#kestrel-net-down-grad)" />
            )}
            {downLine && (
              <path
                d={downLine}
                fill="none"
                stroke="var(--sky-accent)"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {upLine && (
              <path
                d={upLine}
                fill="none"
                stroke="var(--sunset-accent)"
                strokeWidth="1.3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
          </svg>
        </div>
      </div>

      {/* Right: Adapter Diagnostics */}
      <div className="rounded-xl border border-border-subtle bg-panel p-3.5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-ink">
            {tx("Network status", "Trạng thái mạng")}
          </span>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-status-ready">
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${
                network.connected ? "bg-status-ready-dot" : "bg-status-error"
              }`}
            />
            <span>
              {network.connected
                ? tx("Connected", "Đã kết nối")
                : tx("Disconnected", "Mất kết nối")}
            </span>
          </span>
        </div>

        <dl className="space-y-1 text-[11.5px]">
          {rows.map((row) => (
            <div
              key={row.label}
              className="flex items-center justify-between gap-3"
            >
              <dt className="shrink-0 text-ink-muted">{row.label}:</dt>
              <dd className="flex min-w-0 items-center gap-1.5 truncate font-mono text-ink-secondary tabular-nums">
                <span className="truncate" title={row.value}>
                  {row.value}
                </span>
                {row.copyable && (
                  <button
                    type="button"
                    onClick={handleCopyIpv4}
                    aria-label="Copy IPv4 address"
                    title={tx("Copy IPv4 address", "Sao chép địa chỉ IPv4")}
                    className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-ink-muted transition-colors hover:bg-subtle-hover hover:text-ink"
                  >
                    {copiedIp ? (
                      <Check className="h-3 w-3 text-status-ready" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </button>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
