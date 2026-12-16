import { motion } from "framer-motion";

import { useI18n } from "../../lib/i18n";
import type { HealthProgressEvent, HealthStageId } from "../../lib/tauri";

interface HealthCheckHeroProps {
  mode: "idle" | "scanning";
  progress: HealthProgressEvent | null;
}

interface CalloutConfig {
  id: HealthStageId;
  label: string;
  labelVi: string;
  positionClass: string;
}

const FLOATING_CALLOUTS: CalloutConfig[] = [
  {
    id: "network",
    label: "Network Check",
    labelVi: "Kiểm tra mạng",
    positionClass: "left-3 top-4 sm:left-8 sm:top-5",
  },
  {
    id: "startupApps",
    label: "Startup Apps",
    labelVi: "Khởi động cùng máy",
    positionClass: "left-2 top-1/2 -translate-y-1/2 sm:left-4",
  },
  {
    id: "spaceCleanup",
    label: "Space Cleanup",
    labelVi: "Dọn dẹp ổ đĩa",
    positionClass: "bottom-4 left-3 sm:bottom-5 sm:left-8",
  },
  {
    id: "security",
    label: "Windows Security",
    labelVi: "Bảo mật Windows",
    positionClass: "right-3 top-4 sm:right-8 sm:top-5",
  },
  {
    id: "brokenShortcuts",
    label: "Broken Shortcuts",
    labelVi: "Lối tắt hỏng",
    positionClass: "bottom-4 right-3 sm:bottom-5 sm:right-8",
  },
];

