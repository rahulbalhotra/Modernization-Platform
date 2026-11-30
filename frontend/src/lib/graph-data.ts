import fs from "node:fs";
import path from "node:path";
import neo4j from "neo4j-driver";
import type {
  GraphEdge,
  GraphNode,
  GraphPayload,
  KpiMetrics,
  NodeLabel,
  PropertyValue,
  RelType,
} from "./types";

function parseBool(value: string | undefined): boolean | null {
  if (!value || value.trim() === "") return null;
  return value.trim().toUpperCase() === "TRUE";
}

function parseIntVal(value: string | undefined): number | null {
  if (!value || value.trim() === "") return null;
  const num = Number.parseInt(value.trim(), 10);
  return Number.isNaN(num) ? null : num;
}

function parseFloatVal(value: string | undefined): number | null {
  if (!value || value.trim() === "") return null;
  const num = Number.parseFloat(value.trim());
  return Number.isNaN(num) ? null : num;
}

function cleanStr(value: string | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * RFC-4180 compliant CSV parser handling quoted fields, escaped quotes, and CRLF/LF.
 */
function parseCsvContent(raw: string): Record<string, string>[] {
  const text = raw.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentField);
      currentField = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") {
        i++;
      }
      currentRow.push(currentField);
      if (currentRow.some((cell) => cell.trim() !== "")) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = "";
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    if (currentRow.some((cell) => cell.trim() !== "")) {
      rows.push(currentRow);
    }
  }

  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((cells) => {
    const obj: Record<string, string> = {};
    headers.forEach((header, idx) => {
      obj[header] = cells[idx] ?? "";
    });
    return obj;
  });
}

function readCsvFile(datasetsDir: string, filename: string): Record<string, string>[] {
  const fullPath = path.join(datasetsDir, filename);
  if (!fs.existsSync(fullPath)) return [];
  const content = fs.readFileSync(fullPath, "utf-8");
  return parseCsvContent(content);
}

function computeKpis(nodes: GraphNode[], edges: GraphEdge[]): KpiMetrics {
  const apps = nodes.filter((n) => n.label === "Application");
  const costItems = nodes.filter((n) => n.label === "CostItem");
  const debtNodes = nodes.filter((n) => n.label === "TechnicalDebt");
  const incidents = nodes.filter((n) => n.label === "Incident");
  const technologies = nodes.filter((n) => n.label === "Technology");
  const dependencies = edges.filter((e) => e.type === "DEPENDS_ON");

  // Prefer summing CostItem.totalAnnualCost (avoids double-counting shared costs)
  // and fall back to ALLOCATED_TO.allocatedAnnualCost if needed.
  let totalAnnualSpend = 0;
  for (const ci of costItems) {
    const total = Number(ci.properties.totalAnnualCost ?? 0);
    if (!Number.isNaN(total)) totalAnnualSpend += total;
  }
  if (totalAnnualSpend === 0) {
    for (const edge of edges) {
      if (edge.type === "ALLOCATED_TO") {
        const allocated = Number(edge.properties.allocatedAnnualCost ?? 0);
        if (!Number.isNaN(allocated)) totalAnnualSpend += allocated;
      }
    }
  }

  let totalTechDebtHours = 0;
  let debtRatioSum = 0;
  let debtRatioCount = 0;
  for (const td of debtNodes) {
    const hrs = Number(td.properties.technicalDebtHours ?? 0);
    if (!Number.isNaN(hrs)) totalTechDebtHours += hrs;
    const ratio = Number(td.properties.technicalDebtRatioPercent);
    if (!Number.isNaN(ratio) && td.properties.technicalDebtRatioPercent !== null) {
      debtRatioSum += ratio;
      debtRatioCount++;
    }
  }

  const criticalIncidents = incidents.filter((inc) => {
    const sev = String(inc.properties.severity ?? "").toLowerCase();
    const prio = String(inc.properties.priority ?? "").toLowerCase();
    return sev === "critical" || prio.includes("critical");
  }).length;

  const criticalDependencies = dependencies.filter(
    (dep) => String(dep.properties.criticality ?? "").toLowerCase() === "critical"
  ).length;

  const outOfSupportTech = technologies.filter((tech) => {
    const status = String(tech.properties.lifecycleStatus ?? "").toLowerCase();
    const eos = String(tech.properties.endOfSupportDate ?? "").trim();
    if (status.includes("out of support")) return true;
    if (eos) {
      // Format is DD-MM-YYYY
      const parts = eos.split("-");
      if (parts.length === 3) {
        const dt = new Date(
          Number(parts[2]),
          Number(parts[1]) - 1,
          Number(parts[0])
        );
        const now = new Date();
        const oneYearOut = new Date();
        oneYearOut.setFullYear(now.getFullYear() + 1);
        if (!Number.isNaN(dt.getTime()) && dt <= oneYearOut) return true;
      }
    }
    return false;
  }).length;

  return {
    totalApplications: apps.length,
    totalAnnualSpend,
    totalTechDebtHours,
    avgDebtRatio: debtRatioCount > 0 ? Number((debtRatioSum / debtRatioCount).toFixed(2)) : 0,
    totalIncidents: incidents.length,
    criticalIncidents,
    totalDependencies: dependencies.length,
    criticalDependencies,
    totalTechnologies: technologies.length,
    outOfSupportTech,
  };
}

