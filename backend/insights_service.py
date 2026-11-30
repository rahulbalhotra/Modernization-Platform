from __future__ import annotations

import json
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage

from backend.agent.neo_graph import _create_llm, _extract_chunk_text
from backend.llm_config import get_active_model_name, get_llm_config, is_llm_configured
from backend.neo4j_client import fetch_graph_data
from backend.observability import record_trace

PROMPTS_DIR = Path(__file__).resolve().parent / "prompts"
INSIGHTS_PROMPT_PATH = PROMPTS_DIR / "insights_system_v1.md"

CARD_KEYS = (
    "modernization_priority",
    "tech_obsolescence",
    "cost_optimization",
    "dependency_hotspots",
)

DEFAULT_TITLES = {
    "modernization_priority": "Modernization Priority",
    "tech_obsolescence": "Tech Obsolescence Risk",
    "cost_optimization": "Cost Optimization",
    "dependency_hotspots": "Dependency Hotspots",
}


def _load_insights_prompt() -> str:
    return INSIGHTS_PROMPT_PATH.read_text(encoding="utf-8").strip()


def extract_node_neighborhood(graph_data: dict[str, Any], node_id: str) -> dict[str, Any] | None:
    nodes = graph_data.get("nodes", [])
    edges = graph_data.get("edges", [])
    node_by_id = {n["id"]: n for n in nodes}

    focus = node_by_id.get(node_id)
    if not focus:
        return None

    inbound: list[dict[str, Any]] = []
    outbound: list[dict[str, Any]] = []

    for e in edges:
        if e["target"] == node_id:
            src = node_by_id.get(e["source"])
            inbound.append(
                {
                    "relationship": e["type"],
                    "edgeProperties": e.get("properties", {}),
                    "node": src,
                }
            )
        if e["source"] == node_id:
            dst = node_by_id.get(e["target"])
            outbound.append(
                {
                    "relationship": e["type"],
                    "edgeProperties": e.get("properties", {}),
                    "node": dst,
                }
            )

    return {
        "focusNode": focus,
        "inboundCount": len(inbound),
        "outboundCount": len(outbound),
        "inbound": inbound,
        "outbound": outbound,
    }


def build_portfolio_evidence(graph_data: dict[str, Any]) -> dict[str, Any]:
    nodes = graph_data.get("nodes", [])
    edges = graph_data.get("edges", [])
    kpis = graph_data.get("kpis", {})
    node_by_id = {n["id"]: n for n in nodes}

    apps = [n for n in nodes if n["label"] == "Application"]
    app_summaries: list[dict[str, Any]] = []

    for app in apps:
        aid = app["id"]
        debt_edge = next((e for e in edges if e["type"] == "MEASURES" and e["source"] == aid), None)
        debt_node = node_by_id.get(debt_edge["target"]) if debt_edge else None
        debt_props = debt_node.get("properties", {}) if debt_node else {}

        techs = []
        for e in edges:
            if e["type"] == "RUNS_ON" and e["source"] == aid and e["target"] in node_by_id:
                tp = node_by_id[e["target"]].get("properties", {})
                techs.append(
                    {
                        "name": node_by_id[e["target"]].get("name"),
                        "version": tp.get("version"),
                        "lifecycleStatus": tp.get("lifecycleStatus"),
                        "endOfSupportDate": tp.get("endOfSupportDate"),
                    }
                )

        incidents = [
            node_by_id[e["source"]].get("properties", {})
            for e in edges
            if e["type"] == "AFFECTS" and e["target"] == aid and e["source"] in node_by_id
        ]
        annual_spend = sum(
            float(e.get("properties", {}).get("allocatedAnnualCost") or 0)
            for e in edges
            if e["type"] == "ALLOCATED_TO" and e["target"] == aid
        )
        in_deps = sum(1 for e in edges if e["type"] == "DEPENDS_ON" and e["target"] == aid)
        out_deps = sum(1 for e in edges if e["type"] == "DEPENDS_ON" and e["source"] == aid)
        caps = [
            node_by_id[e["target"]].get("name")
            for e in edges
            if e["type"] == "SUPPORTS" and e["source"] == aid and e["target"] in node_by_id
        ]

        app_summaries.append(
            {
                "appId": app.get("properties", {}).get("appId") or aid,
                "name": app.get("name"),
                "maintainabilityRating": debt_props.get("maintainabilityRating"),
                "debtRatioPercent": debt_props.get("technicalDebtRatioPercent"),
                "debtHours": debt_props.get("technicalDebtHours"),
                "coveragePercent": debt_props.get("coveragePercent"),
                "technologies": techs,
                "incidentCount": len(incidents),
                "criticalOrActiveIncidents": sum(
                    1
                    for i in incidents
                    if str(i.get("severity") or "").lower() == "critical" or i.get("active") is True
                ),
                "allocatedAnnualCost": round(annual_spend, 2),
                "inboundDependencies": in_deps,
                "outboundDependencies": out_deps,
                "capabilities": caps[:5],
            }
        )

    return {
        "kpis": kpis,
        "applications": app_summaries,
    }


