"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GraphNode } from "@/lib/types";
import { NODE_COLORS } from "./GraphFilterBar";
import { RefreshCw, RotateCcw, Sparkles } from "lucide-react";

type Severity = "critical" | "high" | "medium" | "low";

interface InsightCard {
  title: string;
  severity: Severity;
  badge: string;
  headline: string;
  bullets: string[];
}

interface InsightsResponse {
  scope: "portfolio" | "node";
  focusNode: { id: string; label: string; name: string } | null;
  inboundCount: number;
  outboundCount: number;
  engine: string;
  model: string;
  latencyMs: number;
  summary: string;
  cards: {
    modernization_priority: InsightCard;
    tech_obsolescence: InsightCard;
    cost_optimization: InsightCard;
    dependency_hotspots: InsightCard;
  };
}

interface IntelligentInsightsPanelProps {
  selectedNode: GraphNode | null;
  onClearSelection: () => void;
}

const SEVERITY_BADGE_STYLES: Record<Severity, string> = {
  critical: "border-red-200 bg-red-50 text-red-700",
  high: "border-amber-200 bg-amber-50 text-amber-700",
  medium: "border-blue-200 bg-blue-50 text-blue-700",
  low: "border-emerald-200 bg-emerald-50 text-emerald-700",
};

const SKELETON_SECTIONS = [
  { title: "Modernization Priority", lines: ["w-3/4", "w-full", "w-5/6"] },
  { title: "Tech Obsolescence Risk", lines: ["w-2/3", "w-full", "w-4/5"] },
  { title: "Cost Optimization", lines: ["w-4/5", "w-5/6"] },
  { title: "Dependency Hotspots", lines: ["w-3/5", "w-full", "w-2/3"] },
];

export function IntelligentInsightsPanel({
  selectedNode,
  onClearSelection,
}: IntelligentInsightsPanelProps) {
  const [insights, setInsights] = useState<InsightsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const fetchInsights = useCallback(async (nodeId: string | null) => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/insights", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ node_id: nodeId }),
      });
      const data = (await res.json()) as InsightsResponse & { error?: string; detail?: string };
      if (seq !== requestSeqRef.current) return;

      if (!res.ok || !data.cards) {
        setError(data.error || data.detail || "Unable to load live insights.");
        return;
      }
      setInsights(data);
    } catch {
      if (seq === requestSeqRef.current) {
        setError("Backend unreachable on port 8000.");
      }
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void fetchInsights(selectedNode?.id ?? null);
  }, [selectedNode?.id, fetchInsights]);

  const orderedCards = insights
    ? [
        insights.cards.modernization_priority,
        insights.cards.tech_obsolescence,
        insights.cards.cost_optimization,
        insights.cards.dependency_hotspots,
      ]
    : [];

  const isAiEngine = insights?.engine?.startsWith("llm-");

  return (
    <aside
      aria-label="Intelligent Insights"
      className="flex h-full flex-col rounded-xl border border-zinc-200/90 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-zinc-200 px-4 py-3.5">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-zinc-600" />
          <h2 className="text-sm font-semibold tracking-tight text-zinc-900">
            Intelligent Insights
          </h2>
        </div>

        <div className="flex items-center gap-1.5">
          <span
            className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
              isAiEngine
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-zinc-200 bg-zinc-50 text-zinc-600"
            }`}
          >
            {loading
              ? "Analyzing..."
              : isAiEngine
                ? `AI · ${insights?.model}`
                : "Live Graph"}
          </span>
          <button
            type="button"
            onClick={() => void fetchInsights(selectedNode?.id ?? null)}
            disabled={loading}
            title="Refresh live insights"
            className="rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Selected Node Focus Pill */}
      {selectedNode ? (
        <div className="flex items-center justify-between gap-2 border-b border-zinc-100 bg-zinc-50/80 px-4 py-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: NODE_COLORS[selectedNode.label] }}
              />
              {selectedNode.label} Focus
              {insights?.scope === "node" && !loading && (
                <span className="font-normal normal-case text-zinc-400">
                  ({insights.inboundCount} in · {insights.outboundCount} out)
                </span>
              )}
            </div>
            <p className="truncate text-xs font-medium text-zinc-900">
              {selectedNode.name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClearSelection}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-1 text-[11px] font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
          >
            <RotateCcw className="h-3 w-3" />
            Portfolio
          </button>
        </div>
      ) : (
        <div className="border-b border-zinc-100 bg-zinc-50/50 px-4 py-2 text-[11px] text-zinc-500">
          Traversing full Neo4j graph · Click any node to focus inbound/outbound risk
        </div>
      )}

      {/* Body */}
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {loading ? (
          SKELETON_SECTIONS.map((section) => (
            <div
              key={section.title}
              className="rounded-lg border border-zinc-100 bg-zinc-50/70 p-3.5"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-zinc-500">
                  {section.title}
                </span>
                <span className="h-4 w-14 animate-pulse rounded-full bg-zinc-200/80" />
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
          ))
        ) : error ? (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
            <p className="font-medium">Insights unavailable</p>
            <p className="mt-1 text-red-600">{error}</p>
          </div>
        ) : (
          <>
            {insights?.summary && (
              <p className="rounded-lg border border-zinc-200/70 bg-zinc-50/70 px-3 py-2.5 text-xs leading-relaxed text-zinc-700">
                {insights.summary}
              </p>
            )}

            {orderedCards.map((card) => (
              <div
                key={card.title}
                className="rounded-lg border border-zinc-200/80 bg-white p-3.5 transition-colors hover:border-zinc-300"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-800">
                    {card.title}
                  </span>
                  <span
                    className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                      SEVERITY_BADGE_STYLES[card.severity] ?? SEVERITY_BADGE_STYLES.medium
                    }`}
                  >
                    {card.badge}
                  </span>
                </div>

                <p className="mt-1.5 text-xs font-medium text-zinc-900">
                  {card.headline}
                </p>

                <ul className="mt-2 space-y-1">
                  {card.bullets.map((bullet, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-1.5 text-[11px] leading-snug text-zinc-600"
                    >
                      <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-zinc-400" />
                      <span>{bullet}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </>
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between border-t border-zinc-100 px-4 py-2.5 text-[11px] text-zinc-400">
        <span>
          {insights
            ? `${insights.scope === "node" ? "Node subgraph" : "Portfolio"} · ${insights.latencyMs} ms`
            : "Live Neo4j analysis"}
        </span>
        {!isAiEngine && !loading && (
          <span className="text-zinc-500">Set LLM in top bar for AI synthesis</span>
        )}
      </div>
    </aside>
  );
}
