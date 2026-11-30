from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
OBSERVABILITY_DIR = ROOT_DIR / "observability"
TRACES_DIR = OBSERVABILITY_DIR / "traces"
EVENTS_LOG = OBSERVABILITY_DIR / "events.jsonl"


def _ensure_dirs() -> None:
    TRACES_DIR.mkdir(parents=True, exist_ok=True)


def record_trace(trace: dict[str, Any]) -> str:
    """Persist a structured JSON trace file and append a summary line to events.jsonl."""
    _ensure_dirs()
    now = datetime.now(timezone.utc)
    trace_id = str(trace.get("traceId") or uuid.uuid4())
    short_id = trace_id.split("-")[0]

    day_dir = TRACES_DIR / now.strftime("%Y-%m-%d")
    day_dir.mkdir(parents=True, exist_ok=True)

    filename = f"{now.strftime('%H%M%S')}_{short_id}.json"
    trace_path = day_dir / filename

    payload = {
        "traceId": trace_id,
        "timestamp": now.isoformat(),
        **trace,
    }
    trace_path.write_text(json.dumps(payload, indent=2, default=str), encoding="utf-8")

    summary = {
        "traceId": trace_id,
        "timestamp": payload["timestamp"],
        "threadId": payload.get("threadId"),
        "status": payload.get("status", "ok"),
        "engine": payload.get("engine"),
        "model": payload.get("model"),
        "promptVersion": payload.get("promptVersion"),
        "latencyMs": payload.get("latencyMs"),
        "toolsUsed": payload.get("toolsUsed", []),
        "tokenUsage": payload.get("tokenUsage"),
        "traceFile": str(trace_path.relative_to(ROOT_DIR)).replace("\\", "/"),
    }
    with EVENTS_LOG.open("a", encoding="utf-8") as f:
        f.write(json.dumps(summary, default=str) + "\n")

    return trace_id


def list_recent_traces(limit: int = 20) -> list[dict[str, Any]]:
    if not EVENTS_LOG.exists():
        return []
    lines = EVENTS_LOG.read_text(encoding="utf-8").splitlines()
    recent = [line for line in lines if line.strip()][-limit:]
    results: list[dict[str, Any]] = []
    for line in reversed(recent):
        try:
            results.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    return results
