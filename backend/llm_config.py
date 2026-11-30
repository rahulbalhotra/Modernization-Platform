from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any, Literal

import httpx
from dotenv import load_dotenv

ProviderType = Literal["openai", "azure_openai", "ollama"]

BACKEND_DIR = Path(__file__).resolve().parent
ROOT_ENV_PATH = BACKEND_DIR.parent / ".env"
CONFIG_PATH = BACKEND_DIR / ".llm_config.json"


def _load_env() -> None:
    load_dotenv(ROOT_ENV_PATH, override=False)


def _is_placeholder(val: str) -> bool:
    v = val.strip()
    return not v or v.startswith("your_") or "your-resource" in v


def _read_saved_file() -> dict[str, Any]:
    if not CONFIG_PATH.exists():
        return {}
    try:
        data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _env_defaults() -> dict[str, Any]:
    _load_env()
    openai_key = os.getenv("OPENAI_API_KEY", "").strip()
    azure_key = os.getenv("AZURE_OPENAI_API_KEY", "").strip()
    azure_endpoint = os.getenv("AZURE_OPENAI_ENDPOINT", "").strip()
    azure_deployment = os.getenv("AZURE_OPENAI_DEPLOYMENT", "").strip()

    default_provider = os.getenv("LLM_PROVIDER", "").strip().lower()
    if default_provider not in ("openai", "azure_openai", "ollama"):
        if not _is_placeholder(openai_key):
            default_provider = "openai"
        elif not _is_placeholder(azure_key) and not _is_placeholder(azure_endpoint) and azure_deployment:
            default_provider = "azure_openai"
        else:
            default_provider = "openai"

    return {
        "provider": default_provider,
        "openaiApiKey": "" if _is_placeholder(openai_key) else openai_key,
        "openaiModel": os.getenv("OPENAI_MODEL", "gpt-4o-mini").strip() or "gpt-4o-mini",
        "azureApiKey": "" if _is_placeholder(azure_key) else azure_key,
        "azureEndpoint": "" if _is_placeholder(azure_endpoint) else azure_endpoint,
        "azureDeployment": azure_deployment,
        "azureApiVersion": os.getenv("AZURE_OPENAI_API_VERSION", "2024-10-21").strip() or "2024-10-21",
        "ollamaBaseUrl": os.getenv("OLLAMA_BASE_URL", "http://localhost:11434").strip() or "http://localhost:11434",
        "ollamaModel": os.getenv("OLLAMA_MODEL", "").strip(),
    }


def _merged_config() -> dict[str, Any]:
    cfg = _env_defaults()
    saved = _read_saved_file()
    for key, val in saved.items():
        if val is not None and val != "":
            cfg[key] = val
    if cfg.get("provider") not in ("openai", "azure_openai", "ollama"):
        cfg["provider"] = "openai"
    return cfg


def is_config_ready(cfg: dict[str, Any]) -> bool:
    provider = cfg.get("provider")
    if provider == "openai":
        return bool(cfg.get("openaiApiKey") and cfg.get("openaiModel"))
    if provider == "azure_openai":
        return bool(
            cfg.get("azureApiKey")
            and cfg.get("azureEndpoint")
            and cfg.get("azureDeployment")
        )
    if provider == "ollama":
        return bool(cfg.get("ollamaBaseUrl") and cfg.get("ollamaModel"))
    return False


def is_llm_configured() -> bool:
    return is_config_ready(_merged_config())


def get_active_model_name(cfg: dict[str, Any] | None = None) -> str:
    data = cfg or _merged_config()
    provider = data.get("provider")
    if provider == "openai":
        return str(data.get("openaiModel") or "gpt-4o-mini")
    if provider == "azure_openai":
        return str(data.get("azureDeployment") or "")
    if provider == "ollama":
        return str(data.get("ollamaModel") or "")
    return ""


def get_llm_config(mask_secrets: bool = False) -> dict[str, Any]:
    cfg = _merged_config()
    ready = is_config_ready(cfg)
    if not mask_secrets:
        return {**cfg, "configured": ready, "activeModel": get_active_model_name(cfg)}

    return {
        "provider": cfg["provider"],
        "configured": ready,
        "activeModel": get_active_model_name(cfg),
        "hasOpenaiApiKey": bool(cfg.get("openaiApiKey")),
        "openaiModel": cfg.get("openaiModel", "gpt-4o-mini"),
        "hasAzureApiKey": bool(cfg.get("azureApiKey")),
        "azureEndpoint": cfg.get("azureEndpoint", ""),
        "azureDeployment": cfg.get("azureDeployment", ""),
        "azureApiVersion": cfg.get("azureApiVersion", "2024-10-21"),
        "ollamaBaseUrl": cfg.get("ollamaBaseUrl", "http://localhost:11434"),
        "ollamaModel": cfg.get("ollamaModel", ""),
    }


def save_llm_config(payload: dict[str, Any]) -> dict[str, Any]:
    existing = _merged_config()

    provider = str(payload.get("provider") or existing.get("provider") or "openai").strip().lower()
    if provider not in ("openai", "azure_openai", "ollama"):
        raise ValueError(f"Unsupported provider: {provider!r}")

    openai_key = str(payload.get("openaiApiKey") or "").strip()
    if not openai_key:
        openai_key = str(existing.get("openaiApiKey") or "")

    azure_key = str(payload.get("azureApiKey") or "").strip()
    if not azure_key:
        azure_key = str(existing.get("azureApiKey") or "")

    updated = {
        "provider": provider,
        "openaiApiKey": openai_key,
        "openaiModel": str(payload.get("openaiModel") or existing.get("openaiModel") or "gpt-4o-mini").strip(),
        "azureApiKey": azure_key,
        "azureEndpoint": str(
            payload.get("azureEndpoint") if payload.get("azureEndpoint") is not None else existing.get("azureEndpoint", "")
        ).strip(),
        "azureDeployment": str(
            payload.get("azureDeployment") if payload.get("azureDeployment") is not None else existing.get("azureDeployment", "")
        ).strip(),
        "azureApiVersion": str(
            payload.get("azureApiVersion") or existing.get("azureApiVersion") or "2024-10-21"
        ).strip(),
        "ollamaBaseUrl": str(
            payload.get("ollamaBaseUrl") or existing.get("ollamaBaseUrl") or "http://localhost:11434"
        ).strip().rstrip("/"),
        "ollamaModel": str(
            payload.get("ollamaModel") if payload.get("ollamaModel") is not None else existing.get("ollamaModel", "")
        ).strip(),
    }

    CONFIG_PATH.write_text(json.dumps(updated, indent=2), encoding="utf-8")
    return get_llm_config(mask_secrets=True)


def list_ollama_models(base_url: str | None = None) -> dict[str, Any]:
    cfg = _merged_config()
    target_url = (base_url or cfg.get("ollamaBaseUrl") or "http://localhost:11434").strip().rstrip("/")
    try:
        res = httpx.get(f"{target_url}/api/tags", timeout=3.0)
        res.raise_for_status()
        body = res.json()
        models = [
            str(item.get("name"))
            for item in body.get("models", [])
            if isinstance(item, dict) and item.get("name")
        ]
        return {"reachable": True, "baseUrl": target_url, "models": models}
    except Exception as exc:
        return {
            "reachable": False,
            "baseUrl": target_url,
            "models": [],
            "error": str(exc),
        }
