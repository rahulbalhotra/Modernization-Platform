"use client";

import { useEffect, useRef, useState } from "react";
import type { GraphEdge, GraphNode } from "@/lib/types";
import { NODE_COLORS } from "./GraphFilterBar";
import { Maximize2, Minus, Plus, X } from "lucide-react";

interface GraphCanvasProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  selectedNodeId?: string | null;
  onSelectNode?: (node: GraphNode | null) => void;
}

interface SimNode extends GraphNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
}

export function GraphCanvas({
  nodes,
  edges,
  selectedNodeId,
  onSelectNode,
}: GraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const simNodesRef = useRef<SimNode[]>([]);
  const nodeMapRef = useRef<Map<string, SimNode>>(new Map());
  const transformRef = useRef({ x: 0, y: 0, scale: 1 });
  const dragRef = useRef<{
    type: "pan" | "node" | null;
    node: SimNode | null;
    startX: number;
    startY: number;
    moved: boolean;
  }>({ type: null, node: null, startX: 0, startY: 0, moved: false });

  const hoveredIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);

  // Sync graph data into simulation state
  useEffect(() => {
    const prevMap = nodeMapRef.current;
    const width = containerRef.current?.clientWidth || 720;
    const height = containerRef.current?.clientHeight || 520;
    const cx = width / 2;
    const cy = height / 2;

    const nextNodes: SimNode[] = nodes.map((n, idx) => {
      const existing = prevMap.get(n.id);
      const angle = (idx / Math.max(1, nodes.length)) * Math.PI * 2;
      const spread = n.label === "Application" ? 130 : 240;
      return {
        ...n,
        x: existing ? existing.x : cx + Math.cos(angle) * spread + (Math.random() - 0.5) * 30,
        y: existing ? existing.y : cy + Math.sin(angle) * spread + (Math.random() - 0.5) * 30,
        vx: existing ? existing.vx : 0,
        vy: existing ? existing.vy : 0,
        radius: n.label === "Application" ? 11 : 7,
      };
    });

    simNodesRef.current = nextNodes;
    nodeMapRef.current = new Map(nextNodes.map((n) => [n.id, n]));

    if (selectedIdRef.current && !nodeMapRef.current.has(selectedIdRef.current)) {
      selectedIdRef.current = null;
      setSelectedNode(null);
      onSelectNode?.(null);
    }
  }, [nodes, onSelectNode]);

  useEffect(() => {
    if (selectedNodeId === undefined) return;
    selectedIdRef.current = selectedNodeId;
    setSelectedNode(selectedNodeId ? nodeMapRef.current.get(selectedNodeId) ?? null : null);
  }, [selectedNodeId]);

  // Animation & ResizeObserver loop
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    let animId = 0;
    let width = container.clientWidth || 720;
    let height = container.clientHeight || 520;

    const updateSize = () => {
      width = container.clientWidth || 720;
      height = container.clientHeight || 520;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(container);

    const stepSimulation = () => {
      const simNodes = simNodesRef.current;
      const nodeMap = nodeMapRef.current;
      const nCount = simNodes.length;
      if (nCount === 0) return;

      const cx = width / 2;
      const cy = height / 2;

      // Gentle center gravity
      for (let i = 0; i < nCount; i++) {
        const a = simNodes[i];
        a.vx += (cx - a.x) * 0.0025;
        a.vy += (cy - a.y) * 0.0025;
      }

      // Repulsion between pairs
      const repulsion = nCount > 120 ? 1100 : 1800;
      for (let i = 0; i < nCount; i++) {
        const a = simNodes[i];
        for (let j = i + 1; j < nCount; j++) {
          const b = simNodes[j];
          let dx = a.x - b.x;
          let dy = a.y - b.y;
          let distSq = dx * dx + dy * dy;
          if (distSq < 1) {
            dx = (Math.random() - 0.5) * 2;
            dy = (Math.random() - 0.5) * 2;
            distSq = 4;
          }
          if (distSq > 90000) continue;
          const force = repulsion / distSq;
          const dist = Math.sqrt(distSq);
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          a.vx += fx;
          a.vy += fy;
          b.vx -= fx;
          b.vy -= fy;
        }
      }

      // Spring attraction along edges
      for (let i = 0; i < edges.length; i++) {
        const edge = edges[i];
        const src = nodeMap.get(edge.source);
        const dst = nodeMap.get(edge.target);
        if (!src || !dst) continue;
        const dx = dst.x - src.x;
        const dy = dst.y - src.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const targetDist = edge.type === "DEPENDS_ON" ? 135 : 95;
        const strength = 0.035;
        const force = (dist - targetDist) * strength;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        src.vx += fx;
        src.vy += fy;
        dst.vx -= fx;
        dst.vy -= fy;
      }

      // Integrate velocities with damping
      for (let i = 0; i < nCount; i++) {
        const node = simNodes[i];
        if (dragRef.current.type === "node" && dragRef.current.node?.id === node.id) {
          node.vx = 0;
          node.vy = 0;
          continue;
        }
        node.vx *= 0.82;
        node.vy *= 0.82;
        node.x += Math.max(-18, Math.min(18, node.vx));
        node.y += Math.max(-18, Math.min(18, node.vy));
      }
    };

    const draw = () => {
      stepSimulation();

      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const { x: tx, y: ty, scale } = transformRef.current;
      ctx.save();
      ctx.translate(tx, ty);
      ctx.scale(scale, scale);

      const simNodes = simNodesRef.current;
      const nodeMap = nodeMapRef.current;
      const activeId = hoveredIdRef.current ?? selectedIdRef.current;

      // Determine 1-hop neighborhood of active node
      const neighbors = new Set<string>();
      if (activeId) {
        neighbors.add(activeId);
        for (const e of edges) {
          if (e.source === activeId) neighbors.add(e.target);
          if (e.target === activeId) neighbors.add(e.source);
        }
      }

      // Draw edges
      for (const e of edges) {
        const src = nodeMap.get(e.source);
        const dst = nodeMap.get(e.target);
        if (!src || !dst) continue;

        const isHighlighted =
          activeId !== null && (e.source === activeId || e.target === activeId);
        const isDimmed = activeId !== null && !isHighlighted;

        ctx.beginPath();
        ctx.moveTo(src.x, src.y);
        ctx.lineTo(dst.x, dst.y);
        ctx.strokeStyle = isHighlighted
          ? "#52525b"
          : isDimmed
            ? "rgba(212,212,216,0.35)"
            : "rgba(161,161,170,0.55)";
        ctx.lineWidth = isHighlighted ? 1.6 / scale : 1 / scale;
        ctx.stroke();

        // Directional arrow
        const angle = Math.atan2(dst.y - src.y, dst.x - src.x);
        const arrowPosDist = Math.max(10, dst.radius + 4);
        const ax = dst.x - Math.cos(angle) * arrowPosDist;
        const ay = dst.y - Math.sin(angle) * arrowPosDist;
        const headLen = 5 / Math.sqrt(scale);

        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(
          ax - headLen * Math.cos(angle - Math.PI / 6),
          ay - headLen * Math.sin(angle - Math.PI / 6)
        );
        ctx.lineTo(
          ax - headLen * Math.cos(angle + Math.PI / 6),
          ay - headLen * Math.sin(angle + Math.PI / 6)
        );
        ctx.closePath();
        ctx.fillStyle = isHighlighted
          ? "#52525b"
          : isDimmed
            ? "rgba(212,212,216,0.35)"
            : "rgba(161,161,170,0.7)";
        ctx.fill();

        // Edge label on highlight or deep zoom
        if (isHighlighted || scale > 1.35) {
          const mx = (src.x + dst.x) / 2;
          const my = (src.y + dst.y) / 2;
          ctx.font = `${10 / Math.max(scale, 0.8)}px ui-monospace, monospace`;
          ctx.fillStyle = isHighlighted ? "#27272a" : "#71717a";
          ctx.textAlign = "center";
          ctx.fillText(e.type, mx, my - 3);
        }
      }

      // Draw nodes
      for (const n of simNodes) {
        const isSelected = selectedIdRef.current === n.id;
        const isHovered = hoveredIdRef.current === n.id;
        const isConnected = activeId === null || neighbors.has(n.id);

        ctx.globalAlpha = isConnected ? 1 : 0.2;

        // Halo for selected/hovered node
        if (isSelected || isHovered) {
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.radius + 4, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(24, 24, 27, 0.12)";
          ctx.fill();
        }

        ctx.beginPath();
        ctx.arc(n.x, n.y, n.radius, 0, Math.PI * 2);
        ctx.fillStyle = NODE_COLORS[n.label] ?? "#52525b";
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();

        // Labels for Applications, hovered/selected, or zoomed in
        const showLabel =
          n.label === "Application" ||
          isHovered ||
          isSelected ||
          (activeId !== null && neighbors.has(n.id)) ||
          scale > 1.15;

        if (showLabel) {
          const text = n.name.length > 26 ? `${n.name.slice(0, 24)}…` : n.name;
          ctx.font = `${n.label === "Application" ? "600 " : ""}11px system-ui, sans-serif`;
          ctx.fillStyle = "#18181b";
          ctx.textAlign = "center";
          ctx.fillText(text, n.x, n.y + n.radius + 12);
        }

        ctx.globalAlpha = 1;
      }

      ctx.restore();
      animId = requestAnimationFrame(draw);
    };

    animId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(animId);
      ro.disconnect();
    };
  }, [edges]);

  const screenToWorld = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    const { x, y, scale } = transformRef.current;
    return {
      x: (clientX - rect.left - x) / scale,
      y: (clientY - rect.top - y) / scale,
    };
  };

  const findNodeAt = (wx: number, wy: number): SimNode | null => {
    const simNodes = simNodesRef.current;
    for (let i = simNodes.length - 1; i >= 0; i--) {
      const n = simNodes[i];
      const dx = wx - n.x;
      const dy = wy - n.y;
      if (dx * dx + dy * dy <= (n.radius + 5) * (n.radius + 5)) {
        return n;
      }
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const world = screenToWorld(e.clientX, e.clientY);
    const hit = findNodeAt(world.x, world.y);
    dragRef.current = {
      type: hit ? "node" : "pan",
      node: hit,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag.type === "node" && drag.node) {
      const world = screenToWorld(e.clientX, e.clientY);
      drag.node.x = world.x;
      drag.node.y = world.y;
      drag.moved = true;
      return;
    }
    if (drag.type === "pan") {
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) drag.moved = true;
      transformRef.current.x += dx;
      transformRef.current.y += dy;
      drag.startX = e.clientX;
      drag.startY = e.clientY;
      return;
    }

    const world = screenToWorld(e.clientX, e.clientY);
    const hit = findNodeAt(world.x, world.y);
    hoveredIdRef.current = hit ? hit.id : null;
    if (canvasRef.current) {
      canvasRef.current.style.cursor = hit ? "pointer" : "grab";
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag.moved) {
      if (drag.node) {
        selectedIdRef.current = drag.node.id;
        setSelectedNode(drag.node);
        onSelectNode?.(drag.node);
      } else {
        selectedIdRef.current = null;
        setSelectedNode(null);
        onSelectNode?.(null);
      }
    }
    dragRef.current = { type: null, node: null, startX: 0, startY: 0, moved: false };
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture already released
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const prevScale = transformRef.current.scale;
    const nextScale = Math.max(0.25, Math.min(3.5, prevScale * factor));
    const ratio = nextScale / prevScale;

    transformRef.current.x = mx - (mx - transformRef.current.x) * ratio;
    transformRef.current.y = my - (my - transformRef.current.y) * ratio;
    transformRef.current.scale = nextScale;
  };

  const zoomBy = (factor: number) => {
    const width = containerRef.current?.clientWidth || 720;
    const height = containerRef.current?.clientHeight || 520;
    const cx = width / 2;
    const cy = height / 2;
    const prev = transformRef.current.scale;
    const next = Math.max(0.25, Math.min(3.5, prev * factor));
    const ratio = next / prev;
    transformRef.current.x = cx - (cx - transformRef.current.x) * ratio;
    transformRef.current.y = cy - (cy - transformRef.current.y) * ratio;
    transformRef.current.scale = next;
  };

  const resetView = () => {
    transformRef.current = { x: 0, y: 0, scale: 1 };
  };

  return (
    <div ref={containerRef} className="relative h-[540px] w-full overflow-hidden bg-white">
      {nodes.length === 0 ? (
        <div className="flex h-full flex-col items-center justify-center text-center text-sm text-zinc-500">
          <p className="font-medium text-zinc-700">No matching nodes</p>
          <p className="mt-1 text-xs text-zinc-400">
            Adjust or reset the filters above to view graph relationships.
          </p>
        </div>
      ) : (
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={() => {
            hoveredIdRef.current = null;
          }}
          onWheel={handleWheel}
          className="block h-full w-full touch-none"
        />
      )}

      {/* Top-right Zoom Controls */}
      <div className="absolute right-3 top-3 flex flex-col gap-1 rounded-lg border border-zinc-200 bg-white/95 p-1 shadow-sm backdrop-blur">
        <button
          type="button"
          onClick={() => zoomBy(1.2)}
          title="Zoom in"
          className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => zoomBy(0.8)}
          title="Zoom out"
          className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={resetView}
          title="Reset camera"
          className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Bottom-left Selected Node Inspector */}
      {selectedNode && (
        <div className="absolute bottom-3 left-3 z-10 w-72 max-w-[calc(100%-1.5rem)] rounded-xl border border-zinc-200 bg-white/95 p-3.5 shadow-md backdrop-blur">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: NODE_COLORS[selectedNode.label] }}
                />
                {selectedNode.label}
              </span>
              <h4 className="mt-0.5 text-sm font-semibold text-zinc-900 leading-snug">
                {selectedNode.name}
              </h4>
            </div>
            <button
              type="button"
              onClick={() => {
                selectedIdRef.current = null;
                setSelectedNode(null);
                onSelectNode?.(null);
              }}
              aria-label="Close inspector"
              className="rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <dl className="mt-2.5 max-h-40 space-y-1 overflow-y-auto border-t border-zinc-100 pt-2 text-xs">
            {Object.entries(selectedNode.properties)
              .filter(([, val]) => val !== null && val !== "")
              .slice(0, 8)
              .map(([key, val]) => (
                <div key={key} className="flex justify-between gap-3">
                  <dt className="truncate text-zinc-400">{key}</dt>
                  <dd className="truncate font-medium text-zinc-700">
                    {String(val)}
                  </dd>
                </div>
              ))}
          </dl>
        </div>
      )}

      {/* Bottom-right Legend Hint */}
      <div className="pointer-events-none absolute bottom-3 right-3 rounded-lg border border-zinc-200/80 bg-white/90 px-2.5 py-1 text-[11px] text-zinc-500 backdrop-blur">
        Scroll to zoom · Drag to pan or move nodes · Click node to inspect
      </div>
    </div>
  );
}
