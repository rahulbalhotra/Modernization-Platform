"use client";

import { useMemo, useState } from "react";
import type { GraphNode, GraphPayload, NodeLabel, RelType } from "@/lib/types";
import { KpiGrid } from "./KpiGrid";
import { GraphFilterBar } from "./GraphFilterBar";
import { GraphCanvas } from "./GraphCanvas";
import { IntelligentInsightsPanel } from "./IntelligentInsightsPanel";
import { Eye, EyeOff, Network } from "lucide-react";

interface DashboardClientProps {
  data: GraphPayload;
}

export function DashboardClient({ data }: DashboardClientProps) {
  const [showGraph, setShowGraph] = useState(true);
  const [search, setSearch] = useState("");
  const [focusAppId, setFocusAppId] = useState("");
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);

  const availableNodeLabels = useMemo(() => {
    const present = new Set<NodeLabel>();
    for (const n of data.nodes) present.add(n.label);
    return Array.from(present);
  }, [data.nodes]);

  const availableRelTypes = useMemo(() => {
    const present = new Set<RelType>();
    for (const e of data.edges) present.add(e.type);
    return Array.from(present);
  }, [data.edges]);

  const [activeNodeLabels, setActiveNodeLabels] = useState<Set<NodeLabel>>(
    () => new Set(availableNodeLabels)
  );
  const [activeRelTypes, setActiveRelTypes] = useState<Set<RelType>>(
    () => new Set(availableRelTypes)
  );

  const applications = useMemo(
    () => data.nodes.filter((n) => n.label === "Application"),
    [data.nodes]
  );

  const { filteredNodes, filteredEdges } = useMemo(() => {
    // 1. Optional 1-hop neighborhood slice around a selected Application
    let focusSet: Set<string> | null = null;
    if (focusAppId) {
      focusSet = new Set<string>([focusAppId]);
      for (const e of data.edges) {
        if (!activeRelTypes.has(e.type)) continue;
        if (e.source === focusAppId) focusSet.add(e.target);
        if (e.target === focusAppId) focusSet.add(e.source);
      }
    }

    const q = search.trim().toLowerCase();

    // 2. Filter nodes by label, focus neighborhood, and search
    const candidateNodes = data.nodes.filter((n) => {
      if (!activeNodeLabels.has(n.label)) return false;
      if (focusSet && !focusSet.has(n.id)) return false;
      if (!q) return true;
      const matchName = n.name.toLowerCase().includes(q);
      const matchId = n.id.toLowerCase().includes(q);
      return matchName || matchId;
    });

    // When searching without an app focus, keep direct 1-hop neighbors of search matches visible for context
    const visibleNodeIds = new Set(candidateNodes.map((n) => n.id));
    if (q && !focusAppId) {
      for (const e of data.edges) {
        if (!activeRelTypes.has(e.type)) continue;
        if (visibleNodeIds.has(e.source)) visibleNodeIds.add(e.target);
        if (visibleNodeIds.has(e.target)) visibleNodeIds.add(e.source);
      }
    }

    const finalNodes = data.nodes.filter(
      (n) => visibleNodeIds.has(n.id) && activeNodeLabels.has(n.label)
    );
    const finalNodeIdSet = new Set(finalNodes.map((n) => n.id));

    const finalEdges = data.edges.filter(
      (e) =>
        activeRelTypes.has(e.type) &&
        finalNodeIdSet.has(e.source) &&
        finalNodeIdSet.has(e.target)
    );

    return { filteredNodes: finalNodes, filteredEdges: finalEdges };
  }, [data.nodes, data.edges, activeNodeLabels, activeRelTypes, focusAppId, search]);

  const toggleNodeLabel = (label: NodeLabel) => {
    setActiveNodeLabels((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  };

  const toggleRelType = (relType: RelType) => {
    setActiveRelTypes((prev) => {
      const next = new Set(prev);
      if (next.has(relType)) next.delete(relType);
      else next.add(relType);
      return next;
    });
  };

  const resetFilters = () => {
    setSearch("");
    setFocusAppId("");
    setActiveNodeLabels(new Set(availableNodeLabels));
    setActiveRelTypes(new Set(availableRelTypes));
  };

  const hasActiveFilters =
    search.trim() !== "" ||
    focusAppId !== "" ||
    activeNodeLabels.size !== availableNodeLabels.length ||
    activeRelTypes.size !== availableRelTypes.length;

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 px-4 py-6 sm:px-6">
      {/* KPI Tiles */}
      <KpiGrid kpis={data.kpis} />

      {/* Main Split: Graph Window (Left) + Intelligent Insights Skeleton (Right) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section className="lg:col-span-8 xl:col-span-9">
          <div className="overflow-hidden rounded-xl border border-zinc-200/90 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            {/* Graph Window Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3">
              <div className="flex items-center gap-2.5">
                <Network className="h-4 w-4 text-zinc-500" />
                <h2 className="text-sm font-semibold tracking-tight text-zinc-900">
                  Architecture Graph
                </h2>
                <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600 tabular-nums">
                  {filteredNodes.length} nodes · {filteredEdges.length} edges
                </span>
              </div>

              <button
                type="button"
                onClick={() => setShowGraph((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 hover:text-zinc-900"
              >
                {showGraph ? (
                  <>
                    <EyeOff className="h-3.5 w-3.5 text-zinc-500" />
                    Hide Graph
                  </>
                ) : (
                  <>
                    <Eye className="h-3.5 w-3.5 text-zinc-500" />
                    Show Graph
                  </>
                )}
              </button>
            </div>

            {/* Graph Filter Controls & Canvas */}
            {showGraph ? (
              <>
                <GraphFilterBar
                  search={search}
                  onSearchChange={setSearch}
                  focusAppId={focusAppId}
                  onFocusAppChange={setFocusAppId}
                  applications={applications}
                  activeNodeLabels={activeNodeLabels}
                  availableNodeLabels={availableNodeLabels}
                  onToggleNodeLabel={toggleNodeLabel}
                  activeRelTypes={activeRelTypes}
                  availableRelTypes={availableRelTypes}
                  onToggleRelType={toggleRelType}
                  onReset={resetFilters}
                  hasActiveFilters={hasActiveFilters}
                />
                <GraphCanvas
                  nodes={filteredNodes}
                  edges={filteredEdges}
                  selectedNodeId={selectedNode?.id ?? null}
                  onSelectNode={setSelectedNode}
                />
              </>
            ) : (
              <div className="flex h-48 flex-col items-center justify-center gap-2 bg-zinc-50/40 px-4 text-center">
                <p className="text-sm font-medium text-zinc-600">
                  Graph view is collapsed
                </p>
                <p className="text-xs text-zinc-400">
                  Click &ldquo;Show Graph&rdquo; above to explore nodes, relationships, and filters.
                </p>
              </div>
            )}
          </div>
        </section>

        {/* Right Side: Live Intelligent Insights */}
        <div className="lg:col-span-4 xl:col-span-3">
          <IntelligentInsightsPanel
            selectedNode={selectedNode}
            onClearSelection={() => setSelectedNode(null)}
          />
        </div>
      </div>
    </div>
  );
}