def _strip_json_fences(raw: str) -> str:
    text = raw.strip()
    fence_match = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.DOTALL)
    if fence_match:
        return fence_match.group(1)
    first_brace = text.find("{")
    last_brace = text.rfind("}")
    if first_brace != -1 and last_brace != -1 and last_brace > first_brace:
        return text[first_brace : last_brace + 1]
    return text


def _normalize_cards(raw_cards: dict[str, Any], fallback_cards: dict[str, Any]) -> dict[str, Any]:
    normalized: dict[str, Any] = {}
    for key in CARD_KEYS:
        candidate = raw_cards.get(key) if isinstance(raw_cards, dict) else None
        fb = fallback_cards[key]
        if not isinstance(candidate, dict):
            normalized[key] = fb
            continue
        severity = str(candidate.get("severity") or fb["severity"]).lower()
        if severity not in ("critical", "high", "medium", "low"):
            severity = fb["severity"]
        bullets = candidate.get("bullets")
        clean_bullets = (
            [str(b) for b in bullets if str(b).strip()][:3]
            if isinstance(bullets, list) and len(bullets) > 0
            else fb["bullets"]
        )
        normalized[key] = {
            "title": str(candidate.get("title") or DEFAULT_TITLES[key]),
            "severity": severity,
            "badge": str(candidate.get("badge") or fb["badge"]),
            "headline": str(candidate.get("headline") or fb["headline"]),
            "bullets": clean_bullets,
        }
    return normalized