function loadFromCsv(): GraphPayload {
  const datasetsDir = path.resolve(process.cwd(), "..", "datasets");
  const nodeMap = new Map<string, GraphNode>();
  const edgeMap = new Map<string, GraphEdge>();

  const upsertNode = (
    id: string,
    label: NodeLabel,
    name: string,
    properties: Record<string, PropertyValue>
  ) => {
    const existing = nodeMap.get(id);
    if (!existing) {
      nodeMap.set(id, { id, label, name, properties: { ...properties } });
    } else {
      const fallbackName = String(existing.properties.appId ?? "");
      if (
        name &&
        (existing.name === existing.id ||
          (fallbackName && existing.name === fallbackName))
      ) {
        existing.name = name;
      }
      for (const [k, v] of Object.entries(properties)) {
        if (v !== null && v !== undefined) {
          existing.properties[k] = v;
        }
      }
    }
  };

  const upsertEdge = (
    id: string,
    source: string,
    target: string,
    type: RelType,
    properties: Record<string, PropertyValue>
  ) => {
    if (!edgeMap.has(id)) {
      edgeMap.set(id, { id, source, target, type, properties });
    }
  };

  // 1. Business Capabilities
  for (const r of readCsvFile(datasetsDir, "application_business_capabilities.csv")) {
    const appId = cleanStr(r.Application_ID);
    const capId = cleanStr(r.Capability_ID);
    if (!appId || !capId) continue;

    const appName = cleanStr(r.Application_Name) ?? appId;
    const capName = cleanStr(r.Capability_Name) ?? capId;
    upsertNode(`Application:${appId}`, "Application", appName, { appId, name: appName });
    upsertNode(`BusinessCapability:${capId}`, "BusinessCapability", capName, {
      capabilityId: capId,
      name: capName,
      parentCapabilityId: cleanStr(r.Parent_Capability_ID),
      parentCapabilityName: cleanStr(r.Parent_Capability_Name),
      capabilityLevel: parseIntVal(r.Capability_Level),
      status: cleanStr(r.Status),
    });
    upsertEdge(
      `SUPPORTS:${appId}->${capId}`,
      `Application:${appId}`,
      `BusinessCapability:${capId}`,
      "SUPPORTS",
      {
        isPrimary: parseBool(r.Is_Primary),
        status: cleanStr(r.Status),
      }
    );
  }

  // 2. Application Dependencies
  for (const r of readCsvFile(datasetsDir, "application_dependencies.csv")) {
    const depId = cleanStr(r.Dependency_ID);
    const fromAppId = cleanStr(r.fromAppId);
    const toAppId = cleanStr(r.toAppId);
    if (!fromAppId || !toAppId) continue;

    upsertNode(`Application:${fromAppId}`, "Application", fromAppId, { appId: fromAppId });
    upsertNode(`Application:${toAppId}`, "Application", toAppId, { appId: toAppId });
    upsertEdge(
      `DEPENDS_ON:${depId ?? `${fromAppId}->${toAppId}`}`,
      `Application:${fromAppId}`,
      `Application:${toAppId}`,
      "DEPENDS_ON",
      {
        dependencyId: depId,
        interfaceType: cleanStr(r.interfaceType),
        integrationPattern: cleanStr(r.integrationPattern),
        protocol: cleanStr(r.protocol),
        criticality: cleanStr(r.criticality),
        dataClassification: cleanStr(r.dataClassification),
        description: cleanStr(r.description),
        active: parseBool(r.active),
      }
    );
  }

  // 3. Technology
  for (const r of readCsvFile(datasetsDir, "technology.csv")) {
    const mappingId = cleanStr(r.Mapping_ID);
    const appId = cleanStr(r.App_ID);
    const techId = cleanStr(r.Technology_ID);
    if (!appId || !techId) continue;

    const techName = cleanStr(r.Technology_Name) ?? techId;
    upsertNode(`Application:${appId}`, "Application", appId, { appId });
    upsertNode(`Technology:${techId}`, "Technology", techName, {
      technologyId: techId,
      name: techName,
      category: cleanStr(r.Category),
      version: cleanStr(r.Version),
      vendor: cleanStr(r.Vendor),
      lifecycleStatus: cleanStr(r.Lifecycle_Status),
      endOfSupportDate: cleanStr(r.End_of_Support_Date),
    });
    upsertEdge(
      `RUNS_ON:${mappingId ?? `${appId}->${techId}`}`,
      `Application:${appId}`,
      `Technology:${techId}`,
      "RUNS_ON",
      {
        mappingId,
        environment: cleanStr(r.Environment),
        usageType: cleanStr(r.Usage_Type),
        isPrimary: parseBool(r.Is_Primary),
      }
    );
  }

  // 4. Technical Debt
  for (const r of readCsvFile(datasetsDir, "technical_debt.csv")) {
    const tdId = cleanStr(r.Id);
    const appId = cleanStr(r.Application);
    if (!tdId || !appId) continue;

    const rating = cleanStr(r.Maintainability_Rating);
    const debtHours = parseIntVal(r.Technical_Debt_Hours);
    upsertNode(`Application:${appId}`, "Application", appId, { appId });
    upsertNode(`TechnicalDebt:${tdId}`, "TechnicalDebt", `${appId} (${rating ?? "TD"})`, {
      id: tdId,
      loc: parseIntVal(r.LOC),
      codeSmells: parseIntVal(r.Code_Smells),
      coveragePercent: parseFloatVal(r.Coverage_Percent),
      duplicatedCodePercent: parseFloatVal(r.Duplicated_Code_Percent),
      technicalDebtHours: debtHours,
      developmentEffortHours: parseIntVal(r.Development_Effort_Hours),
      technicalDebtRatioPercent: parseFloatVal(r.Technical_Debt_Ratio_Percent),
      maintainabilityRating: rating,
    });
    upsertEdge(
      `MEASURES:${appId}->${tdId}`,
      `Application:${appId}`,
      `TechnicalDebt:${tdId}`,
      "MEASURES",
      {}
    );
  }

  // 5. Cost Item Allocation
  for (const r of readCsvFile(datasetsDir, "cost_item_allocation.csv")) {
    const allocId = cleanStr(r.Allocation_ID);
    const costItemId = cleanStr(r.CostItem_ID);
    const costItemType = cleanStr(r.CostItem_Type);
    const costItemName = cleanStr(r.CostItem_Name) ?? costItemId ?? "CostItem";
    const appId = cleanStr(r.App_ID);
    if (!costItemId || !appId) continue;

    const appName = costItemType === "License" ? costItemName : appId;
    upsertNode(`Application:${appId}`, "Application", appName, {
      appId,
      ...(costItemType === "License" ? { name: costItemName } : {}),
    });
    upsertNode(`CostItem:${costItemId}`, "CostItem", costItemName, {
      costItemId,
      type: costItemType,
      name: costItemName,
      totalAnnualCost: parseFloatVal(r.Total_Annual_Cost),
      currency: cleanStr(r.Currency),
      costPeriod: cleanStr(r.Cost_Period),
      sharedCost: parseBool(r.Shared_Cost),
    });
    upsertEdge(
      `ALLOCATED_TO:${allocId ?? `${costItemId}->${appId}`}`,
      `CostItem:${costItemId}`,
      `Application:${appId}`,
      "ALLOCATED_TO",
      {
        allocationId: allocId,
        allocationPercent: parseFloatVal(r.Allocation_Percent),
        allocatedAnnualCost: parseFloatVal(r.Allocated_Annual_Cost),
        allocationBasis: cleanStr(r.Allocation_Basis),
        effectiveFrom: cleanStr(r.Effective_From),
        effectiveTo: cleanStr(r.Effective_To),
      }
    );
  }

  // 6. Incidents + Derived Teams
  for (const r of readCsvFile(datasetsDir, "incident_data.csv")) {
    const impactId = cleanStr(r.Impact_ID);
    const number = cleanStr(r.Number);
    const appId = cleanStr(r.App_ID);
    if (!number || !appId) continue;

    const primaryImpact = parseBool(r.Primary_Impact);
    const configItem = cleanStr(r.Configuration_item) ?? cleanStr(r["Configuration item"]);
    const shortDesc = cleanStr(r["Short description"]);
    const assignmentGroup = cleanStr(r["Assignment group"]);
    const assignedTo = cleanStr(r["Assigned to"]);

    upsertNode(
      `Application:${appId}`,
      "Application",
      primaryImpact && configItem ? configItem : appId,
      {
        appId,
        ...(primaryImpact && configItem ? { name: configItem } : {}),
      }
    );

    upsertNode(`Incident:${number}`, "Incident", `${number}: ${shortDesc ?? ""}`.trim(), {
      number,
      active: parseBool(r.Active),
      opened: cleanStr(r.Opened),
      shortDescription: shortDesc,
      caller: cleanStr(r.Caller),
      timeZone: cleanStr(r["Time zone"]),
      configurationItem: configItem,
      correlationId: cleanStr(r["Correlation ID"]),
      priority: cleanStr(r.Priority),
      state: cleanStr(r.State),
      category: cleanStr(r.Category),
      assignmentGroup,
      assignedTo,
      updated: cleanStr(r.Updated),
      updatedBy: cleanStr(r["Updated by"]),
      businessImpact: cleanStr(r.businessImpact),
      daysToResolve: parseIntVal(r.daysToResolve),
      severity: cleanStr(r.severity),
    });

    upsertEdge(
      `AFFECTS:${impactId ?? `${number}->${appId}`}`,
      `Incident:${number}`,
      `Application:${appId}`,
      "AFFECTS",
      {
        impactId,
        impactType: cleanStr(r.Impact_Type),
        impactSeverity: cleanStr(r.Impact_Severity),
        primaryImpact,
      }
    );

    if (primaryImpact && assignmentGroup) {
      upsertNode(`Team:${assignmentGroup}`, "Team", assignmentGroup, {
        name: assignmentGroup,
        lead: assignedTo,
      });
      upsertEdge(
        `OWNS:${assignmentGroup}->${appId}`,
        `Team:${assignmentGroup}`,
        `Application:${appId}`,
        "OWNS",
        {}
      );
    }
  }

  const nodes = Array.from(nodeMap.values());
  const edges = Array.from(edgeMap.values());
  return {
    nodes,
    edges,
    kpis: computeKpis(nodes, edges),
    source: "csv",
  };
}

