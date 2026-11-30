"""
Load Intelligent Modernization Platform CSV datasets into Neo4j
according to the Enterprise Architecture Graph Model:

Node Labels:
  - Application
  - BusinessCapability
  - Technology
  - TechnicalDebt
  - Repository
  - Incident
  - Team
  - CostItem

Relationships:
  - (Application)-[:SUPPORTS]->(BusinessCapability)
  - (Application)-[:DEPENDS_ON]->(Application)
  - (Application)-[:RUNS_ON]->(Technology)
  - (Application)-[:MEASURES]->(TechnicalDebt)
  - (Application)-[:HAS_REPOSITORY]->(Repository)
  - (Incident)-[:AFFECTS]->(Application)
  - (Team)-[:OWNS]->(Application)
  - (CostItem)-[:ALLOCATED_TO]->(Application)
"""

from __future__ import annotations

import argparse
import csv
import os
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from neo4j import GraphDatabase


def parse_bool(value: str | None) -> bool | None:
    if value is None or value.strip() == "":
        return None
    return value.strip().upper() == "TRUE"


def parse_int(value: str | None) -> int | None:
    if value is None or value.strip() == "":
        return None
    return int(float(value.strip()))


def parse_float(value: str | None) -> float | None:
    if value is None or value.strip() == "":
        return None
    return float(value.strip())


def clean_str(value: str | None) -> str | None:
    if value is None:
        return None
    stripped = value.strip()
    return stripped if stripped != "" else None