def compute_fallback_insights(
    graph_data: dict[str, Any],
    neighborhood: dict[str, Any] | None = None,
) -> dict[str, Any]:
    if neighborhood:
        focus = neighborhood["focusNode"]
        inbound = neighborhood["inbound"]
        outbound = neighborhood["outbound"]
        props = focus.get("properties", {})

        in_names = [
            f"{item['node']['name']} ({item['relationship']})"
            for item in inbound
            if item.get("node")
        ]
        out_names = [
            f"{item['node']['name']} ({item['relationship']})"
            for item in outbound
            if item.get("node")
        ]

        debt_nodes = [
            item["node"]
            for item in [*inbound, *outbound]
            if item.get("node") and item["node"]["label"] == "TechnicalDebt"
        ]
        tech_nodes = [
            item["node"]
            for item in [*inbound, *outbound]
            if item.get("node") and item["node"]["label"] == "Technology"
        ]
        inc_nodes = [
            item["node"]
            for item in [*inbound, *outbound]
            if item.get("node") and item["node"]["label"] == "Incident"
        ]
        cost_edges = [
            item
            for item in inbound
            if item["relationship"] == "ALLOCATED_TO"
        ]
        dep_edges = [
            item
            for item in [*inbound, *outbound]
            if item["relationship"] == "DEPENDS_ON"
        ]

        total_cost = sum(
            float(item.get("edgeProperties", {}).get("allocatedAnnualCost") or 0)
            for item in cost_edges
        )
        eos_tech = [
            t
            for t in tech_nodes
            if "out of support" in str(t.get("properties", {}).get("lifecycleStatus") or "").lower()
            or str(t.get("properties", {}).get("endOfSupportDate") or "").strip() != ""
        ]
        crit_inc = [
            i
            for i in inc_nodes
            if str(i.get("properties", {}).get("severity") or "").lower() == "critical"
            or i.get("properties", {}).get("active") is True
        ]

        td_props = debt_nodes[0].get("properties", {}) if debt_nodes else {}
        td_rating = td_props.get("maintainabilityRating") or props.get("maintainabilityRating") or "N/A"
        td_ratio = td_props.get("technicalDebtRatioPercent") or props.get("technicalDebtRatioPercent")

        return {
            "summary": (
                f"Inspecting {focus['label']} '{focus['name']}' with {len(inbound)} inbound "
                f"and {len(outbound)} outbound graph connections."
            ),
            "cards": {
                "modernization_priority": {
                    "title": "Modernization Priority",
                    "severity": "high" if td_rating in ("D", "E") or crit_inc else "medium",
                    "badge": f"Rating {td_rating}" if td_rating != "N/A" else f"{len(inbound) + len(outbound)} links",
                    "headline": (
                        f"Debt ratio {td_ratio}% (Rating {td_rating}) with {len(inc_nodes)} linked incidents"
                        if td_ratio is not None
                        else f"{focus['label']} connected to {len(inbound)} inbound & {len(outbound)} outbound nodes"
                    ),
                    "bullets": [
                        f"Inbound connections: {', '.join(in_names[:3]) or 'None'}",
                        f"Outbound connections: {', '.join(out_names[:3]) or 'None'}",
                    ],
                },
                "tech_obsolescence": {
                    "title": "Tech Obsolescence Risk",
                    "severity": "critical" if any("out of support" in str(t.get("properties", {}).get("lifecycleStatus") or "").lower() for t in tech_nodes) else ("medium" if eos_tech else "low"),
                    "badge": f"{len(eos_tech)} EOS tracked" if tech_nodes else str(props.get("lifecycleStatus") or "N/A"),
                    "headline": (
                        f"{len(tech_nodes)} connected technologies ({len(eos_tech)} with EOS dates)"
                        if tech_nodes
                        else f"Status: {props.get('lifecycleStatus') or 'No direct technology EOS risk'}"
                    ),
                    "bullets": (
                        [
                            f"{t['name']} {t.get('properties', {}).get('version') or ''} — {t.get('properties', {}).get('lifecycleStatus') or 'Supported'} (EOS: {t.get('properties', {}).get('endOfSupportDate') or 'N/A'})"
                            for t in tech_nodes[:2]
                        ]
                        or [f"Node properties reviewed for {focus['name']}."]
                    ),
                },
                "cost_optimization": {
                    "title": "Cost Optimization",
                    "severity": "high" if total_cost >= 1_000_000 else "low",
                    "badge": f"${total_cost:,.0f}/yr" if total_cost > 0 else "Shared/Indirect",
                    "headline": (
                        f"${total_cost:,.0f}/yr allocated across {len(cost_edges)} cost item(s)"
                        if total_cost > 0
                        else "No direct CostItem allocation edges on this node"
                    ),
                    "bullets": (
                        [
                            f"{item['node']['name']}: ${float(item.get('edgeProperties', {}).get('allocatedAnnualCost') or 0):,.0f} ({item.get('edgeProperties', {}).get('allocationPercent')}%)"
                            for item in cost_edges[:2]
                            if item.get("node")
                        ]
                        or ["Inspect connected Application nodes for license and cloud allocations."]
                    ),
                },
                "dependency_hotspots": {
                    "title": "Dependency Hotspots",
                    "severity": "high" if len(dep_edges) >= 3 or crit_inc else "medium",
                    "badge": f"{len(dep_edges)} DEPENDS_ON",
                    "headline": f"{len(dep_edges)} application dependency links and {len(crit_inc)} critical/active incidents",
                    "bullets": [
                        f"Dependencies: {', '.join(item['node']['name'] for item in dep_edges[:3] if item.get('node')) or 'None'}",
                        f"Critical/Active incidents: {', '.join(i.get('properties', {}).get('number', '') for i in crit_inc[:3]) or 'None'}",
                    ],
                },
            },
        }

    # Portfolio-wide deterministic fallback
    portfolio = build_portfolio_evidence(graph_data)
    apps = portfolio["applications"]
    kpis = portfolio["kpis"]

    top_debt = sorted(apps, key=lambda a: float(a.get("debtRatioPercent") or 0), reverse=True)[:2]
    eos_apps = [
        a
        for a in apps
        if any(
            "out of support" in str(t.get("lifecycleStatus") or "").lower()
            for t in a["technologies"]
        )
    ]
    top_cost = sorted(apps, key=lambda a: float(a.get("allocatedAnnualCost") or 0), reverse=True)[:2]
    top_hubs = sorted(
        apps,
        key=lambda a: a["inboundDependencies"] + a["outboundDependencies"],
        reverse=True,
    )[:2]

    return {
        "summary": (
            f"Live Neo4j graph monitors {kpis.get('totalApplications', 0)} applications, "
            f"${float(kpis.get('totalAnnualSpend', 0)):,.0f} annual spend, and "
            f"{kpis.get('outOfSupportTech', 0)} out-of-support or expiring technologies."
        ),
        "cards": {
            "modernization_priority": {
                "title": "Modernization Priority",
                "severity": "high",
                "badge": f"{kpis.get('avgDebtRatio', 0)}% avg debt",
                "headline": (
                    f"{top_debt[0]['name']} leads debt at {top_debt[0]['debtRatioPercent']}% (Rating {top_debt[0]['maintainabilityRating']})"
                    if top_debt
                    else "Portfolio technical debt ranked"
                ),
                "bullets": [
                    f"{a['name']} ({a['appId']}): {a['debtRatioPercent']}% ratio, {int(a['debtHours'] or 0):,} hrs, Rating {a['maintainabilityRating']}"
                    for a in top_debt
                ],
            },
            "tech_obsolescence": {
                "title": "Tech Obsolescence Risk",
                "severity": "critical" if eos_apps else "medium",
                "badge": f"{kpis.get('outOfSupportTech', 0)} EOS / expiring",
                "headline": (
                    f"{len(eos_apps)} app(s) already running Out of Support software"
                    if eos_apps
                    else f"{kpis.get('outOfSupportTech', 0)} technologies approaching end of support"
                ),
                "bullets": (
                    [
                        f"{a['name']} ({a['appId']}) runs Out of Support stack"
                        for a in eos_apps[:2]
                    ]
                    or ["Review .NET 8 (EOS 10-11-2026) and Spring Boot 2.7/3.2 upgrade paths."]
                ),
            },
            "cost_optimization": {
                "title": "Cost Optimization",
                "severity": "medium",
                "badge": f"${float(kpis.get('totalAnnualSpend', 0)) / 1_000_000:.2f}M/yr",
                "headline": (
                    f"Top 2 apps account for ${sum(a['allocatedAnnualCost'] for a in top_cost):,.0f}/yr"
                    if top_cost
                    else "Annual spend concentration analyzed"
                ),
                "bullets": [
                    f"{a['name']} ({a['appId']}): ${a['allocatedAnnualCost']:,.0f}/yr allocated"
                    for a in top_cost
                ],
            },
            "dependency_hotspots": {
                "title": "Dependency Hotspots",
                "severity": "high",
                "badge": f"{kpis.get('criticalDependencies', 0)} critical links",
                "headline": (
                    f"{top_hubs[0]['name']} is the highest-coupling hub ({top_hubs[0]['inboundDependencies']} in / {top_hubs[0]['outboundDependencies']} out)"
                    if top_hubs
                    else "Dependency hubs mapped"
                ),
                "bullets": [
                    f"{a['name']} ({a['appId']}): {a['inboundDependencies']} inbound, {a['outboundDependencies']} outbound, {a['criticalOrActiveIncidents']} critical/active incidents"
                    for a in top_hubs
                ],
            },
        },
    }


