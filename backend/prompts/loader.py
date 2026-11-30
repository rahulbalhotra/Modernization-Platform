from __future__ import annotations

import os
import re
from pathlib import Path

from dotenv import load_dotenv

PROMPTS_DIR = Path(__file__).resolve().parent
ROOT_ENV_PATH = PROMPTS_DIR.parent.parent / ".env"
PROMPT_PATTERN = re.compile(r"^neo_system_(v[0-9A-Za-z_.-]+)\.md$")


def list_prompt_versions() -> list[str]:
    versions: list[str] = []
    for path in sorted(PROMPTS_DIR.glob("neo_system_*.md")):
        match = PROMPT_PATTERN.match(path.name)
        if match:
            versions.append(match.group(1))
    return versions


def load_system_prompt(version: str | None = None) -> tuple[str, str]:
    """Load the requested (or active env) versioned Neo system prompt.

    Returns (version, prompt_markdown_text).
    """
    load_dotenv(ROOT_ENV_PATH, override=False)
    requested = (version or os.getenv("NEO_PROMPT_VERSION") or "v1").strip()
    if not re.fullmatch(r"v[0-9A-Za-z_.-]+", requested):
        raise ValueError(f"Invalid prompt version identifier: {requested!r}")

    prompt_path = PROMPTS_DIR / f"neo_system_{requested}.md"
    if not prompt_path.exists():
        available = list_prompt_versions()
        raise FileNotFoundError(
            f"Prompt version {requested!r} not found. Available: {available}"
        )

    return requested, prompt_path.read_text(encoding="utf-8").strip()
