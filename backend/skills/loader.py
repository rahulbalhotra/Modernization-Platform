from __future__ import annotations

import re
from pathlib import Path

SKILLS_DIR = Path(__file__).resolve().parent


def list_skills() -> list[dict[str, str]]:
    skills: list[dict[str, str]] = []
    for path in sorted(SKILLS_DIR.glob("*.md")):
        first_line = path.read_text(encoding="utf-8").splitlines()[0] if path.stat().st_size > 0 else path.stem
        title = first_line.lstrip("# ").strip()
        skills.append({"name": path.stem, "title": title})
    return skills


def load_skill_content(skill_name: str) -> str:
    clean_name = skill_name.strip().removesuffix(".md")
    if not re.fullmatch(r"[A-Za-z0-9_-]+", clean_name):
        raise ValueError(f"Invalid skill name: {skill_name!r}")

    skill_path = SKILLS_DIR / f"{clean_name}.md"
    if not skill_path.exists():
        available = [s["name"] for s in list_skills()]
        raise FileNotFoundError(
            f"Skill {clean_name!r} not found. Available skills: {available}"
        )

    return skill_path.read_text(encoding="utf-8").strip()