def generate_insights(node_id: str | None = None) -> dict[str, Any]:
    started = time.perf_counter()
    graph_data = fetch_graph_data()
    neighborhood = extract_node_neighborhood(graph_data, node_id) if node_id else None

    if node_id and not neighborhood:
        raise ValueError(f"Node {node_id!r} was not found in the Neo4j graph.")

    fallback = compute_fallback_insights(graph_data, neighborhood)
    scope = "node" if neighborhood else "portfolio"
    focus_node = (
        {
            "id": neighborhood["focusNode"]["id"],
            "label": neighborhood["focusNode"]["label"],
            "name": neighborhood["focusNode"]["name"],
        }
        if neighborhood
        else None
    )

    llm_cfg = get_llm_config(mask_secrets=False)
    engine = "live-graph-heuristic"
    model_name = "rule-based"
    summary = fallback["summary"]
    cards = fallback["cards"]

    if is_llm_configured():
        evidence = (
            {"scope": "node", **neighborhood}
            if neighborhood
            else {"scope": "portfolio", **build_portfolio_evidence(graph_data)}
        )
        try:
            llm, provider, active_model = _create_llm()
            system_prompt = _load_insights_prompt()
            user_prompt = (
                "Analyze the following live Neo4j graph evidence and return the 4-card JSON insights.\n\n"
                f"{json.dumps(evidence, indent=2, default=str)}"
            )
            response = llm.invoke(
                [
                    SystemMessage(content=system_prompt),
                    HumanMessage(content=user_prompt),
                ]
            )
            raw_content = _extract_chunk_text(response.content) or (
                response.content
                if isinstance(response.content, str)
                else json.dumps(response.content)
            )
            parsed = json.loads(_strip_json_fences(raw_content))
            if isinstance(parsed, dict):
                summary = str(parsed.get("summary") or fallback["summary"])
                cards = _normalize_cards(parsed.get("cards", {}), fallback["cards"])
                engine = f"llm-{provider}"
                model_name = active_model
        except Exception as exc:
            record_trace(
                {
                    "threadId": f"insights:{node_id or 'portfolio'}",
                    "status": "insights_llm_fallback",
                    "engine": f"llm-{llm_cfg.get('provider')}",
                    "model": get_active_model_name(llm_cfg),
                    "error": str(exc),
                }
            )

    latency_ms = int((time.perf_counter() - started) * 1000)
    trace_id = record_trace(
        {
            "threadId": f"insights:{node_id or 'portfolio'}",
            "status": "ok",
            "scope": scope,
            "focusNode": focus_node,
            "engine": engine,
            "model": model_name,
            "latencyMs": latency_ms,
            "summary": summary,
        }
    )

    return {
        "scope": scope,
        "focusNode": focus_node,
        "inboundCount": neighborhood["inboundCount"] if neighborhood else 0,
        "outboundCount": neighborhood["outboundCount"] if neighborhood else 0,
        "engine": engine,
        "model": model_name,
        "latencyMs": latency_ms,
        "traceId": trace_id,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "summary": summary,
        "cards": cards,
    }
