from __future__ import annotations

import json
from typing import Any

from langchain_core.tools import tool

from backend.neo4j_client import run_read_only_cypher as _exec_read_only_cypher
from backend.skills.loader import list_skills, load_skill_content


def _json_dumps(data: Any) -> str:
    return json.dumps(data, indent=2, default=str)


@tool
def get_graph_schema() -> str:
    """Return node labels, relationship types, and property keys currently stored in Neo4j."""
    try:
        node_schema = _exec_read_only_cypher(
            """
            MATCH (n)
            UNWIND labels(n) AS label
            WITH label, keys(n) AS propKeys
            UNWIND propKeys AS propKey
            RETURN label, collect(DISTINCT propKey) AS properties
            ORDER BY label
            """,
            limit=50,
        )
        rel_schema = _exec_read_only_cypher(
            """
            MATCH (s)-[r]->(t)
            WITH type(r) AS relType, labels(s)[0] AS fromLabel, labels(t)[0] AS toLabel, keys(r) AS propKeys
            UNWIND (CASE WHEN size(propKeys) = 0 THEN [null] ELSE propKeys END) AS propKey
            RETURN relType, fromLabel, toLabel, collect(DISTINCT propKey) AS properties
            ORDER BY relType, fromLabel, toLabel
            """,
            limit=50,
        )
        return _json_dumps({"nodes": node_schema, "relationships": rel_schema})
    except Exception as exc:
        return f"Error inspecting Neo4j schema: {exc}"


@tool
def run_read_only_cypher(cypher: str) -> str:
    """Execute a read-only Cypher query against Neo4j (max 50 rows) and return JSON results."""
    try:
        rows = _exec_read_only_cypher(cypher, limit=50)
        return _json_dumps({"rowCount": len(rows), "rows": rows})
    except Exception as exc:
        return f"Cypher execution error: {exc}"


@tool
def get_application_360(app_id: str) -> str:
    """Fetch complete 360-degree graph evidence for an application (capabilities, dependencies, tech stack, technical debt, incidents, costs, owning team, repositories)."""
    clean_id = app_id.strip()
    try:
        rows = _exec_read_only_cypher(
            """
            MATCH (a:Application {appId: $appId})
            OPTIONAL MATCH (a)-[sup:SUPPORTS]->(cap:BusinessCapability)
            OPTIONAL MATCH (a)-[outRel:DEPENDS_ON]->(outApp:Application)
            OPTIONAL MATCH (inApp:Application)-[inRel:DEPENDS_ON]->(a)
            OPTIONAL MATCH (a)-[run:RUNS_ON]->(tech:Technology)
            OPTIONAL MATCH (a)-[:MEASURES]->(td:TechnicalDebt)
            OPTIONAL MATCH (inc:Incident)-[aff:AFFECTS]->(a)
            OPTIONAL MATCH (ci:CostItem)-[alloc:ALLOCATED_TO]->(a)
            OPTIONAL MATCH (tm:Team)-[:OWNS]->(a)
            OPTIONAL MATCH (a)-[:HAS_REPOSITORY]->(repo:Repository)
            RETURN a.appId AS appId,
                   a.name AS appName,
                   collect(DISTINCT {
                       capabilityId: cap.capabilityId,
                       name: cap.name,
                       parent: cap.parentCapabilityName,
                       isPrimary: sup.isPrimary
                   }) AS capabilities,
                   collect(DISTINCT {
                       toAppId: outApp.appId,
                       toAppName: outApp.name,
                       interfaceType: outRel.interfaceType,
                       integrationPattern: outRel.integrationPattern,
                       protocol: outRel.protocol,
                       criticality: outRel.criticality,
                       active: outRel.active
                   }) AS dependsOn,
                   collect(DISTINCT {
                       fromAppId: inApp.appId,
                       fromAppName: inApp.name,
                       interfaceType: inRel.interfaceType,
                       protocol: inRel.protocol,
                       criticality: inRel.criticality,
                       active: inRel.active
                   }) AS dependedOnBy,
                   collect(DISTINCT {
                       technologyId: tech.technologyId,
                       name: tech.name,
                       category: tech.category,
                       version: tech.version,
                       vendor: tech.vendor,
                       lifecycleStatus: tech.lifecycleStatus,
                       endOfSupportDate: tech.endOfSupportDate,
                       usageType: run.usageType,
                       isPrimary: run.isPrimary
                   }) AS technologies,
                   collect(DISTINCT {
                       id: td.id,
                       loc: td.loc,
                       codeSmells: td.codeSmells,
                       coveragePercent: td.coveragePercent,
                       duplicatedCodePercent: td.duplicatedCodePercent,
                       technicalDebtHours: td.technicalDebtHours,
                       developmentEffortHours: td.developmentEffortHours,
                       technicalDebtRatioPercent: td.technicalDebtRatioPercent,
                       maintainabilityRating: td.maintainabilityRating
                   }) AS technicalDebt,
                   collect(DISTINCT {
                       number: inc.number,
                       shortDescription: inc.shortDescription,
                       severity: inc.severity,
                       priority: inc.priority,
                       state: inc.state,
                       active: inc.active,
                       daysToResolve: inc.daysToResolve,
                       impactType: aff.impactType,
                       primaryImpact: aff.primaryImpact
                   }) AS incidents,
                   collect(DISTINCT {
                       costItemId: ci.costItemId,
                       name: ci.name,
                       type: ci.type,
                       sharedCost: ci.sharedCost,
                       allocationPercent: alloc.allocationPercent,
                       allocatedAnnualCost: alloc.allocatedAnnualCost,
                       currency: ci.currency
                   }) AS costAllocations,
                   collect(DISTINCT {
                       teamName: tm.name,
                       lead: tm.lead
                   }) AS owningTeams,
                   collect(DISTINCT {
                       repositoryId: repo.repositoryId,
                       name: repo.name,
                       url: repo.url
                   }) AS repositories
            """,
            params={"appId": clean_id},
            limit=5,
        )
        if not rows:
            return f"No Application found with appId={clean_id!r}."

        record = rows[0]
        # Strip null placeholder dicts produced by OPTIONAL MATCH collect(DISTINCT {...})
        for key in (
            "capabilities",
            "dependsOn",
            "dependedOnBy",
            "technologies",
            "technicalDebt",
            "incidents",
            "costAllocations",
            "owningTeams",
            "repositories",
        ):
            items = record.get(key) or []
            record[key] = [
                item for item in items if any(v is not None for v in item.values())
            ]
        return _json_dumps(record)
    except Exception as exc:
        return f"Error fetching Application 360 for {clean_id!r}: {exc}"


