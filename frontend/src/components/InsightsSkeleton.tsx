import { Sparkles } from "lucide-react";

const SKELETON_SECTIONS = [
  {
    title: "Modernization Priority",
    lines: ["w-3/4", "w-full", "w-5/6"],
  },
  {
    title: "Tech Obsolescence Risk",
    lines: ["w-2/3", "w-full", "w-4/5"],
  },
  {
    title: "Cost Optimization",
    lines: ["w-4/5", "w-5/6"],
  },
  {
    title: "Dependency Hotspots",
    lines: ["w-3/5", "w-full", "w-2/3"],
  },
];

export function InsightsSkeleton() {
  return (
    <aside
      aria-label="Intelligent Insights"
      className="flex h-full flex-col rounded-xl border border-zinc-200/90 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
    >
      <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3.5">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-zinc-500" />
          <h2 className="text-sm font-semibold tracking-tight text-zinc-900">
            Intelligent Insights
          </h2>
        </div>
        <span className="rounded-full border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11px] font-medium text-zinc-500">
          Coming Soon
        </span>
      </div>

      <div className="flex-1 space-y-3.5 p-4">
        {SKELETON_SECTIONS.map((section) => (
          <div
            key={section.title}
            className="rounded-lg border border-zinc-100 bg-zinc-50/70 p-3.5"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-500">
                {section.title}
              </span>
              <span className="h-4 w-12 animate-pulse rounded-full bg-zinc-200/80" />
            </div>
            <div className="mt-3 space-y-2">
              {section.lines.map((widthClass, idx) => (
                <div
                  key={idx}
                  className={`h-2.5 ${widthClass} animate-pulse rounded bg-zinc-200/80`}
                />
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="border-t border-zinc-100 px-4 py-3">
        <p className="text-xs text-zinc-400">
          AI-driven graph recommendations and cross-entity risk signals will appear here.
        </p>
      </div>
    </aside>
  );
}
