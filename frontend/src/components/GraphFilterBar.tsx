"use client";

import type { GraphNode, NodeLabel, RelType } from "@/lib/types";
import { RotateCcw, Search } from "lucide-react";

export const NODE_COLORS: Record<NodeLabel, string> = {
  Application: "#18181b",
  BusinessCapability: "#2563eb",
  Technology: "#0d9488",
  TechnicalDebt: "#d97706",
  Incident: "#dc2626",
  Team: "#7c3aed",
  CostItem: "#059669",
  Repository: "#64748b",
};

interface GraphFilterBarProps {
  search: string;
  onSearchChange: (value: string) => void;
  focusAppId: string;
  onFocusAppChange: (appId: string) => void;
  applications: GraphNode[];
  activeNodeLabels: Set<NodeLabel>;
  availableNodeLabels: NodeLabel[];
  onToggleNodeLabel: (label: NodeLabel) => void;
  activeRelTypes: Set<RelType>;
  availableRelTypes: RelType[];
  onToggleRelType: (relType: RelType) => void;
  onReset: () => void;
  hasActiveFilters: boolean;
}

export function GraphFilterBar({
  search,
  onSearchChange,
  focusAppId,
  onFocusAppChange,
  applications,
  activeNodeLabels,
  availableNodeLabels,
  onToggleNodeLabel,
  activeRelTypes,
  availableRelTypes,
  onToggleRelType,
  onReset,
  hasActiveFilters,
}: GraphFilterBarProps) {
  return (
    <div className="space-y-2.5 border-b border-zinc-200 bg-zinc-50/70 px-4 py-3">
      {/* Row 1: Search, App Focus, Reset */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Filter nodes by name or ID..."
            className="h-8 w-full rounded-lg border border-zinc-200 bg-white pl-8 pr-3 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none"
          />
        </div>

        <select
          aria-label="Focus on application"
          value={focusAppId}
          onChange={(e) => onFocusAppChange(e.target.value)}
          className="h-8 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs text-zinc-700 focus:border-zinc-400 focus:outline-none"
        >
          <option value="">All Applications (Full Graph)</option>
          {applications
            .slice()
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((app) => (
              <option key={app.id} value={app.id}>
                {app.name} ({String(app.properties.appId ?? app.id)})
              </option>
            ))}
        </select>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={onReset}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900"
          >
            <RotateCcw className="h-3 w-3" />
            Reset
          </button>
        )}
      </div>

      {/* Row 2: Node Labels & Relationship Types */}
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] font-medium uppercase tracking-wider text-zinc-400">
            Nodes
          </span>
          {availableNodeLabels.map((label) => {
            const active = activeNodeLabels.has(label);
            return (
              <button
                key={label}
                type="button"
                onClick={() => onToggleNodeLabel(label)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-all ${
                  active
                    ? "border-zinc-300 bg-white text-zinc-800 shadow-[0_1px_1px_rgba(0,0,0,0.03)]"
                    : "border-transparent bg-zinc-200/50 text-zinc-400 hover:text-zinc-600"
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full transition-opacity"
                  style={{
                    backgroundColor: NODE_COLORS[label],
                    opacity: active ? 1 : 0.3,
                  }}
                />
                {label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] font-medium uppercase tracking-wider text-zinc-400">
            Edges
          </span>
          {availableRelTypes.map((relType) => {
            const active = activeRelTypes.has(relType);
            return (
              <button
                key={relType}
                type="button"
                onClick={() => onToggleRelType(relType)}
                className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium transition-all ${
                  active
                    ? "border-zinc-300 bg-white text-zinc-700"
                    : "border-transparent bg-zinc-200/50 text-zinc-400 hover:text-zinc-600"
                }`}
              >
                {relType}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
