from __future__ import annotations

import os
import re
from datetime import datetime
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from neo4j import Driver, GraphDatabase

ROOT_ENV_PATH = Path(__file__).resolve().parent.parent / ".env"

VALID_LABELS = (
    "Application",
    "BusinessCapability",
    "Technology",
    "TechnicalDebt",
    "Incident",
    "Team",
    "CostItem",
    "Repository",
)

VALID_RELS = {
    "SUPPORTS",
    "DEPENDS_ON",
    "RUNS_ON",
    "MEASURES",
    "AFFECTS",
    "OWNS",
    "ALLOCATED_TO",
    "HAS_REPOSITORY",
}


def _load_env() -> None:
    load_dotenv(ROOT_ENV_PATH, override=False)


def get_neo4j_config() -> tuple[str, str, str, str]:
    _load_env()
    uri = os.getenv("NEO4J_URI", "").strip()
    username = os.getenv("NEO4J_USERNAME", "neo4j").strip()
    password = os.getenv("NEO4J_PASSWORD", "").strip()
    database = os.getenv("NEO4J_DATABASE", "neo4j").strip() or "neo4j"
    return uri, username, password, database


def get_driver() -> tuple[Driver, str]:
    uri, username, password, database = get_neo4j_config()
    if not uri or not password or password == "your_password_here":
        raise RuntimeError(
            "Neo4j is not configured. Set NEO4J_URI and NEO4J_PASSWORD in .env."
        )
    driver = GraphDatabase.driver(uri, auth=(username, password))
    return driver, database


def check_connection() -> dict[str, Any]:
    uri, _, _, database = get_neo4j_config()
    try:
        driver, db = get_driver()
        with driver:
            driver.verify_connectivity()
        return {"connected": True, "uri": uri, "database": db}
    except Exception as exc:
        return {"connected": False, "uri": uri, "database": database, "error": str(exc)}


def _to_json_value(val: Any) -> Any:
    if val is None:
        return None
    if isinstance(val, (str, int, float, bool)):
        return val
    return str(val)


def _clean_props(raw: dict[str, Any]) -> dict[str, Any]:
    return {k: _to_json_value(v) for k, v in raw.items()}


def _derive_node_id(label: str, props: dict[str, Any], element_id: str) -> str:
    key_map = {
        "Application": "appId",
        "BusinessCapability": "capabilityId",
        "Technology": "technologyId",
        "TechnicalDebt": "id",
        "Incident": "number",
        "Team": "name",
        "CostItem": "costItemId",
        "Repository": "repositoryId",
    }
    key_field = key_map.get(label)
    val = props.get(key_field) if key_field else None
    return f"{label}:{val if val is not None else element_id}"


def _derive_node_name(label: str, props: dict[str, Any], fallback_id: str) -> str:
    name = props.get("name")
    if isinstance(name, str) and name.strip():
        return name.strip()
    if label == "Incident" and props.get("number"):
        short_desc = props.get("shortDescription")
        return f"{props['number']}: {short_desc}" if short_desc else str(props["number"])
    if label == "TechnicalDebt" and props.get("id"):
        rating = props.get("maintainabilityRating") or "TD"
        return f"{props['id']} ({rating})"
    for field in ("appId", "capabilityId", "technologyId", "costItemId", "repositoryId"):
        if props.get(field):
            return str(props[field])
    return fallback_id


def compute_kpis(nodes: list[dict[str, Any]], edges: list[dict[str, Any]]) -> dict[str, Any]:
    apps = [n for n in nodes if n["label"] == "Application"]
    cost_items = [n for n in nodes if n["label"] == "CostItem"]
    debt_nodes = [n for n in nodes if n["label"] == "TechnicalDebt"]
    incidents = [n for n in nodes if n["label"] == "Incident"]
    technologies = [n for n in nodes if n["label"] == "Technology"]
    dependencies = [e for e in edges if e["type"] == "DEPENDS_ON"]

    total_annual_spend = sum(
        float(ci["properties"].get("totalAnnualCost") or 0) for ci in cost_items
    )
    if total_annual_spend == 0:
        total_annual_spend = sum(
            float(e["properties"].get("allocatedAnnualCost") or 0)
            for e in edges
            if e["type"] == "ALLOCATED_TO"
        )

    total_tech_debt_hours = sum(
        int(td["properties"].get("technicalDebtHours") or 0) for td in debt_nodes
    )
    ratios = [
        float(td["properties"]["technicalDebtRatioPercent"])
        for td in debt_nodes
        if td["properties"].get("technicalDebtRatioPercent") is not None
    ]
    avg_debt_ratio = round(sum(ratios) / len(ratios), 2) if ratios else 0.0

    critical_incidents = sum(
        1
        for inc in incidents
        if str(inc["properties"].get("severity") or "").lower() == "critical"
        or "critical" in str(inc["properties"].get("priority") or "").lower()
    )

    critical_dependencies = sum(
        1
        for dep in dependencies
        if str(dep["properties"].get("criticality") or "").lower() == "critical"
    )

    now = datetime.now()
    try:
        one_year_out = now.replace(year=now.year + 1)
    except ValueError:
        one_year_out = now.replace(month=2, day=28, year=now.year + 1)

    out_of_support_tech = 0
    for tech in technologies:
        status = str(tech["properties"].get("lifecycleStatus") or "").lower()
        eos = str(tech["properties"].get("endOfSupportDate") or "").strip()
        if "out of support" in status:
            out_of_support_tech += 1
            continue
        if eos:
            try:
                dt = datetime.strptime(eos, "%d-%m-%Y")
                if dt <= one_year_out:
                    out_of_support_tech += 1
            except ValueError:
                pass

    return {
        "totalApplications": len(apps),
        "totalAnnualSpend": round(total_annual_spend, 2),
        "totalTechDebtHours": total_tech_debt_hours,
        "avgDebtRatio": avg_debt_ratio,
        "totalIncidents": len(incidents),
        "criticalIncidents": critical_incidents,
        "totalDependencies": len(dependencies),
        "criticalDependencies": critical_dependencies,
        "totalTechnologies": len(technologies),
        "outOfSupportTech": out_of_support_tech,
    }