function toJsValue(val: unknown): PropertyValue {
  if (val === null || val === undefined) return null;
  if (neo4j.isInt(val)) return val.toNumber();
  if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") {
    return val;
  }
  return String(val);
}

function mapNeo4jProps(raw: Record<string, unknown>): Record<string, PropertyValue> {
  const out: Record<string, PropertyValue> = {};
  for (const [k, v] of Object.entries(raw)) {
    out[k] = toJsValue(v);
  }
  return out;
}

const VALID_LABELS = new Set<NodeLabel>([
  "Application",
  "BusinessCapability",
  "Technology",
  "TechnicalDebt",
  "Incident",
  "Team",
  "CostItem",
  "Repository",
]);

const VALID_RELS = new Set<RelType>([
  "SUPPORTS",
  "DEPENDS_ON",
  "RUNS_ON",
  "MEASURES",
  "AFFECTS",
  "OWNS",
  "ALLOCATED_TO",
  "HAS_REPOSITORY",
]);

function deriveNeo4jNodeKey(label: NodeLabel, props: Record<string, PropertyValue>, elementId: string): string {
  switch (label) {
    case "Application":
      return `Application:${props.appId ?? elementId}`;
    case "BusinessCapability":
      return `BusinessCapability:${props.capabilityId ?? elementId}`;
    case "Technology":
      return `Technology:${props.technologyId ?? elementId}`;
    case "TechnicalDebt":
      return `TechnicalDebt:${props.id ?? elementId}`;
    case "Incident":
      return `Incident:${props.number ?? elementId}`;
    case "Team":
      return `Team:${props.name ?? elementId}`;
    case "CostItem":
      return `CostItem:${props.costItemId ?? elementId}`;
    case "Repository":
      return `Repository:${props.repositoryId ?? elementId}`;
  }
}

