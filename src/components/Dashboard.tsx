import {
  Cpu,
  Download,
  Link2,
  PackageX,
  Search,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useState } from "react";

import {
  getSystemStatus,
  onDashboardNavigate,
  type DashboardTab,
  type SystemStatus,
} from "../lib/tauri";
import { KestrelMark } from "./KestrelMark";

interface DashboardProps {
  initialTab: DashboardTab;
}

export function Dashboard({ initialTab }: DashboardProps) {
  const [activeTab, setActiveTab] = useState<DashboardTab>(initialTab);
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [urlDraft, setUrlDraft] = useState("");
  const [searchDraft, setSearchDraft] = useState("");

  useEffect(() => {
    let mounted = true;
    void getSystemStatus().then((next) => {
      if (mounted) {
        setStatus(next);
      }
    });

    let unlisten: (() => void) | null = null;
    void onDashboardNavigate((nextTab) => {
      if (mounted) {
        setActiveTab(nextTab);
      }
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      mounted = false;
      if (unlisten) {
        unlisten();
      }
    };
  }, []);

  return (
    <div className="flex h-full w-full bg-[#0b0d11] text-zinc-100">
      {/* Navigation rail */}
      <aside className="flex w-60 shrink-0 flex-col justify-between border-r border-white/[0.07] bg-[#0f1218] p-4">
        <div>
          <div className="flex items-center gap-2.5 px-2 pb-6 pt-1">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-[#171b24]">
              <KestrelMark className="h-4 w-4 text-zinc-100" />
            </div>
            <div>
              <h1 className="text-[15px] font-semibold tracking-tight text-zinc-50">
                Kestrel
              </h1>
              <p className="text-[11px] text-zinc-400">Desktop Utility</p>
            </div>
          </div>

          <nav aria-label="Dashboard sections" className="space-y-1">
            <button
              type="button"
              onClick={() => setActiveTab("downloads")}
              aria-current={activeTab === "downloads" ? "page" : undefined}
              className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[13.5px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 ${
                activeTab === "downloads"
                  ? "bg-amber-400/14 text-amber-200"
                  : "text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-100"
              }`}
            >
              <Download className="h-4 w-4 shrink-0" />
              <span>Downloads</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("uninstaller")}
              aria-current={activeTab === "uninstaller" ? "page" : undefined}
              className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[13.5px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
                activeTab === "uninstaller"
                  ? "bg-sky-400/14 text-sky-200"
                  : "text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-100"
              }`}
            >
              <PackageX className="h-4 w-4 shrink-0" />
              <span>Uninstaller</span>
            </button>
          </nav>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3 text-[11.5px] leading-relaxed text-zinc-400">
          <div className="mb-1.5 flex items-center gap-1.5 font-medium text-zinc-200">
            <Cpu className="h-3.5 w-3.5 text-emerald-400" />
            <span>Lazy WebView</span>
          </div>
          <p>
            Closing this window destroys its WebView process and returns memory
            while Kestrel stays ready in the system tray.
          </p>
          <div className="mt-2.5 flex items-center justify-between border-t border-white/[0.06] pt-2 text-[11px] text-zinc-500">
            <span>{status?.platform ?? "initializing"}</span>
            <span className="tabular-nums">v{status?.appVersion ?? "0.1.0"}</span>
          </div>
        </div>
      </aside>

      {/* Active workspace */}
      <main className="flex min-w-0 flex-1 flex-col overflow-y-auto px-8 py-7">
        {activeTab === "downloads" ? (
          <section aria-labelledby="downloads-heading" className="mx-auto flex w-full max-w-3xl flex-1 flex-col">
            <header className="mb-6">
              <h2
                id="downloads-heading"
                className="text-xl font-semibold tracking-tight text-zinc-50"
              >
                Downloads
              </h2>
              <p className="mt-1 text-sm text-zinc-400">
                High-throughput multi-segment transfer queue. Paste a link below
                once the Phase 2 transfer engine is connected.
              </p>
            </header>

            <form
              onSubmit={(event) => event.preventDefault()}
              className="mb-6 flex items-center gap-2 rounded-2xl border border-white/[0.08] bg-[#12161e] p-2"
            >
              <Link2 className="ml-2 h-4 w-4 shrink-0 text-zinc-500" />
              <input
                type="url"
                value={urlDraft}
                onChange={(event) => setUrlDraft(event.target.value)}
                placeholder="https://example.com/archive.zip"
                aria-label="Download URL"
                className="min-w-0 flex-1 bg-transparent px-2 py-1.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled
                title="Transfer engine arrives in Phase 2"
                className="rounded-xl bg-amber-400/20 px-4 py-1.5 text-xs font-semibold text-amber-200/70 opacity-75"
              >
                Add transfer
              </button>
            </form>

            <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.09] bg-[#10131a]/60 px-6 py-12 text-center">
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-400/12 text-amber-300">
                <Download className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-semibold text-zinc-100">
                No active transfers
              </h3>
              <p className="mt-1 max-w-md text-xs leading-relaxed text-zinc-400">
                Active downloads will stream progress directly into the Dynamic
                Island pill so you can monitor speeds without keeping the
                Dashboard open.
              </p>
            </div>
          </section>
        ) : (
          <section aria-labelledby="uninstaller-heading" className="mx-auto flex w-full max-w-3xl flex-1 flex-col">
            <header className="mb-6">
              <h2
                id="uninstaller-heading"
                className="text-xl font-semibold tracking-tight text-zinc-50"
              >
                Deep Uninstaller
              </h2>
              <p className="mt-1 text-sm text-zinc-400">
                Inspect installed Windows applications and review leftover
                directories and registry entries before confirming removal.
              </p>
            </header>

            <div className="mb-5 flex items-start gap-3 rounded-2xl border border-emerald-400/20 bg-emerald-400/[0.06] px-4 py-3 text-xs leading-relaxed text-emerald-100/90">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <p>
                Protected paths (<code className="text-emerald-200">C:\Windows</code>,{" "}
                <code className="text-emerald-200">System32</code>,{" "}
                <code className="text-emerald-200">WinSxS</code>, shared{" "}
                <code className="text-emerald-200">Common Files</code>) and core
                Microsoft registry hives are hard-blocked. Nothing is ever
                deleted without explicit confirmation.
              </p>
            </div>

            <div className="mb-6 flex items-center gap-2 rounded-2xl border border-white/[0.08] bg-[#12161e] px-3 py-2">
              <Search className="h-4 w-4 shrink-0 text-zinc-500" />
              <input
                type="search"
                value={searchDraft}
                onChange={(event) => setSearchDraft(event.target.value)}
                placeholder="Filter installed applications..."
                aria-label="Filter installed applications"
                className="min-w-0 flex-1 bg-transparent py-1 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
              />
            </div>

            <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.09] bg-[#10131a]/60 px-6 py-12 text-center">
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-sky-400/12 text-sky-300">
                <PackageX className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-semibold text-zinc-100">
                Application index ready for Phase 3
              </h3>
              <p className="mt-1 max-w-md text-xs leading-relaxed text-zinc-400">
                Installed Windows software, restore-point creation, and
                post-uninstall leftover inspection will populate this list once
                the Phase 3 scanner is enabled.
              </p>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
