from __future__ import annotations

import json
import os
import time
from typing import Literal

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from backend.agent.neo_graph import invoke_neo_agent, stream_neo_agent
from backend.chat_service import answer_from_graph
from backend.chat_store import (
    append_message,
    delete_session,
    get_session_messages,
    init_db,
    list_sessions,
)
from backend.insights_service import generate_insights
from backend.llm_config import (
    get_active_model_name,
    get_llm_config,
    is_llm_configured,
    list_ollama_models,
    save_llm_config,
)
from backend.neo4j_client import check_connection, fetch_graph_data
from backend.observability import list_recent_traces, record_trace
from backend.prompts.loader import list_prompt_versions, load_system_prompt
from backend.skills.loader import list_skills

init_db()

app = FastAPI(
    title="Intelligent Modernization Platform API",
    version="0.4.0",
    description="Backend API querying Neo4j with LangGraph Neo assistant, JSON observability, and SQLite chat history.",
)

_cors_raw = os.getenv("CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
_cors_origins = [origin.strip() for origin in _cors_raw.split(",") if origin.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ChatRequest(BaseModel):
    message: str
    thread_id: str = "default"
    prompt_version: str | None = None


class InsightsRequest(BaseModel):
    node_id: str | None = None


class LlmConfigRequest(BaseModel):
    provider: Literal["openai", "azure_openai", "ollama"]
    openaiApiKey: str | None = None
    openaiModel: str | None = None
    azureApiKey: str | None = None
    azureEndpoint: str | None = None
    azureDeployment: str | None = None
    azureApiVersion: str | None = None
    ollamaBaseUrl: str | None = None
    ollamaModel: str | None = None


@app.get("/health")
def health():
    status = check_connection()
    return {"status": "ok" if status["connected"] else "degraded", "neo4j": status}


@app.get("/api/agent/info")
def get_agent_info():
    active_version, _ = load_system_prompt()
    llm_cfg = get_llm_config(mask_secrets=True)
    return {
        "llmConfigured": llm_cfg["configured"],
        "provider": llm_cfg["provider"],
        "model": llm_cfg["activeModel"],
        "activePromptVersion": active_version,
        "availablePromptVersions": list_prompt_versions(),
        "availableSkills": list_skills(),
    }


@app.get("/api/llm/config")
def get_llm_settings():
    return get_llm_config(mask_secrets=True)


@app.post("/api/llm/config")
def update_llm_settings(payload: LlmConfigRequest):
    try:
        return save_llm_config(payload.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/llm/ollama/models")
def get_ollama_models(base_url: str | None = None):
    return list_ollama_models(base_url=base_url)


@app.get("/api/graph")
def get_graph():
    try:
        return fetch_graph_data()
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Unable to fetch graph from Neo4j: {exc}",
        ) from exc


@app.get("/api/kpis")
def get_kpis():
    try:
        return fetch_graph_data()["kpis"]
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Unable to fetch KPIs from Neo4j: {exc}",
        ) from exc


@app.get("/api/chat/sessions")
def get_chat_sessions(limit: int = 50):
    return {"sessions": list_sessions(limit=limit)}


@app.get("/api/chat/sessions/{thread_id}")
def get_chat_session_detail(thread_id: str):
    return {"threadId": thread_id, "messages": get_session_messages(thread_id)}


@app.delete("/api/chat/sessions/{thread_id}")
def remove_chat_session(thread_id: str):
    deleted = delete_session(thread_id)
    return {"deleted": deleted, "threadId": thread_id}


@app.get("/api/observability/traces")
def get_observability_traces(limit: int = 20):
    return {"traces": list_recent_traces(limit=limit)}


@app.post("/api/insights")
def post_insights(payload: InsightsRequest):
    try:
        return generate_insights(node_id=payload.node_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Unable to generate intelligent insights: {exc}",
        ) from exc


@app.post("/api/chat")
def post_chat(payload: ChatRequest):
    message = payload.message.strip()
    if not message:
        raise HTTPException(status_code=400, detail="Message is required")

    thread_id = (payload.thread_id or "default").strip() or "default"
    append_message(thread_id, "user", message)

    started = time.perf_counter()
    llm_cfg = get_llm_config(mask_secrets=False)
    prompt_ver = payload.prompt_version or load_system_prompt()[0]

    if is_llm_configured():
        try:
            agent_result = invoke_neo_agent(
                message=message,
                thread_id=thread_id,
                prompt_version=payload.prompt_version,
            )
            latency_ms = int((time.perf_counter() - started) * 1000)
            trace_id = record_trace(
                {
                    "threadId": thread_id,
                    "status": "ok",
                    "userMessage": message,
                    "reply": agent_result["reply"],
                    "engine": agent_result["engine"],
                    "model": agent_result.get("model"),
                    "promptVersion": agent_result.get("promptVersion"),
                    "latencyMs": latency_ms,
                    "toolsUsed": agent_result.get("toolsUsed", []),
                    "toolCalls": agent_result.get("toolCalls", []),
                    "tokenUsage": agent_result.get("tokenUsage"),
                }
            )
            append_message(
                thread_id,
                "assistant",
                agent_result["reply"],
                engine=agent_result["engine"],
                model=agent_result.get("model"),
                tools_used=agent_result.get("toolsUsed", []),
                trace_id=trace_id,
                latency_ms=latency_ms,
            )
            return {
                "reply": agent_result["reply"],
                "source": agent_result["source"],
                "engine": agent_result["engine"],
                "model": agent_result.get("model"),
                "promptVersion": agent_result.get("promptVersion"),
                "toolsUsed": agent_result.get("toolsUsed", []),
                "traceId": trace_id,
                "latencyMs": latency_ms,
            }
        except Exception as exc:
            latency_ms = int((time.perf_counter() - started) * 1000)
            record_trace(
                {
                    "threadId": thread_id,
                    "status": "error",
                    "userMessage": message,
                    "engine": f"langgraph-{llm_cfg.get('provider')}",
                    "model": get_active_model_name(llm_cfg),
                    "promptVersion": prompt_ver,
                    "latencyMs": latency_ms,
                    "error": str(exc),
                }
            )
            raise HTTPException(
                status_code=503,
                detail=f"LangGraph Neo agent error: {exc}",
            ) from exc

    try:
        data = fetch_graph_data()
        reply = answer_from_graph(message, data)
        latency_ms = int((time.perf_counter() - started) * 1000)
        trace_id = record_trace(
            {
                "threadId": thread_id,
                "status": "ok",
                "userMessage": message,
                "reply": reply,
                "engine": "rule-based-fallback",
                "model": "rule-based",
                "promptVersion": prompt_ver,
                "latencyMs": latency_ms,
                "toolsUsed": [],
            }
        )
        append_message(
            thread_id,
            "assistant",
            reply,
            engine="rule-based-fallback",
            model="rule-based",
            trace_id=trace_id,
            latency_ms=latency_ms,
        )
        return {
            "reply": reply,
            "source": data["source"],
            "engine": "rule-based-fallback",
            "traceId": trace_id,
            "latencyMs": latency_ms,
        }
    except Exception as exc:
        latency_ms = int((time.perf_counter() - started) * 1000)
        record_trace(
            {
                "threadId": thread_id,
                "status": "error",
                "userMessage": message,
                "engine": "rule-based-fallback",
                "latencyMs": latency_ms,
                "error": str(exc),
            }
        )
        raise HTTPException(
            status_code=503,
            detail=f"Unable to query Neo4j for chat: {exc}",
        ) from exc


@app.post("/api/chat/stream")
def post_chat_stream(payload: ChatRequest):
    message = payload.message.strip()
    if not message:
        raise HTTPException(status_code=400, detail="Message is required")

    thread_id = (payload.thread_id or "default").strip() or "default"
    append_message(thread_id, "user", message)

    def event_stream():
        started = time.perf_counter()
        llm_cfg = get_llm_config(mask_secrets=False)
        prompt_ver = payload.prompt_version or load_system_prompt()[0]
        collected_steps: list[dict] = []

        def sse(obj: dict) -> str:
            return f"data: {json.dumps(obj, default=str)}\n\n"

        if is_llm_configured():
            reasoning_parts: list[str] = []
            try:
                final_result = None
                for evt in stream_neo_agent(
                    message=message,
                    thread_id=thread_id,
                    prompt_version=payload.prompt_version,
                ):
                    evt_type = evt.get("type")
                    if evt_type == "step":
                        collected_steps.append(evt)
                        yield sse(evt)
                    elif evt_type == "reasoning_token":
                        reasoning_parts.append(str(evt.get("text") or ""))
                        yield sse(evt)
                    elif evt_type == "token":
                        yield sse(evt)
                    elif evt_type == "result":
                        final_result = evt

                if not final_result:
                    raise RuntimeError("Agent stream ended without a final response.")

                latency_ms = int((time.perf_counter() - started) * 1000)
                reasoning_text = "".join(reasoning_parts).strip()
                trace_id = record_trace(
                    {
                        "threadId": thread_id,
                        "status": "ok",
                        "userMessage": message,
                        "reply": final_result["reply"],
                        "engine": final_result["engine"],
                        "model": final_result.get("model"),
                        "promptVersion": final_result.get("promptVersion"),
                        "latencyMs": latency_ms,
                        "toolsUsed": final_result.get("toolsUsed", []),
                        "toolCalls": final_result.get("toolCalls", []),
                        "tokenUsage": final_result.get("tokenUsage"),
                        "steps": collected_steps,
                        "reasoningPreview": reasoning_text[:1500] if reasoning_text else None,
                    }
                )
                append_message(
                    thread_id,
                    "assistant",
                    final_result["reply"],
                    engine=final_result["engine"],
                    model=final_result.get("model"),
                    tools_used=final_result.get("toolsUsed", []),
                    trace_id=trace_id,
                    latency_ms=latency_ms,
                )
                yield sse(
                    {
                        "type": "done",
                        "reply": final_result["reply"],
                        "source": final_result["source"],
                        "engine": final_result["engine"],
                        "model": final_result.get("model"),
                        "promptVersion": final_result.get("promptVersion"),
                        "toolsUsed": final_result.get("toolsUsed", []),
                        "traceId": trace_id,
                        "latencyMs": latency_ms,
                    }
                )
                return
            except Exception as exc:
                latency_ms = int((time.perf_counter() - started) * 1000)
                record_trace(
                    {
                        "threadId": thread_id,
                        "status": "error",
                        "userMessage": message,
                        "engine": f"langgraph-{llm_cfg.get('provider')}",
                        "model": get_active_model_name(llm_cfg),
                        "promptVersion": prompt_ver,
                        "latencyMs": latency_ms,
                        "steps": collected_steps,
                        "error": str(exc),
                    }
                )
                yield sse({"type": "error", "error": f"LangGraph Neo agent error: {exc}"})
                return

        try:
            step1 = {
                "type": "step",
                "kind": "thinking",
                "title": "Loading Neo4j graph snapshot",
                "detail": "No LLM configured — using live graph rule engine",
            }
            collected_steps.append(step1)
            yield sse(step1)

            data = fetch_graph_data()
            step2 = {
                "type": "step",
                "kind": "observation",
                "title": "Traversed Neo4j graph",
                "detail": f"Scanned {len(data['nodes'])} nodes and {len(data['edges'])} relationships",
            }
            collected_steps.append(step2)
            yield sse(step2)

            reply = answer_from_graph(message, data)
            latency_ms = int((time.perf_counter() - started) * 1000)
            trace_id = record_trace(
                {
                    "threadId": thread_id,
                    "status": "ok",
                    "userMessage": message,
                    "reply": reply,
                    "engine": "rule-based-fallback",
                    "model": "rule-based",
                    "promptVersion": prompt_ver,
                    "latencyMs": latency_ms,
                    "steps": collected_steps,
                    "toolsUsed": [],
                }
            )
            append_message(
                thread_id,
                "assistant",
                reply,
                engine="rule-based-fallback",
                model="rule-based",
                trace_id=trace_id,
                latency_ms=latency_ms,
            )
            yield sse(
                {
                    "type": "done",
                    "reply": reply,
                    "source": data["source"],
                    "engine": "rule-based-fallback",
                    "model": "rule-based",
                    "toolsUsed": [],
                    "traceId": trace_id,
                    "latencyMs": latency_ms,
                }
            )
        except Exception as exc:
            latency_ms = int((time.perf_counter() - started) * 1000)
            record_trace(
                {
                    "threadId": thread_id,
                    "status": "error",
                    "userMessage": message,
                    "engine": "rule-based-fallback",
                    "latencyMs": latency_ms,
                    "error": str(exc),
                }
            )
            yield sse({"type": "error", "error": f"Unable to query Neo4j: {exc}"})

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
