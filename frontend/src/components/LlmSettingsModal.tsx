"use client";

import { useEffect, useState } from "react";
import { Check, RefreshCw, X } from "lucide-react";

export type LlmProvider = "openai" | "azure_openai" | "ollama";

export interface MaskedLlmConfig {
  provider: LlmProvider;
  configured: boolean;
  activeModel: string;
  hasOpenaiApiKey: boolean;
  openaiModel: string;
  hasAzureApiKey: boolean;
  azureEndpoint: string;
  azureDeployment: string;
  azureApiVersion: string;
  ollamaBaseUrl: string;
  ollamaModel: string;
}

interface LlmSettingsModalProps {
  open: boolean;
  onClose: () => void;
  onSaved?: (cfg: MaskedLlmConfig) => void;
}

const OPENAI_MODELS = ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini", "gpt-4.1"];

export function LlmSettingsModal({ open, onClose, onSaved }: LlmSettingsModalProps) {
  const [provider, setProvider] = useState<LlmProvider>("openai");
  const [openaiApiKey, setOpenaiApiKey] = useState("");
  const [hasOpenaiKey, setHasOpenaiKey] = useState(false);
  const [openaiModel, setOpenaiModel] = useState("gpt-4o-mini");

  const [azureApiKey, setAzureApiKey] = useState("");
  const [hasAzureKey, setHasAzureKey] = useState(false);
  const [azureEndpoint, setAzureEndpoint] = useState("");
  const [azureDeployment, setAzureDeployment] = useState("");
  const [azureApiVersion, setAzureApiVersion] = useState("2024-10-21");

  const [ollamaBaseUrl, setOllamaBaseUrl] = useState("http://localhost:11434");
  const [ollamaModel, setOllamaModel] = useState("");
  const [ollamaModels, setOllamaModels] = useState<string[]>([]);
  const [ollamaStatus, setOllamaStatus] = useState<{
    reachable: boolean;
    message?: string;
  } | null>(null);
  const [loadingModels, setLoadingModels] = useState(false);

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const fetchOllamaModels = async (urlOverride?: string) => {
    setLoadingModels(true);
    try {
      const target = encodeURIComponent(urlOverride ?? ollamaBaseUrl);
      const res = await fetch(`/api/llm/ollama/models?base_url=${target}`);
      const data = (await res.json()) as {
        reachable: boolean;
        models: string[];
        error?: string;
      };
      setOllamaModels(data.models || []);
      if (data.reachable) {
        setOllamaStatus({
          reachable: true,
          message:
            data.models.length > 0
              ? `Connected (${data.models.length} model${data.models.length === 1 ? "" : "s"} found)`
              : "Connected, but no models pulled yet (run `ollama pull llama3.2`)",
        });
        if (data.models.length > 0 && !ollamaModel) {
          setOllamaModel(data.models[0]);
        }
      } else {
        setOllamaStatus({
          reachable: false,
          message: "Ollama not reachable at this URL. Start Ollama and click Refresh.",
        });
      }
    } catch {
      setOllamaStatus({
        reachable: false,
        message: "Unable to check Ollama models.",
      });
    } finally {
      setLoadingModels(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setFeedback(null);

    const load = async () => {
      try {
        const res = await fetch("/api/llm/config");
        if (!res.ok) return;
        const cfg = (await res.json()) as MaskedLlmConfig;
        setProvider(cfg.provider);
        setHasOpenaiKey(cfg.hasOpenaiApiKey);
        setOpenaiModel(cfg.openaiModel || "gpt-4o-mini");
        setHasAzureKey(cfg.hasAzureApiKey);
        setAzureEndpoint(cfg.azureEndpoint || "");
        setAzureDeployment(cfg.azureDeployment || "");
        setAzureApiVersion(cfg.azureApiVersion || "2024-10-21");
        setOllamaBaseUrl(cfg.ollamaBaseUrl || "http://localhost:11434");
        setOllamaModel(cfg.ollamaModel || "");
        setOpenaiApiKey("");
        setAzureApiKey("");

        if (cfg.provider === "ollama") {
          void fetchOllamaModels(cfg.ollamaBaseUrl || "http://localhost:11434");
        }
      } catch {
        // Ignore initial load failure if backend isn't running
      }
    };

    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);

    try {
      const res = await fetch("/api/llm/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          openaiApiKey: openaiApiKey || undefined,
          openaiModel,
          azureApiKey: azureApiKey || undefined,
          azureEndpoint,
          azureDeployment,
          azureApiVersion,
          ollamaBaseUrl,
          ollamaModel,
        }),
      });
      const data = (await res.json()) as MaskedLlmConfig & { error?: string; detail?: string };
      if (!res.ok) {
        setFeedback({
          type: "err",
          text: data.error || data.detail || "Failed to save settings.",
        });
        return;
      }

      setHasOpenaiKey(data.hasOpenaiApiKey);
      setHasAzureKey(data.hasAzureApiKey);
      setOpenaiApiKey("");
      setAzureApiKey("");
      setFeedback({
        type: "ok",
        text: data.configured
          ? `Saved! Active provider: ${data.provider} (${data.activeModel}).`
          : "Saved, but required credentials/model for this provider are incomplete.",
      });
      onSaved?.(data);
    } catch {
      setFeedback({ type: "err", text: "Backend unreachable on port 8000." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/35 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="LLM Provider Settings"
    >
      <div className="w-full max-w-lg rounded-2xl border border-zinc-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900">
              Neo LLM Connection
            </h2>
            <p className="text-xs text-zinc-500">
              Choose OpenAI, Azure OpenAI, or a local Ollama model for Neo.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4 p-5">
          {/* Provider Tabs */}
          <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-zinc-100 p-1">
            {(
              [
                { id: "openai", label: "OpenAI" },
                { id: "azure_openai", label: "Azure OpenAI" },
                { id: "ollama", label: "Ollama (Local)" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setProvider(tab.id);
                  setFeedback(null);
                  if (tab.id === "ollama" && ollamaModels.length === 0) {
                    void fetchOllamaModels();
                  }
                }}
                className={`rounded-lg py-1.5 text-xs font-medium transition-all ${
                  provider === tab.id
                    ? "bg-white text-zinc-900 shadow-sm"
                    : "text-zinc-500 hover:text-zinc-800"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* OpenAI Fields */}
          {provider === "openai" && (
            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-zinc-700">
                    OpenAI API Key
                  </label>
                  {hasOpenaiKey && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600">
                      <Check className="h-3 w-3" /> Key saved
                    </span>
                  )}
                </div>
                <input
                  type="password"
                  value={openaiApiKey}
                  onChange={(e) => setOpenaiApiKey(e.target.value)}
                  placeholder={hasOpenaiKey ? "Leave blank to keep saved key" : "sk-..."}
                  className="mt-1 h-9 w-full rounded-lg border border-zinc-200 px-3 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="text-xs font-medium text-zinc-700">Model</label>
                <div className="mt-1 flex gap-2">
                  <select
                    value={OPENAI_MODELS.includes(openaiModel) ? openaiModel : "__custom"}
                    onChange={(e) => {
                      if (e.target.value !== "__custom") setOpenaiModel(e.target.value);
                    }}
                    className="h-9 flex-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-zinc-400 focus:outline-none"
                  >
                    {OPENAI_MODELS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                    {!OPENAI_MODELS.includes(openaiModel) && (
                      <option value="__custom">Custom ({openaiModel})</option>
                    )}
                  </select>
                  <input
                    type="text"
                    value={openaiModel}
                    onChange={(e) => setOpenaiModel(e.target.value)}
                    placeholder="gpt-4o-mini"
                    className="h-9 w-36 rounded-lg border border-zinc-200 px-2.5 font-mono text-xs text-zinc-900 focus:border-zinc-400 focus:outline-none"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Azure OpenAI Fields */}
          {provider === "azure_openai" && (
            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-zinc-700">
                    Azure OpenAI API Key
                  </label>
                  {hasAzureKey && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600">
                      <Check className="h-3 w-3" /> Key saved
                    </span>
                  )}
                </div>
                <input
                  type="password"
                  value={azureApiKey}
                  onChange={(e) => setAzureApiKey(e.target.value)}
                  placeholder={hasAzureKey ? "Leave blank to keep saved key" : "Enter Azure API key"}
                  className="mt-1 h-9 w-full rounded-lg border border-zinc-200 px-3 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="text-xs font-medium text-zinc-700">Endpoint</label>
                <input
                  type="url"
                  value={azureEndpoint}
                  onChange={(e) => setAzureEndpoint(e.target.value)}
                  placeholder="https://your-resource.openai.azure.com/"
                  className="mt-1 h-9 w-full rounded-lg border border-zinc-200 px-3 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-zinc-700">Deployment</label>
                  <input
                    type="text"
                    value={azureDeployment}
                    onChange={(e) => setAzureDeployment(e.target.value)}
                    placeholder="gpt-4o"
                    className="mt-1 h-9 w-full rounded-lg border border-zinc-200 px-3 text-xs text-zinc-900 focus:border-zinc-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-zinc-700">API Version</label>
                  <input
                    type="text"
                    value={azureApiVersion}
                    onChange={(e) => setAzureApiVersion(e.target.value)}
                    placeholder="2024-10-21"
                    className="mt-1 h-9 w-full rounded-lg border border-zinc-200 px-3 text-xs text-zinc-900 focus:border-zinc-400 focus:outline-none"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Ollama Fields */}
          {provider === "ollama" && (
            <div className="space-y-3">
              <div>
                <label className="text-xs font-medium text-zinc-700">
                  Ollama Base URL
                </label>
                <div className="mt-1 flex gap-2">
                  <input
                    type="url"
                    value={ollamaBaseUrl}
                    onChange={(e) => setOllamaBaseUrl(e.target.value)}
                    placeholder="http://localhost:11434"
                    className="h-9 flex-1 rounded-lg border border-zinc-200 px-3 text-xs text-zinc-900 focus:border-zinc-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void fetchOllamaModels()}
                    disabled={loadingModels}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${loadingModels ? "animate-spin" : ""}`}
                    />
                    Refresh Models
                  </button>
                </div>
                {ollamaStatus && (
                  <p
                    className={`mt-1.5 text-[11px] ${
                      ollamaStatus.reachable ? "text-emerald-600" : "text-amber-600"
                    }`}
                  >
                    {ollamaStatus.message}
                  </p>
                )}
              </div>

              <div>
                <label className="text-xs font-medium text-zinc-700">
                  Available Ollama Models
                </label>
                {ollamaModels.length > 0 ? (
                  <select
                    value={ollamaModel}
                    onChange={(e) => setOllamaModel(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-zinc-400 focus:outline-none"
                  >
                    {ollamaModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={ollamaModel}
                    onChange={(e) => setOllamaModel(e.target.value)}
                    placeholder="e.g. llama3.2, qwen2.5:14b, mistral"
                    className="mt-1 h-9 w-full rounded-lg border border-zinc-200 px-3 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none"
                  />
                )}
                <p className="mt-1 text-[11px] text-zinc-400">
                  Tip: Choose a tool-calling capable model (e.g. <code>llama3.1</code>,{" "}
                  <code>llama3.2</code>, <code>qwen2.5</code>) for Neo4j queries.
                </p>
              </div>
            </div>
          )}

          {feedback && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                feedback.type === "ok"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-red-200 bg-red-50 text-red-700"
              }`}
            >
              {feedback.text}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-zinc-100 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-zinc-200 bg-white px-3.5 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-50"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-zinc-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save Credentials"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