def fetch_graph_data() -> dict[str, Any]:
    driver, database = get_driver()
    with driver:
        driver.verify_connectivity()
        with driver.session(database=database) as session:
            node_rows = session.run(
                "MATCH (n) RETURN elementId(n) AS eid, labels(n) AS labels, properties(n) AS props"
            )
            eid_to_id: dict[str, str] = {}
            nodes: list[dict[str, Any]] = []

            for record in node_rows:
                eid = str(record["eid"])
                labels = list(record["labels"] or [])
                label = next((lbl for lbl in labels if lbl in VALID_LABELS), None)
                if not label:
                    continue
                props = _clean_props(dict(record["props"] or {}))
                node_id = _derive_node_id(label, props, eid)
                node_name = _derive_node_name(label, props, node_id)
                eid_to_id[eid] = node_id
                nodes.append(
                    {
                        "id": node_id,
                        "label": label,
                        "name": node_name,
                        "properties": props,
                    }
                )

            rel_rows = session.run(
                "MATCH (s)-[r]->(t) "
                "RETURN elementId(r) AS rid, elementId(s) AS sid, elementId(t) AS tid, "
                "type(r) AS rtype, properties(r) AS props"
            )
            edges: list[dict[str, Any]] = []
            for record in rel_rows:
                rtype = str(record["rtype"])
                if rtype not in VALID_RELS:
                    continue
                source = eid_to_id.get(str(record["sid"]))
                target = eid_to_id.get(str(record["tid"]))
                if not source or not target:
                    continue
                edges.append(
                    {
                        "id": f"{rtype}:{record['rid']}",
                        "source": source,
                        "target": target,
                        "type": rtype,
                        "properties": _clean_props(dict(record["props"] or {})),
                    }
                )

    return {
        "nodes": nodes,
        "edges": edges,
        "kpis": compute_kpis(nodes, edges),
        "source": "neo4j",
    }


_FORBIDDEN_CYPHER_RE = re.compile(
    r"\b(CREATE|MERGE|DELETE|DETACH|SET|REMOVE|DROP|FOREACH)\b|LOAD\s+CSV|CALL\s+dbms",
    re.IGNORECASE,
)


def _serialize_neo4j_value(val: Any) -> Any:
    if val is None or isinstance(val, (str, int, float, bool)):
        return val
    if isinstance(val, list):
        return [_serialize_neo4j_value(v) for v in val]
    if isinstance(val, dict):
        return {str(k): _serialize_neo4j_value(v) for k, v in val.items()}
    if hasattr(val, "items"):
        return {str(k): _serialize_neo4j_value(v) for k, v in dict(val).items()}
    return str(val)


def run_read_only_cypher(
    cypher: str,
    params: dict[str, Any] | None = None,
    limit: int = 50,
) -> list[dict[str, Any]]:
    query = cypher.strip()
    if not query:
        raise ValueError("Cypher query cannot be empty.")
    if _FORBIDDEN_CYPHER_RE.search(query):
        raise ValueError(
            "Write or administrative Cypher operations are not permitted. Only read-only queries are allowed."
        )

    driver, database = get_driver()
    with driver:
        driver.verify_connectivity()
        with driver.session(database=database) as session:
            result = session.run(query, parameters=params or {})
            rows: list[dict[str, Any]] = []
            for idx, record in enumerate(result):
                if idx >= limit:
                    break
                rows.append(
                    {k: _serialize_neo4j_value(v) for k, v in record.data().items()}
                )
            return rows