def read_csv_rows(csv_path: Path) -> list[dict[str, str]]:
    if not csv_path.exists():
        print(f"  [skip] {csv_path.name} not found")
        return []
    with csv_path.open("r", encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


CONSTRAINTS = [
    "CREATE CONSTRAINT app_id_unique IF NOT EXISTS FOR (a:Application) REQUIRE a.appId IS UNIQUE",
    "CREATE CONSTRAINT cap_id_unique IF NOT EXISTS FOR (c:BusinessCapability) REQUIRE c.capabilityId IS UNIQUE",
    "CREATE CONSTRAINT tech_id_unique IF NOT EXISTS FOR (t:Technology) REQUIRE t.technologyId IS UNIQUE",
    "CREATE CONSTRAINT td_id_unique IF NOT EXISTS FOR (td:TechnicalDebt) REQUIRE td.id IS UNIQUE",
    "CREATE CONSTRAINT repo_id_unique IF NOT EXISTS FOR (r:Repository) REQUIRE r.repositoryId IS UNIQUE",
    "CREATE CONSTRAINT inc_num_unique IF NOT EXISTS FOR (i:Incident) REQUIRE i.number IS UNIQUE",
    "CREATE CONSTRAINT team_name_unique IF NOT EXISTS FOR (tm:Team) REQUIRE tm.name IS UNIQUE",
    "CREATE CONSTRAINT cost_id_unique IF NOT EXISTS FOR (ci:CostItem) REQUIRE ci.costItemId IS UNIQUE",
]


def create_constraints(session) -> None:
    print("Creating uniqueness constraints...")
    for stmt in CONSTRAINTS:
        session.run(stmt)


def clear_database(session) -> None:
    print("Clearing existing nodes and relationships...")
    session.run("MATCH (n) DETACH DELETE n")


def load_business_capabilities(session, datasets_dir: Path) -> None:
    raw = read_csv_rows(datasets_dir / "application_business_capabilities.csv")
    if not raw:
        return

    rows = [
        {
            "appId": clean_str(r.get("Application_ID")),
            "appName": clean_str(r.get("Application_Name")),
            "capabilityId": clean_str(r.get("Capability_ID")),
            "capabilityName": clean_str(r.get("Capability_Name")),
            "parentCapabilityId": clean_str(r.get("Parent_Capability_ID")),
            "parentCapabilityName": clean_str(r.get("Parent_Capability_Name")),
            "capabilityLevel": parse_int(r.get("Capability_Level")),
            "isPrimary": parse_bool(r.get("Is_Primary")),
            "status": clean_str(r.get("Status")),
        }
        for r in raw
        if clean_str(r.get("Application_ID")) and clean_str(r.get("Capability_ID"))
    ]

    cypher = """
    UNWIND $rows AS row
    MERGE (a:Application {appId: row.appId})
    SET a.name = COALESCE(row.appName, a.name)
    MERGE (c:BusinessCapability {capabilityId: row.capabilityId})
    SET c.name = row.capabilityName,
        c.parentCapabilityId = row.parentCapabilityId,
        c.parentCapabilityName = row.parentCapabilityName,
        c.capabilityLevel = row.capabilityLevel,
        c.status = row.status
    MERGE (a)-[r:SUPPORTS]->(c)
    SET r.isPrimary = row.isPrimary,
        r.status = row.status
    """
    session.run(cypher, rows=rows)
    print(f"  [ok] Loaded {len(rows)} (Application)-[:SUPPORTS]->(BusinessCapability) rows")


def load_dependencies(session, datasets_dir: Path) -> None:
    raw = read_csv_rows(datasets_dir / "application_dependencies.csv")
    if not raw:
        return

    rows = [
        {
            "dependencyId": clean_str(r.get("Dependency_ID")),
            "fromAppId": clean_str(r.get("fromAppId")),
            "toAppId": clean_str(r.get("toAppId")),
            "interfaceType": clean_str(r.get("interfaceType")),
            "integrationPattern": clean_str(r.get("integrationPattern")),
            "protocol": clean_str(r.get("protocol")),
            "criticality": clean_str(r.get("criticality")),
            "dataClassification": clean_str(r.get("dataClassification")),
            "description": clean_str(r.get("description")),
            "active": parse_bool(r.get("active")),
        }
        for r in raw
        if clean_str(r.get("fromAppId")) and clean_str(r.get("toAppId"))
    ]

    cypher = """
    UNWIND $rows AS row
    MERGE (src:Application {appId: row.fromAppId})
    MERGE (dst:Application {appId: row.toAppId})
    MERGE (src)-[r:DEPENDS_ON {dependencyId: row.dependencyId}]->(dst)
    SET r.interfaceType = row.interfaceType,
        r.integrationPattern = row.integrationPattern,
        r.protocol = row.protocol,
        r.criticality = row.criticality,
        r.dataClassification = row.dataClassification,
        r.description = row.description,
        r.active = row.active
    """
    session.run(cypher, rows=rows)
    print(f"  [ok] Loaded {len(rows)} (Application)-[:DEPENDS_ON]->(Application) rows")


def load_technology(session, datasets_dir: Path) -> None:
    raw = read_csv_rows(datasets_dir / "technology.csv")
    if not raw:
        return

    rows = [
        {
            "mappingId": clean_str(r.get("Mapping_ID")),
            "appId": clean_str(r.get("App_ID")),
            "technologyId": clean_str(r.get("Technology_ID")),
            "technologyName": clean_str(r.get("Technology_Name")),
            "category": clean_str(r.get("Category")),
            "version": clean_str(r.get("Version")),
            "vendor": clean_str(r.get("Vendor")),
            "lifecycleStatus": clean_str(r.get("Lifecycle_Status")),
            "endOfSupportDate": clean_str(r.get("End_of_Support_Date")),
            "environment": clean_str(r.get("Environment")),
            "usageType": clean_str(r.get("Usage_Type")),
            "isPrimary": parse_bool(r.get("Is_Primary")),
        }
        for r in raw
        if clean_str(r.get("App_ID")) and clean_str(r.get("Technology_ID"))
    ]

    cypher = """
    UNWIND $rows AS row
    MERGE (a:Application {appId: row.appId})
    MERGE (t:Technology {technologyId: row.technologyId})
    SET t.name = row.technologyName,
        t.category = row.category,
        t.version = row.version,
        t.vendor = row.vendor,
        t.lifecycleStatus = row.lifecycleStatus,
        t.endOfSupportDate = row.endOfSupportDate
    MERGE (a)-[r:RUNS_ON {mappingId: row.mappingId}]->(t)
    SET r.environment = row.environment,
        r.usageType = row.usageType,
        r.isPrimary = row.isPrimary
    """
    session.run(cypher, rows=rows)
    print(f"  [ok] Loaded {len(rows)} (Application)-[:RUNS_ON]->(Technology) rows")


def load_technical_debt(session, datasets_dir: Path) -> None:
    raw = read_csv_rows(datasets_dir / "technical_debt.csv")
    if not raw:
        return

    rows = [
        {
            "id": clean_str(r.get("Id")),
            "appId": clean_str(r.get("Application")),
            "loc": parse_int(r.get("LOC")),
            "codeSmells": parse_int(r.get("Code_Smells")),
            "coveragePercent": parse_float(r.get("Coverage_Percent")),
            "duplicatedCodePercent": parse_float(r.get("Duplicated_Code_Percent")),
            "technicalDebtHours": parse_int(r.get("Technical_Debt_Hours")),
            "developmentEffortHours": parse_int(r.get("Development_Effort_Hours")),
            "technicalDebtRatioPercent": parse_float(r.get("Technical_Debt_Ratio_Percent")),
            "maintainabilityRating": clean_str(r.get("Maintainability_Rating")),
        }
        for r in raw
        if clean_str(r.get("Id")) and clean_str(r.get("Application"))
    ]

    cypher = """
    UNWIND $rows AS row
    MERGE (a:Application {appId: row.appId})
    MERGE (td:TechnicalDebt {id: row.id})
    SET td.loc = row.loc,
        td.codeSmells = row.codeSmells,
        td.coveragePercent = row.coveragePercent,
        td.duplicatedCodePercent = row.duplicatedCodePercent,
        td.technicalDebtHours = row.technicalDebtHours,
        td.developmentEffortHours = row.developmentEffortHours,
        td.technicalDebtRatioPercent = row.technicalDebtRatioPercent,
        td.maintainabilityRating = row.maintainabilityRating
    MERGE (a)-[:MEASURES]->(td)
    """
    session.run(cypher, rows=rows)
    print(f"  [ok] Loaded {len(rows)} (Application)-[:MEASURES]->(TechnicalDebt) rows")


def load_cost_allocations(session, datasets_dir: Path) -> None:
    raw = read_csv_rows(datasets_dir / "cost_item_allocation.csv")
    if not raw:
        return

    rows = [
        {
            "allocationId": clean_str(r.get("Allocation_ID")),
            "costItemId": clean_str(r.get("CostItem_ID")),
            "costItemType": clean_str(r.get("CostItem_Type")),
            "costItemName": clean_str(r.get("CostItem_Name")),
            "appId": clean_str(r.get("App_ID")),
            "allocationPercent": parse_float(r.get("Allocation_Percent")),
            "allocatedAnnualCost": parse_float(r.get("Allocated_Annual_Cost")),
            "totalAnnualCost": parse_float(r.get("Total_Annual_Cost")),
            "currency": clean_str(r.get("Currency")),
            "costPeriod": clean_str(r.get("Cost_Period")),
            "allocationBasis": clean_str(r.get("Allocation_Basis")),
            "sharedCost": parse_bool(r.get("Shared_Cost")),
            "effectiveFrom": clean_str(r.get("Effective_From")),
            "effectiveTo": clean_str(r.get("Effective_To")),
        }
        for r in raw
        if clean_str(r.get("CostItem_ID")) and clean_str(r.get("App_ID"))
    ]

    cypher = """
    UNWIND $rows AS row
    MERGE (a:Application {appId: row.appId})
    SET a.name = CASE
        WHEN a.name IS NULL AND row.costItemType = 'License' THEN row.costItemName
        ELSE a.name
    END
    MERGE (ci:CostItem {costItemId: row.costItemId})
    SET ci.type = row.costItemType,
        ci.name = row.costItemName,
        ci.totalAnnualCost = row.totalAnnualCost,
        ci.currency = row.currency,
        ci.costPeriod = row.costPeriod,
        ci.sharedCost = row.sharedCost
    MERGE (ci)-[r:ALLOCATED_TO {allocationId: row.allocationId}]->(a)
    SET r.allocationPercent = row.allocationPercent,
        r.allocatedAnnualCost = row.allocatedAnnualCost,
        r.allocationBasis = row.allocationBasis,
        r.effectiveFrom = row.effectiveFrom,
        r.effectiveTo = row.effectiveTo
    """
    session.run(cypher, rows=rows)
    print(f"  [ok] Loaded {len(rows)} (CostItem)-[:ALLOCATED_TO]->(Application) rows")


def load_incidents_and_derived_teams(session, datasets_dir: Path, derive_teams: bool = True) -> None:
    raw = read_csv_rows(datasets_dir / "incident_data.csv")
    if not raw:
        return

    rows = [
        {
            "impactId": clean_str(r.get("Impact_ID")),
            "number": clean_str(r.get("Number")),
            "active": parse_bool(r.get("Active")),
            "opened": clean_str(r.get("Opened")),
            "shortDescription": clean_str(r.get("Short description")),
            "caller": clean_str(r.get("Caller")),
            "timeZone": clean_str(r.get("Time zone")),
            "configurationItem": clean_str(r.get("Configuration item")),
            "correlationId": clean_str(r.get("Correlation ID")),
            "priority": clean_str(r.get("Priority")),
            "state": clean_str(r.get("State")),
            "category": clean_str(r.get("Category")),
            "assignmentGroup": clean_str(r.get("Assignment group")),
            "assignedTo": clean_str(r.get("Assigned to")),
            "updated": clean_str(r.get("Updated")),
            "updatedBy": clean_str(r.get("Updated by")),
            "appId": clean_str(r.get("App_ID")),
            "impactType": clean_str(r.get("Impact_Type")),
            "impactSeverity": clean_str(r.get("Impact_Severity")),
            "primaryImpact": parse_bool(r.get("Primary_Impact")),
            "businessImpact": clean_str(r.get("businessImpact")),
            "daysToResolve": parse_int(r.get("daysToResolve")),
            "severity": clean_str(r.get("severity")),
        }
        for r in raw
        if clean_str(r.get("Number")) and clean_str(r.get("App_ID"))
    ]

    cypher = """
    UNWIND $rows AS row
    MERGE (a:Application {appId: row.appId})
    SET a.name = CASE
        WHEN a.name IS NULL AND row.primaryImpact = true THEN row.configurationItem
        ELSE a.name
    END
    MERGE (i:Incident {number: row.number})
    SET i.active = row.active,
        i.opened = row.opened,
        i.shortDescription = row.shortDescription,
        i.caller = row.caller,
        i.timeZone = row.timeZone,
        i.configurationItem = row.configurationItem,
        i.correlationId = row.correlationId,
        i.priority = row.priority,
        i.state = row.state,
        i.category = row.category,
        i.assignmentGroup = row.assignmentGroup,
        i.assignedTo = row.assignedTo,
        i.updated = row.updated,
        i.updatedBy = row.updatedBy,
        i.businessImpact = row.businessImpact,
        i.daysToResolve = row.daysToResolve,
        i.severity = row.severity
    MERGE (i)-[r:AFFECTS {impactId: row.impactId}]->(a)
    SET r.impactType = row.impactType,
        r.impactSeverity = row.impactSeverity,
        r.primaryImpact = row.primaryImpact
    """
    session.run(cypher, rows=rows)
    print(f"  [ok] Loaded {len(rows)} (Incident)-[:AFFECTS]->(Application) rows")

    # Derive (Team)-[:OWNS]->(Application) from primary-impact Assignment groups if teams.csv is not provided
    teams_csv = datasets_dir / "teams.csv"
    if derive_teams and not teams_csv.exists():
        team_rows = []
        seen: set[tuple[str, str]] = set()
        for row in rows:
            if row["primaryImpact"] and row["assignmentGroup"] and row["appId"]:
                key = (row["assignmentGroup"], row["appId"])
                if key not in seen:
                    seen.add(key)
                    team_rows.append(
                        {
                            "teamName": row["assignmentGroup"],
                            "appId": row["appId"],
                            "lead": row["assignedTo"],
                        }
                    )
        team_cypher = """
        UNWIND $rows AS row
        MERGE (tm:Team {name: row.teamName})
        SET tm.lead = COALESCE(tm.lead, row.lead)
        MERGE (a:Application {appId: row.appId})
        MERGE (tm)-[:OWNS]->(a)
        """
        session.run(team_cypher, rows=team_rows)
        print(f"  [ok] Derived {len(team_rows)} (Team)-[:OWNS]->(Application) links from incident Assignment groups")


def load_teams_csv(session, datasets_dir: Path) -> None:
    """Optional loader if datasets/teams.csv is provided."""
    raw = read_csv_rows(datasets_dir / "teams.csv")
    if not raw:
        return

    rows = [
        {
            "teamId": clean_str(r.get("Team_ID") or r.get("teamId")),
            "name": clean_str(r.get("Team_Name") or r.get("Name") or r.get("name")),
            "appId": clean_str(r.get("App_ID") or r.get("Application_ID") or r.get("appId")),
            "lead": clean_str(r.get("Lead") or r.get("Manager") or r.get("lead")),
            "department": clean_str(r.get("Department") or r.get("department")),
        }
        for r in raw
        if clean_str(r.get("Team_Name") or r.get("Name") or r.get("name"))
        and clean_str(r.get("App_ID") or r.get("Application_ID") or r.get("appId"))
    ]

    cypher = """
    UNWIND $rows AS row
    MERGE (tm:Team {name: row.name})
    SET tm.teamId = COALESCE(row.teamId, tm.teamId),
        tm.lead = COALESCE(row.lead, tm.lead),
        tm.department = COALESCE(row.department, tm.department)
    MERGE (a:Application {appId: row.appId})
    MERGE (tm)-[:OWNS]->(a)
    """
    session.run(cypher, rows=rows)
    print(f"  [ok] Loaded {len(rows)} (Team)-[:OWNS]->(Application) rows from teams.csv")


def load_repositories_csv(session, datasets_dir: Path) -> None:
    """Optional loader if datasets/repositories.csv is provided."""
    raw = read_csv_rows(datasets_dir / "repositories.csv")
    if not raw:
        return

    rows = [
        {
            "repositoryId": clean_str(r.get("Repository_ID") or r.get("repositoryId") or r.get("Id")),
            "name": clean_str(r.get("Repository_Name") or r.get("Name") or r.get("name")),
            "url": clean_str(r.get("URL") or r.get("Url") or r.get("url")),
            "provider": clean_str(r.get("Provider") or r.get("provider")),
            "defaultBranch": clean_str(r.get("Default_Branch") or r.get("defaultBranch")),
            "appId": clean_str(r.get("App_ID") or r.get("Application_ID") or r.get("appId")),
        }
        for r in raw
        if clean_str(r.get("Repository_ID") or r.get("repositoryId") or r.get("Id"))
        and clean_str(r.get("App_ID") or r.get("Application_ID") or r.get("appId"))
    ]

    cypher = """
    UNWIND $rows AS row
    MERGE (a:Application {appId: row.appId})
    MERGE (repo:Repository {repositoryId: row.repositoryId})
    SET repo.name = row.name,
        repo.url = row.url,
        repo.provider = row.provider,
        repo.defaultBranch = row.defaultBranch
    MERGE (a)-[:HAS_REPOSITORY]->(repo)
    """
    session.run(cypher, rows=rows)
    print(f"  [ok] Loaded {len(rows)} (Application)-[:HAS_REPOSITORY]->(Repository) rows")


def print_graph_summary(session) -> None:
    print("\nGraph Summary:")
    node_counts = session.run(
        "MATCH (n) UNWIND labels(n) AS label RETURN label, count(*) AS count ORDER BY label"
    )
    print("  Nodes:")
    for record in node_counts:
        print(f"    - {record['label']}: {record['count']}")

    rel_counts = session.run(
        "MATCH ()-[r]->() RETURN type(r) AS type, count(*) AS count ORDER BY type"
    )
    print("  Relationships:")
    for record in rel_counts:
        print(f"    - {record['type']}: {record['count']}")


def main() -> None:
    load_dotenv()

    parser = argparse.ArgumentParser(description="Push CSV datasets into Neo4j.")
    parser.add_argument(
        "--datasets-dir",
        type=Path,
        default=Path(__file__).resolve().parent.parent / "datasets",
        help="Path to the folder containing CSV files (default: ./datasets)",
    )
    parser.add_argument(
        "--uri",
        default=os.getenv("NEO4J_URI", "bolt://localhost:7687"),
        help="Neo4j connection URI (env: NEO4J_URI)",
    )
    parser.add_argument(
        "--username",
        default=os.getenv("NEO4J_USERNAME", "neo4j"),
        help="Neo4j username (env: NEO4J_USERNAME)",
    )
    parser.add_argument(
        "--password",
        default=os.getenv("NEO4J_PASSWORD"),
        help="Neo4j password (env: NEO4J_PASSWORD)",
    )
    parser.add_argument(
        "--database",
        default=os.getenv("NEO4J_DATABASE", "neo4j"),
        help="Neo4j database name (env: NEO4J_DATABASE)",
    )
    parser.add_argument(
        "--clear",
        action="store_true",
        help="Delete all existing nodes and relationships before loading",
    )
    parser.add_argument(
        "--no-derive-teams",
        action="store_true",
        help="Do not infer (Team)-[:OWNS]->(Application) from incident Assignment groups",
    )
    args = parser.parse_args()

    if not args.password:
        raise SystemExit(
            "Error: Neo4j password is required. Set NEO4J_PASSWORD in .env or pass --password."
        )

    print(f"Connecting to Neo4j at {args.uri} (database: {args.database})...")
    with GraphDatabase.driver(args.uri, auth=(args.username, args.password)) as driver:
        driver.verify_connectivity()
        with driver.session(database=args.database) as session:
            if args.clear:
                clear_database(session)
            create_constraints(session)
            load_business_capabilities(session, args.datasets_dir)
            load_dependencies(session, args.datasets_dir)
            load_technology(session, args.datasets_dir)
            load_technical_debt(session, args.datasets_dir)
            load_cost_allocations(session, args.datasets_dir)
            load_incidents_and_derived_teams(
                session, args.datasets_dir, derive_teams=not args.no_derive_teams
            )
            load_teams_csv(session, args.datasets_dir)
            load_repositories_csv(session, args.datasets_dir)
            print_graph_summary(session)

    print("\nDone!")


if __name__ == "__main__":
    main()