function deriveNeo4jNodeName(label: NodeLabel, props: Record<string, PropertyValue>, fallbackId: string): string {
  if (typeof props.name === "string" && props.name.trim()) return props.name;
  if (label === "Incident" && props.number) {
    return `${props.number}${props.shortDescription ? `: ${props.shortDescription}` : ""}`;
  }
  if (label === "TechnicalDebt" && props.id) {
    return `${props.id} (${props.maintainabilityRating ?? "TD"})`;
  }
  return String(
    props.appId ??
      props.capabilityId ??
      props.technologyId ??
      props.costItemId ??
      props.repositoryId ??
      fallbackId
  );
}

async function loadFromNeo4j(): Promise<GraphPayload | null> {
  const uri = process.env.NEO4J_URI;
  const password = process.env.NEO4J_PASSWORD;
  if (!uri || !password) return null;

  const username = process.env.NEO4J_USERNAME || "neo4j";
  const database = process.env.NEO4J_DATABASE || "neo4j";

  const driver = neo4j.driver(uri, neo4j.auth.basic(username, password));
  try {
    await driver.verifyConnectivity();
    const session = driver.session({ database });
    try {
      const nodeRes = await session.run("MATCH (n) RETURN elementId(n) AS eid, labels(n) AS labels, properties(n) AS props");
      const eidToNodeId = new Map<string, string>();
      const nodes: GraphNode[] = [];

      for (const record of nodeRes.records) {
        const eid = String(record.get("eid"));
        const labels = (record.get("labels") as string[]) ?? [];
        const label = labels.find((l): l is NodeLabel => VALID_LABELS.has(l as NodeLabel));
        if (!label) continue;

        const props = mapNeo4jProps((record.get("props") as Record<string, unknown>) ?? {});
        const id = deriveNeo4jNodeKey(label, props, eid);
        const name = deriveNeo4jNodeName(label, props, id);
        eidToNodeId.set(eid, id);
        nodes.push({ id, label, name, properties: props });
      }

      const relRes = await session.run(
        "MATCH (s)-[r]->(t) RETURN elementId(r) AS rid, elementId(s) AS sid, elementId(t) AS tid, type(r) AS rtype, properties(r) AS props"
      );
      const edges: GraphEdge[] = [];
      for (const record of relRes.records) {
        const rtype = String(record.get("rtype")) as RelType;
        if (!VALID_RELS.has(rtype)) continue;
        const source = eidToNodeId.get(String(record.get("sid")));
        const target = eidToNodeId.get(String(record.get("tid")));
        if (!source || !target) continue;

        edges.push({
          id: `${rtype}:${record.get("rid")}`,
          source,
          target,
          type: rtype,
          properties: mapNeo4jProps((record.get("props") as Record<string, unknown>) ?? {}),
        });
      }

      if (nodes.length === 0) return null;
      return {
        nodes,
        edges,
        kpis: computeKpis(nodes, edges),
        source: "neo4j",
      };
    } finally {
      await session.close();
    }
  } catch (err) {
    console.warn("Neo4j unavailable, falling back to CSV datasets:", err);
    return null;
  } finally {
    await driver.close();
  }
}

async function loadFromBackend(): Promise<GraphPayload | null> {
  const backendUrl = process.env.BACKEND_URL || "http://localhost:8000";
  try {
    const res = await fetch(`${backendUrl.replace(/\/$/, "")}/api/graph`, {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as GraphPayload;
    if (!Array.isArray(payload.nodes) || payload.nodes.length === 0) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function loadGraphData(): Promise<GraphPayload> {
  const backendData = await loadFromBackend();
  if (backendData) return backendData;

  const neo4jData = await loadFromNeo4j();
  if (neo4jData) return neo4jData;

  return loadFromCsv();
}
