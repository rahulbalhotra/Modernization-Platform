"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, SlidersHorizontal, Sparkles, Waypoints } from "lucide-react";
import { LlmSettingsModal, type MaskedLlmConfig } from "./LlmSettingsModal";

interface TopNavProps {
  source?: "neo4j" | "csv";
}

export function TopNav({ source = "csv" }: TopNavProps) {
  const pathname = usePathname();
  const isDashboard = pathname === "/";
  const isChat = pathname.startsWith("/chat");

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [llmStatus, setLlmStatus] = useState<MaskedLlmConfig | null>(null);

  useEffect(() => {
    const loadStatus = async () => {
      try {
        const res = await fetch("/api/llm/config");
        if (res.ok) {
          const data = (await res.json()) as MaskedLlmConfig;
          setLlmStatus(data);
        }
      } catch {
        // Backend may not be running yet
      }
    };
    void loadStatus();
  }, []);

  const llmBadgeText = llmStatus?.configured
    ? `${llmStatus.provider === "azure_openai" ? "Azure" : llmStatus.provider === "ollama" ? "Ollama" : "OpenAI"} · ${llmStatus.activeModel}`
    : "LLM Setup";

  return (
    <>
      <header className="sticky top-0 z-30 h-14 border-b border-zinc-200 bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-6">
            <Link href="/" className="flex items-center gap-2.5 text-zinc-900">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-900 text-white">
                <Waypoints className="h-4 w-4" />
              </span>
              <span className="text-sm font-semibold tracking-tight">
                Modernization Platform
              </span>
            </Link>

            <nav className="flex items-center gap-1" aria-label="Primary navigation">
              <Link
                href="/"
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  isDashboard
                    ? "bg-zinc-100 text-zinc-900"
                    : "text-zinc-500 hover:bg-zinc-50 hover:text-zinc-900"
                }`}
              >
                <LayoutDashboard className="h-3.5 w-3.5" />
                Dashboard
              </Link>
              <Link
                href="/chat"
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  isChat
                    ? "bg-zinc-100 text-zinc-900"
                    : "text-zinc-500 hover:bg-zinc-50 hover:text-zinc-900"
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Neo
              </Link>
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 transition-colors hover:border-zinc-300 hover:bg-zinc-50"
            >
              <SlidersHorizontal className="h-3 w-3 text-zinc-500" />
              <span className="max-w-[160px] truncate">{llmBadgeText}</span>
            </button>

            <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-600">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  source === "neo4j" ? "bg-emerald-500" : "bg-amber-500"
                }`}
              />
              {source === "neo4j" ? "Neo4j Live" : "CSV Local"}
            </span>
          </div>
        </div>
      </header>

      <LlmSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSaved={(cfg) => setLlmStatus(cfg)}
      />
    </>
  );
}
