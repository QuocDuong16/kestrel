interface AudioVisualizerProps {
  playing: boolean;
  size?: "compact" | "expanded";
}

const BARS = [
  { animClass: "kestrel-eq-1", gradient: "from-[#8DB9F0] via-[#B8D3F7] to-[#E9E8F8]" },
  { animClass: "kestrel-eq-2", gradient: "from-[#8DB9F0] via-[#E9E8F8] to-[#F5B69E]" },
  { animClass: "kestrel-eq-3", gradient: "from-[#A9CCF5] via-[#E9E8F8] to-[#F5B69E]" },
  { animClass: "kestrel-eq-4", gradient: "from-[#8DB9F0] via-[#E9E8F8] to-[#F5B69E]" },
  { animClass: "kestrel-eq-5", gradient: "from-[#8DB9F0] via-[#B8D3F7] to-[#E9E8F8]" },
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
      className={`flex shrink-0 items-center gap-[2.5px] ${heightClass} ${
        playing ? "kestrel-eq-glow" : ""
      }`}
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
