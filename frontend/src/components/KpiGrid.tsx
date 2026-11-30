import type { KpiMetrics } from "@/lib/types";
import {
  Boxes,
  DollarSign,
  Wrench,
  AlertTriangle,
  GitBranch,
  Cpu,
} from "lucide-react";

interface KpiGridProps {
  kpis: KpiMetrics;
}

function formatNumber(value: number): string {
  return value.toLocaleString("en-US");
}

function formatCompactCurrency(amount: number): string {
  if (amount >= 1_000_000) {
    return `$${(amount / 1_000_000).toFixed(2)}M`;
  }
  if (amount >= 1_000) {
    return `$${(amount / 1_000).toFixed(0)}K`;
  }
  return `$${formatNumber(amount)}`;
}

export function KpiGrid({ kpis }: KpiGridProps) {
  const tiles = [
    {
      label: "Applications",
      value: formatNumber(kpis.totalApplications),
      sub: "Active portfolio",
      icon: Boxes,
    },
    {
      label: "Annual IT Spend",
      value: formatCompactCurrency(kpis.totalAnnualSpend),
      sub: "Licenses & shared",
      icon: DollarSign,
    },
    {
      label: "Tech Debt Hours",
      value: formatNumber(kpis.totalTechDebtHours),
      sub: `${kpis.avgDebtRatio}% avg ratio`,
      icon: Wrench,
    },
    {
      label: "Incidents",
      value: formatNumber(kpis.totalIncidents),
      sub: `${kpis.criticalIncidents} critical`,
      icon: AlertTriangle,
    },
    {
      label: "Dependencies",
      value: formatNumber(kpis.totalDependencies),
      sub: `${kpis.criticalDependencies} critical`,
      icon: GitBranch,
    },
    {
      label: "Technologies",
      value: formatNumber(kpis.totalTechnologies),
      sub: `${kpis.outOfSupportTech} EOS / expiring`,
      icon: Cpu,
    },
  ];

  return (
    <section
      aria-label="Key Performance Indicators"
      className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6"
    >
      {tiles.map((tile) => {
        const Icon = tile.icon;
        return (
          <div
            key={tile.label}
            className="rounded-xl border border-zinc-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors hover:border-zinc-300"
          >
            <div className="flex items-center justify-between text-zinc-500">
              <span className="text-xs font-medium tracking-tight">
                {tile.label}
              </span>
              <Icon className="h-3.5 w-3.5 text-zinc-400" />
            </div>
            <div className="mt-2 text-2xl font-semibold tracking-tight text-zinc-900 tabular-nums">
              {tile.value}
            </div>
            <div className="mt-1 text-xs text-zinc-500">{tile.sub}</div>
          </div>
        );
      })}
    </section>
  );
}