@tool
def get_portfolio_modernization_matrix() -> str:
    """Return a cross-entity summary across all applications (tech debt, EOS risk tech, incidents, annual spend, dependency counts, owning team) for modernization ranking."""
    try:
        rows = _exec_read_only_cypher(
            """
            MATCH (a:Application)
            OPTIONAL MATCH (a)-[:MEASURES]->(td:TechnicalDebt)
            OPTIONAL MATCH (a)-[:RUNS_ON]->(t:Technology)
            OPTIONAL MATCH (inc:Incident)-[:AFFECTS]->(a)
            OPTIONAL MATCH (ci:CostItem)-[alloc:ALLOCATED_TO]->(a)
            OPTIONAL MATCH (a)-[outDep:DEPENDS_ON]->(:Application)
            OPTIONAL MATCH (:Application)-[inDep:DEPENDS_ON]->(a)
            OPTIONAL MATCH (tm:Team)-[:OWNS]->(a)
            WITH a,
                 head(collect(DISTINCT td)) AS tdNode,
                 collect(DISTINCT t) AS techList,
                 collect(DISTINCT inc) AS incList,
                 collect(DISTINCT {id: alloc.allocationId, cost: alloc.allocatedAnnualCost}) AS allocList,
                 count(DISTINCT outDep) AS outboundDeps,
                 count(DISTINCT inDep) AS inboundDeps,
                 collect(DISTINCT tm.name) AS teams
            RETURN a.appId AS appId,
                   a.name AS appName,
                   tdNode.maintainabilityRating AS maintainabilityRating,
                   tdNode.technicalDebtRatioPercent AS debtRatioPercent,
                   tdNode.technicalDebtHours AS debtHours,
                   tdNode.coveragePercent AS coveragePercent,
                   [tech IN techList WHERE tech IS NOT NULL | {
                       name: tech.name,
                       version: tech.version,
                       lifecycleStatus: tech.lifecycleStatus,
                       endOfSupportDate: tech.endOfSupportDate
                   }] AS technologies,
                   size([i IN incList WHERE i IS NOT NULL]) AS incidentCount,
                   size([i IN incList WHERE i IS NOT NULL AND (i.severity = 'Critical' OR i.active = true)]) AS criticalOrActiveIncidents,
                   reduce(s = 0.0, al IN allocList | s + coalesce(al.cost, 0.0)) AS totalAllocatedAnnualCost,
                   inboundDeps,
                   outboundDeps,
                   teams
            ORDER BY coalesce(tdNode.technicalDebtRatioPercent, 0.0) DESC, totalAllocatedAnnualCost DESC
            """,
            limit=50,
        )
        return _json_dumps({"applicationCount": len(rows), "applications": rows})
    except Exception as exc:
        return f"Error building portfolio modernization matrix: {exc}"


@tool
def list_available_skills() -> str:
    """List specialized domain analysis skills (rubrics/playbooks) available to load on demand."""
    return _json_dumps(list_skills())


@tool
def load_skill(skill_name: str) -> str:
    """Load a domain analysis skill markdown document by name (e.g., 'modernization_6r' or 'dependency_blast_radius')."""
    try:
        return load_skill_content(skill_name)
    except Exception as exc:
        return f"Error loading skill {skill_name!r}: {exc}"


TOOLS = [
    get_graph_schema,
    run_read_only_cypher,
    get_application_360,
    get_portfolio_modernization_matrix,
    list_available_skills,
    load_skill,
]
