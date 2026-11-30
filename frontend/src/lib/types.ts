export type NodeLabel =
  | "Application"
  | "BusinessCapability"
  | "Technology"
  | "TechnicalDebt"
  | "Incident"
  | "Team"
  | "CostItem"
  | "Repository";

export type RelType =
  | "SUPPORTS"
  | "DEPENDS_ON"
  | "RUNS_ON"
  | "MEASURES"
  | "AFFECTS"
  | "OWNS"
  | "ALLOCATED_TO"
  | "HAS_REPOSITORY";

export type PropertyValue = string | number | boolean | null;

export interface GraphNode {
  id: string;
  label: NodeLabel;
  name: string;
  properties: Record<string, PropertyValue>;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  type: RelType;
  properties: Record<string, PropertyValue>;
}

export interface KpiMetrics {
  totalApplications: number;
  totalAnnualSpend: number;
  totalTechDebtHours: number;
  avgDebtRatio: number;
  totalIncidents: number;
  criticalIncidents: number;
  totalDependencies: number;
  criticalDependencies: number;
  totalTechnologies: number;
  outOfSupportTech: number;
}

export interface GraphPayload {
  nodes: GraphNode[];
  edges: GraphEdge[];
  kpis: KpiMetrics;
  source: "neo4j" | "csv";
}

export const ALL_NODE_LABELS: NodeLabel[] = [
  "Application",
  "BusinessCapability",
  "Technology",
  "TechnicalDebt",
  "Incident",
  "Team",
  "CostItem",
  "Repository",
];

export const ALL_REL_TYPES: RelType[] = [
  "DEPENDS_ON",
  "SUPPORTS",
  "RUNS_ON",
  "MEASURES",
  "AFFECTS",
  "OWNS",
  "ALLOCATED_TO",
  "HAS_REPOSITORY",
];
