from __future__ import annotations

from typing import Any


def _fmt_currency(amount: float) -> str:
    return f"${amount:,.0f}"


def answer_from_graph(query: str, data: dict[str, Any]) -> str:
    q = query.strip().lower()
    nodes: list[dict[str, Any]] = data.get("nodes", [])
    edges: list[dict[str, Any]] = data.get("edges", [])
    kpis: dict[str, Any] = data.get("kpis", {})

    node_by_id = {n["id"]: n for n in nodes}
    apps = [n for n in nodes if n["label"] == "Application"]
    techs = [n for n in nodes if n["label"] == "Technology"]
    debts = [n for n in nodes if n["label"] == "TechnicalDebt"]
    incidents = [n for n in nodes if n["label"] == "Incident"]
    costs = [n for n in nodes if n["label"] == "CostItem"]

    # 1. Specific Application match
    matched_app = next(
        (
            app
            for app in apps
            if (
                str(app["properties"].get("appId") or "").lower()
                and str(app["properties"].get("appId") or "").lower() in q
            )
            or (len(app["name"]) > 3 and app["name"].lower() in q)
        ),
        None,
    )

    if matched_app:
        app_id = str(matched_app["properties"].get("appId") or matched_app["id"])
        outgoing_deps = [
            f"{node_by_id.get(e['target'], {}).get('name', e['target'])} "
            f"({e['properties'].get('protocol') or e['properties'].get('interfaceType') or 'link'}, "
            f"{e['properties'].get('criticality') or 'Standard'})"
            for e in edges
            if e["type"] == "DEPENDS_ON" and e["source"] == matched_app["id"]
        ]
        incoming_deps = [
            f"{node_by_id.get(e['source'], {}).get('name', e['source'])} "
            f"({e['properties'].get('criticality') or 'Standard'})"
            for e in edges
            if e["type"] == "DEPENDS_ON" and e["target"] == matched_app["id"]
        ]
        tech_stack = []
        for e in edges:
            if e["type"] == "RUNS_ON" and e["source"] == matched_app["id"]:
                t = node_by_id.get(e["target"], {})
                t_name = t.get("name", e["target"])
                t_ver = t.get("properties", {}).get("version") or ""
                t_status = t.get("properties", {}).get("lifecycleStatus") or ""
                tech_stack.append(f"{t_name} {t_ver} [{t_status}]".strip())

        td_edge = next(
            (e for e in edges if e["type"] == "MEASURES" and e["source"] == matched_app["id"]),
            None,
        )
        td_node = node_by_id.get(td_edge["target"]) if td_edge else None
        app_incidents = [
            node_by_id[e["source"]]
            for e in edges
            if e["type"] == "AFFECTS" and e["target"] == matched_app["id"] and e["source"] in node_by_id
        ]
        app_spend = sum(
            float(e["properties"].get("allocatedAnnualCost") or 0)
            for e in edges
            if e["type"] == "ALLOCATED_TO" and e["target"] == matched_app["id"]
        )

        td_line = (
            f"- **Technical Debt:** Rating **{td_node['properties'].get('maintainabilityRating')}**, "
            f"{int(td_node['properties'].get('technicalDebtHours') or 0):,} hrs "
            f"({td_node['properties'].get('technicalDebtRatioPercent')}% ratio, "
            f"{td_node['properties'].get('coveragePercent')}% coverage)"
            if td_node
            else "- **Technical Debt:** No record"
        )
        active_cnt = sum(1 for i in app_incidents if i["properties"].get("active") is True)
        crit_cnt = sum(
            1
            for i in app_incidents
            if str(i["properties"].get("severity") or "").lower() == "critical"
        )

        return "\n".join(
            [
                f"**{matched_app['name']}** (`{app_id}`)",
                f"- **Annual Allocated Cost:** {_fmt_currency(app_spend)}",
                td_line,
                f"- **Tech Stack ({len(tech_stack)}):** {', '.join(tech_stack) if tech_stack else 'None recorded'}",
                f"- **Depends On ({len(outgoing_deps)}):** {'; '.join(outgoing_deps) if outgoing_deps else 'None'}",
                f"- **Depended On By ({len(incoming_deps)}):** {'; '.join(incoming_deps) if incoming_deps else 'None'}",
                f"- **Incidents ({len(app_incidents)}):** {active_cnt} active, {crit_cnt} critical",
            ]
        )

    # 2. Technical Debt
    if any(k in q for k in ("debt", "maintainability", "smell", "coverage")):
        ranked = []
        for td in debts:
            edge = next((e for e in edges if e["type"] == "MEASURES" and e["target"] == td["id"]), None)
            app = node_by_id.get(edge["source"]) if edge else None
            ranked.append(
                {
                    "appName": app["name"] if app else td["name"],
                    "appId": str(app["properties"].get("appId") or "") if app else "",
                    "hours": int(td["properties"].get("technicalDebtHours") or 0),
                    "ratio": float(td["properties"].get("technicalDebtRatioPercent") or 0),
                    "rating": str(td["properties"].get("maintainabilityRating") or "-"),
                }
            )
        ranked.sort(key=lambda x: x["ratio"], reverse=True)
        lines = [
            f"Across **{len(debts)} applications**, total technical debt is "
            f"**{int(kpis.get('totalTechDebtHours', 0)):,} hours** "
            f"(average debt ratio **{kpis.get('avgDebtRatio', 0)}%**).",
            "",
            "**Highest Technical Debt Ratio:**",
        ]
        for idx, item in enumerate(ranked[:5], start=1):
            lines.append(
                f"{idx}. **{item['appName']}** ({item['appId']}) — "
                f"**{item['ratio']}%** ratio, Rating **{item['rating']}**, {item['hours']:,} hrs"
            )
        return "\n".join(lines)

    # 3. Technology / Support Lifecycle
    if any(k in q for k in ("tech", "support", "eos", "legacy", "risk", "eol")):
        out_of_support = [
            t
            for t in techs
            if "out of support" in str(t["properties"].get("lifecycleStatus") or "").lower()
        ]
        flagged = [
            t
            for t in techs
            if any(
                s in str(t["properties"].get("lifecycleStatus") or "").lower()
                for s in ("out of support", "extended")
            )
            or str(t["properties"].get("endOfSupportDate") or "").strip() != ""
        ]
        target_list = (out_of_support or flagged)[:8]
        lines = [
            f"Tracking **{len(techs)} technology nodes**, with **{kpis.get('outOfSupportTech', 0)}** "
            "out-of-support or expiring within 12 months.",
            "",
            "**Technologies Requiring Lifecycle Attention:**",
        ]
        for t in target_list:
            apps_using = [
                node_by_id.get(e["source"], {}).get("name", e["source"])
                for e in edges
                if e["type"] == "RUNS_ON" and e["target"] == t["id"]
            ]
            eos = t["properties"].get("endOfSupportDate") or "N/A"
            lines.append(
                f"- **{t['name']} {t['properties'].get('version') or ''}** "
                f"({t['properties'].get('lifecycleStatus')}, EOS: {eos}) → used by {', '.join(apps_using)}"
            )
        return "\n".join(lines)

    # 4. Incidents
    if any(k in q for k in ("incident", "outage", "critical", "active")):
        active = [i for i in incidents if i["properties"].get("active") is True]
        critical = [
            i
            for i in incidents
            if str(i["properties"].get("severity") or "").lower() == "critical"
        ]
        lines = [
            f"There are **{len(incidents)} incidents** in the Neo4j graph "
            f"(**{len(critical)} Critical**, **{len(active)} currently Active / In Progress**).",
            "",
            "**Active Incidents:**",
        ]
        if active:
            for i in active:
                p = i["properties"]
                lines.append(
                    f"- **{p.get('number')}** — {p.get('shortDescription')} "
                    f"(*{p.get('state')}*, {p.get('priority')}, assigned to {p.get('assignmentGroup')})"
                )
        else:
            lines.append("- None")
        lines.extend(["", "**Critical Incidents:**"])
        for i in critical[:5]:
            p = i["properties"]
            lines.append(
                f"- **{p.get('number')}** — {p.get('shortDescription')} ({p.get('daysToResolve')}d to resolve)"
            )
        return "\n".join(lines)

    # 5. Costs
    if any(k in q for k in ("cost", "spend", "budget", "license", "money")):
        app_spend_map: dict[str, float] = {}
        for e in edges:
            if e["type"] == "ALLOCATED_TO":
                amt = float(e["properties"].get("allocatedAnnualCost") or 0)
                app_spend_map[e["target"]] = app_spend_map.get(e["target"], 0.0) + amt
        top_apps = sorted(
            [
                (node_by_id.get(nid, {}).get("name", nid), total)
                for nid, total in app_spend_map.items()
            ],
            key=lambda x: x[1],
            reverse=True,
        )[:5]
        shared = [c for c in costs if c["properties"].get("sharedCost") is True]
        lines = [
            f"Total annual IT spend across **{len(costs)} cost items** is "
            f"**{_fmt_currency(float(kpis.get('totalAnnualSpend', 0)))}**.",
            "",
            "**Top 5 Applications by Total Allocated Spend:**",
        ]
        for idx, (name, total) in enumerate(top_apps, start=1):
            lines.append(f"{idx}. **{name}** — {_fmt_currency(total)}/yr")
        if shared:
            shared_desc = ", ".join(
                f"{c['name']} ({_fmt_currency(float(c['properties'].get('totalAnnualCost') or 0))})"
                for c in shared
            )
            lines.extend(["", f"**Shared Cost Pools:** {shared_desc}"])
        return "\n".join(lines)

    # 6. Dependencies
    if any(k in q for k in ("depend", "hub", "integration", "connected")):
        degree: dict[str, dict[str, int]] = {}
        for e in edges:
            if e["type"] != "DEPENDS_ON":
                continue
            degree.setdefault(e["source"], {"in": 0, "out": 0})["out"] += 1
            degree.setdefault(e["target"], {"in": 0, "out": 0})["in"] += 1
        hubs = sorted(
            [
                (
                    node_by_id.get(nid, {}).get("name", nid),
                    d["in"],
                    d["out"],
                    d["in"] + d["out"],
                )
                for nid, d in degree.items()
            ],
            key=lambda x: x[3],
            reverse=True,
        )[:5]
        lines = [
            f"There are **{kpis.get('totalDependencies', 0)} application dependencies** "
            f"(**{kpis.get('criticalDependencies', 0)} Critical**).",
            "",
            "**Most Connected Application Hubs:**",
        ]
        for idx, (name, inc, out, total) in enumerate(hubs, start=1):
            lines.append(f"{idx}. **{name}** — {total} links ({inc} inbound, {out} outbound)")
        return "\n".join(lines)

    # Default portfolio summary
    return "\n".join(
        [
            "Here is a live snapshot from your **Neo4j Graph**:",
            f"- **Applications:** {kpis.get('totalApplications', 0)}",
            f"- **Annual IT Spend:** {_fmt_currency(float(kpis.get('totalAnnualSpend', 0)))}",
            f"- **Technical Debt:** {int(kpis.get('totalTechDebtHours', 0)):,} hrs (avg ratio {kpis.get('avgDebtRatio', 0)}%)",
            f"- **Incidents:** {kpis.get('totalIncidents', 0)} total ({kpis.get('criticalIncidents', 0)} critical)",
            f"- **Dependencies:** {kpis.get('totalDependencies', 0)} total ({kpis.get('criticalDependencies', 0)} critical)",
            f"- **Technologies:** {kpis.get('totalTechnologies', 0)} ({kpis.get('outOfSupportTech', 0)} out-of-support or expiring within 12m)",
            "",
            "Try asking about a specific app (e.g. `APP-ERP-001`), **technical debt**, **out-of-support technologies**, **active incidents**, **dependencies**, or **annual spend**.",
        ]
    )
