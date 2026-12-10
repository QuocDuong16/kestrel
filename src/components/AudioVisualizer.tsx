interface AudioVisualizerProps {
  playing: boolean;
  size?: "compact" | "expanded";
}

const BARS = [
  { animClass: "kestrel-eq-1", gradient: "from-[#2563eb] via-[#3b82f6] to-[#60a5fa]" },
  { animClass: "kestrel-eq-2", gradient: "from-[#2563eb] via-[#3b82f6] to-[#34d399]" },
  { animClass: "kestrel-eq-3", gradient: "from-[#3b82f6] via-[#60a5fa] to-[#34d399]" },
  { animClass: "kestrel-eq-4", gradient: "from-[#2563eb] via-[#3b82f6] to-[#34d399]" },
  { animClass: "kestrel-eq-5", gradient: "from-[#2563eb] via-[#3b82f6] to-[#60a5fa]" },
] as const;

export function AudioVisualizer({
  playing,
  size = "compact",
}: AudioVisualizerProps) {
  const heightClass = size === "expanded" ? "h-4" : "h-3.5";
  const widthClass = size === "expanded" ? "w-[3px]" : "w-[2.5px]";

  return (
    <div
      data-testid="island-audio-visualizer"
      data-playing={playing ? "true" : "false"}
      aria-hidden="true"
      className={`flex shrink-0 items-end gap-[2.5px] ${heightClass}`}
    >
      {BARS.map((bar) => (
        <span
          key={bar.animClass}
          className={`kestrel-eq-bar h-full rounded-full bg-gradient-to-t ${widthClass} ${bar.gradient} ${
            playing ? bar.animClass : "kestrel-eq-bar-paused"
          }`}
        />
      ))}
    </div>
  );
}