export function HealthCheckHero({ mode, progress }: HealthCheckHeroProps) {
  const { tx } = useI18n();
  const isScanning = mode === "scanning";
  const currentStage = progress?.currentStage ?? null;
  const completedSet = new Set(progress?.completedStages ?? []);

  const isNodeActive = (stage: HealthStageId) =>
    isScanning && currentStage === stage;
  const isNodeDone = (stage: HealthStageId) => completedSet.has(stage);

  return (
    <div
      data-testid="health-check-hero"
      className="relative flex h-56 w-full items-center justify-center overflow-hidden bg-panel-alt px-4 select-none sm:h-64"
    >
      {/* Subtle radial stage glow behind isometric board */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute h-48 w-80 rounded-full opacity-35 blur-3xl"
        style={{
          background:
            "radial-gradient(circle, var(--accent-sky) 0%, transparent 70%)",
        }}
      />

      {/* Isometric Hardware Diagnostic Platform SVG */}
      <svg
        viewBox="0 0 380 220"
        className="relative z-10 h-44 w-auto max-w-full sm:h-52"
        role="img"
        aria-label="PC hardware diagnostic map"
      >
        <defs>
          <linearGradient id="kestrelIsoBoard" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--surface-panel)" />
            <stop offset="100%" stopColor="var(--surface-recessed)" />
          </linearGradient>
          <linearGradient id="kestrelIsoSky" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--accent-sky)" stopOpacity="0.88" />
            <stop offset="100%" stopColor="var(--accent-sky)" stopOpacity="0.35" />
          </linearGradient>
          <linearGradient id="kestrelScanBeam" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="var(--accent-sky)" stopOpacity="0" />
            <stop offset="50%" stopColor="var(--accent-sky)" stopOpacity="0.55" />
            <stop offset="100%" stopColor="var(--accent-sky)" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Ground shadow diamond */}
        <polygon
          points="190,198 338,124 190,50 42,124"
          fill="var(--border-strong)"
          opacity="0.16"
        />

        {/* Isometric Motherboard Baseplate (3D slab) */}
        <polygon
          points="190,188 330,118 330,126 190,196 50,126 50,118"
          fill="var(--border-subtle)"
        />
        <polygon
          points="190,188 330,118 190,48 50,118"
          fill="url(#kestrelIsoBoard)"
          stroke="var(--border-strong)"
          strokeWidth="1.2"
        />

        {/* Circuit trace bus lines */}
        <g
          stroke="var(--border-strong)"
          strokeWidth="1"
          strokeOpacity="0.55"
          fill="none"
        >
          <path d="M190,94 L132,123" />
          <path d="M190,94 L250,124" />
          <path d="M190,118 L190,148" />
          <path d="M150,86 L124,73" />
          <path d="M230,86 L256,73" />
        </g>

        {/* Node 1: Network Card (Top-Left) */}
        <g>
          <polygon
            points="126,90 154,76 126,62 98,76"
            fill={
              isNodeDone("network")
                ? "var(--status-ready-dot)"
                : isNodeActive("network")
                  ? "var(--accent-sky)"
                  : "var(--surface-recessed)"
            }
            fillOpacity={
              isNodeDone("network") || isNodeActive("network") ? "0.28" : "0.95"
            }
            stroke={
              isNodeDone("network")
                ? "var(--status-ready-dot)"
                : isNodeActive("network")
                  ? "var(--accent-sky)"
                  : "var(--border-strong)"
            }
            strokeWidth="1.3"
          />
          <circle
            cx="126"
            cy="76"
            r="4"
            fill={
              isNodeDone("network")
                ? "var(--status-ready-dot)"
                : isNodeActive("network")
                  ? "var(--accent-sky)"
                  : "var(--ink-muted)"
            }
          />
        </g>

        {/* Node 2: Security Shield Chip (Top-Right) */}
        <g>
          <polygon
            points="254,90 282,76 254,62 226,76"
            fill={
              isNodeDone("security")
                ? "var(--status-ready-dot)"
                : isNodeActive("security")
                  ? "var(--accent-sky)"
                  : "var(--surface-recessed)"
            }
            fillOpacity={
              isNodeDone("security") || isNodeActive("security") ? "0.28" : "0.95"
            }
            stroke={
              isNodeDone("security")
                ? "var(--status-ready-dot)"
                : isNodeActive("security")
                  ? "var(--accent-sky)"
                  : "var(--border-strong)"
            }
            strokeWidth="1.3"
          />
          <rect
            x="249"
            y="71"
            width="10"
            height="10"
            rx="2.5"
            fill={
              isNodeDone("security")
                ? "var(--status-ready-dot)"
                : isNodeActive("security")
                  ? "var(--accent-sky)"
                  : "var(--ink-muted)"
            }
            fillOpacity="0.85"
          />
        </g>

        {/* Node 3: Central CPU / PC Info Die */}
        <g>
          {/* Die riser */}
          <polygon
            points="190,114 224,97 224,104 190,121 156,104 156,97"
            fill="var(--border-strong)"
            opacity="0.45"
          />
          {/* Die top */}
          <polygon
            points="190,114 224,97 190,80 156,97"
            fill="url(#kestrelIsoSky)"
            stroke={
              isNodeActive("pcInfo")
                ? "var(--accent-sky)"
                : "var(--border-strong)"
            }
            strokeWidth="1.4"
          />
          {/* Inner silicon grid */}
          <polygon
            points="190,104 206,96 190,88 174,96"
            fill="var(--surface-panel)"
            fillOpacity="0.72"
          />
        </g>

        {/* Node 4: Startup Apps Bus (Mid-Left) */}
        <g>
          <polygon
            points="116,133 144,119 116,105 88,119"
            fill={
              isNodeDone("startupApps")
                ? "var(--status-ready-dot)"
                : isNodeActive("startupApps")
                  ? "var(--accent-sunset)"
                  : "var(--surface-recessed)"
            }
            fillOpacity={
              isNodeDone("startupApps") || isNodeActive("startupApps")
                ? "0.26"
                : "0.95"
            }
            stroke={
              isNodeDone("startupApps")
                ? "var(--status-ready-dot)"
                : isNodeActive("startupApps")
                  ? "var(--accent-sunset)"
                  : "var(--border-strong)"
            }
            strokeWidth="1.2"
          />
          <circle
            cx="116"
            cy="119"
            r="3.5"
            fill={
              isNodeDone("startupApps")
                ? "var(--status-ready-dot)"
                : isNodeActive("startupApps")
                  ? "var(--accent-sunset)"
                  : "var(--ink-muted)"
            }
          />
        </g>

        {/* Node 5: Broken Shortcuts Module (Mid-Right) */}
        <g>
          <polygon
            points="264,133 292,119 264,105 236,119"
            fill={
              isNodeDone("brokenShortcuts")
                ? "var(--status-ready-dot)"
                : isNodeActive("brokenShortcuts")
                  ? "var(--accent-sky)"
                  : "var(--surface-recessed)"
            }
            fillOpacity={
              isNodeDone("brokenShortcuts") || isNodeActive("brokenShortcuts")
                ? "0.26"
                : "0.95"
            }
            stroke={
              isNodeDone("brokenShortcuts")
                ? "var(--status-ready-dot)"
                : isNodeActive("brokenShortcuts")
                  ? "var(--accent-sky)"
                  : "var(--border-strong)"
            }
            strokeWidth="1.2"
          />
          <circle
            cx="264"
            cy="119"
            r="3.5"
            fill={
              isNodeDone("brokenShortcuts")
                ? "var(--status-ready-dot)"
                : isNodeActive("brokenShortcuts")
                  ? "var(--accent-sky)"
                  : "var(--ink-muted)"
            }
          />
        </g>

        {/* Node 6: Storage SSD Block (Bottom-Center — Space Cleanup) */}
        <g>
          <polygon
            points="190,174 236,151 236,159 190,182 144,159 144,151"
            fill="var(--border-strong)"
            opacity="0.4"
          />
          <polygon
            points="190,174 236,151 190,128 144,151"
            fill={
              isNodeDone("spaceCleanup")
                ? "var(--status-ready-dot)"
                : isNodeActive("spaceCleanup")
                  ? "var(--accent-sky)"
                  : "var(--surface-panel)"
            }
            fillOpacity={
              isNodeDone("spaceCleanup") || isNodeActive("spaceCleanup")
                ? "0.24"
                : "0.98"
            }
            stroke={
              isNodeDone("spaceCleanup")
                ? "var(--status-ready-dot)"
                : isNodeActive("spaceCleanup")
                  ? "var(--accent-sky)"
                  : "var(--border-strong)"
            }
            strokeWidth="1.4"
          />
          {/* Platter / drive ring */}
          <ellipse
            cx="190"
            cy="151"
            rx="16"
            ry="8"
            fill="none"
            stroke={
              isNodeActive("spaceCleanup")
                ? "var(--accent-sky)"
                : "var(--border-strong)"
            }
            strokeWidth="1.2"
          />
        </g>

        {/* Animated Framer Motion scan plane when scanning */}
        {isScanning && (
          <motion.g
            initial={{ x: -115, opacity: 0.7 }}
            animate={{ x: [-115, 115, -115] }}
            transition={{ duration: 2.6, repeat: Infinity, ease: "easeInOut" }}
          >
            <polygon
              points="184,48 198,48 198,196 184,196"
              fill="url(#kestrelScanBeam)"
            />
            <line
              x1="191"
              y1="52"
              x2="191"
              y2="192"
              stroke="var(--accent-sky)"
              strokeWidth="1.5"
              strokeOpacity="0.85"
            />
          </motion.g>
        )}
      </svg>

      {/* Floating PC Manager-style diagnostic callout pills */}
      {FLOATING_CALLOUTS.map((callout) => {
        const active = isNodeActive(callout.id);
        const done = isNodeDone(callout.id);
        const badgeText = progress?.stageBadges[callout.id];

        return (
          <motion.div
            key={callout.id}
            animate={
              active
                ? { scale: 1.03, opacity: 1 }
                : { scale: 1, opacity: isScanning ? (done ? 1 : 0.72) : 0.9 }
            }
            transition={{ duration: 0.2 }}
            className={`pointer-events-none absolute z-20 hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium shadow-xs sm:inline-flex ${
              active
                ? "border-sky-accent bg-panel text-ink"
                : done
                  ? "border-status-ready-dot/45 bg-panel text-ink"
                  : "border-border-subtle bg-panel/90 text-ink-muted"
            } ${callout.positionClass}`}
          >
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                done
                  ? "bg-status-ready-dot"
                  : active
                    ? "animate-pulse bg-sky-accent"
                    : "bg-border-strong"
              }`}
            />
            <span>{tx(callout.label, callout.labelVi)}</span>
            {active && (
              <>
                <span className="text-border-strong">|</span>
                <span className="text-sky-text">
                  {tx("Scanning...", "Đang quét...")}
                </span>
              </>
            )}
            {!active && done && badgeText && (
              <>
                <span className="text-border-strong">|</span>
                <span className="font-mono text-status-ready tabular-nums">
                  {badgeText}
                </span>
              </>
            )}
          </motion.div>
        );
      })}
    </div>
  );
}
