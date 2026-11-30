import { NextRequest, NextResponse } from "next/server";
import { loadGraphData } from "@/lib/graph-data";
import type { GraphPayload } from "@/lib/types";

export const dynamic = "force-dynamic";

function formatCurrency(amount: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(amount);
}

function answerFromGraph(query: string, data: GraphPayload): string {
  const q = query.trim().toLowerCase();
  const apps = data.nodes.filter((n) => n.label === "Application");
  const techs = data.nodes.filter((n) => n.label === "Technology");
  const debts = data.nodes.filter((n) => n.label === "TechnicalDebt");
  const incidents = data.nodes.filter((n) => n.label === "Incident");
  const costs = data.nodes.filter((n) => n.label === "CostItem");

  // 1. Check if a specific Application ID or name is mentioned
  const matchedApp = apps.find((app) => {
    const appId = String(app.properties.appId ?? "").toLowerCase();
    const appName = app.name.toLowerCase();
    return (appId && q.includes(appId)) || (appName.length > 3 && q.includes(appName));
  });

  if (matchedApp) {
    const appId = String(matchedApp.properties.appId ?? matchedApp.id);
    const outgoingDeps = data.edges
      .filter((e) => e.type === "DEPENDS_ON" && e.source === matchedApp.id)
      .map((e) => {
        const target = data.nodes.find((n) => n.id === e.target);
        return `${target?.name ?? e.target} (${e.properties.protocol ?? e.properties.interfaceType ?? "link"}, ${e.properties.criticality ?? "Standard"})`;
      });
    const incomingDeps = data.edges
      .filter((e) => e.type === "DEPENDS_ON" && e.target === matchedApp.id)
      .map((e) => {
        const src = data.nodes.find((n) => n.id === e.source);
        return `${src?.name ?? e.source} (${e.properties.criticality ?? "Standard"})`;
      });
    const techStack = data.edges
      .filter((e) => e.type === "RUNS_ON" && e.source === matchedApp.id)
      .map((e) => {
        const t = data.nodes.find((n) => n.id === e.target);
        return `${t?.name ?? e.target} ${t?.properties.version ?? ""} [${t?.properties.lifecycleStatus ?? ""}]`.trim();
      });
    const tdEdge = data.edges.find((e) => e.type === "MEASURES" && e.source === matchedApp.id);
    const tdNode = tdEdge ? data.nodes.find((n) => n.id === tdEdge.target) : undefined;
    const appIncidents = data.edges
      .filter((e) => e.type === "AFFECTS" && e.target === matchedApp.id)
      .map((e) => data.nodes.find((n) => n.id === e.source))
      .filter(Boolean);
    const appSpend = data.edges
      .filter((e) => e.type === "ALLOCATED_TO" && e.target === matchedApp.id)
      .reduce((acc, e) => acc + Number(e.properties.allocatedAnnualCost ?? 0), 0);

    const lines = [
      `**${matchedApp.name}** (\`${appId}\`)`,
      `- **Annual Allocated Cost:** ${formatCurrency(appSpend)}`,
      tdNode
        ? `- **Technical Debt:** Rating **${tdNode.properties.maintainabilityRating}**, ${Number(tdNode.properties.technicalDebtHours ?? 0).toLocaleString("en-US")} hrs (${tdNode.properties.technicalDebtRatioPercent}% ratio, ${tdNode.properties.coveragePercent}% coverage)`
        : `- **Technical Debt:** No record`,
      `- **Tech Stack (${techStack.length}):** ${techStack.length ? techStack.join(", ") : "None recorded"}`,
      `- **Depends On (${outgoingDeps.length}):** ${outgoingDeps.length ? outgoingDeps.join("; ") : "None"}`,
      `- **Depended On By (${incomingDeps.length}):** ${incomingDeps.length ? incomingDeps.join("; ") : "None"}`,
      `- **Incidents (${appIncidents.length}):** ${appIncidents.filter((i) => i?.properties.active).length} active, ${appIncidents.filter((i) => String(i?.properties.severity).toLowerCase() === "critical").length} critical`,
    ];
    return lines.join("\n");
  }

  // 2. Technical Debt queries
  if (q.includes("debt") || q.includes("maintainability") || q.includes("smell") || q.includes("coverage")) {
    const ranked = debts
      .map((td) => {
        const edge = data.edges.find((e) => e.type === "MEASURES" && e.target === td.id);
        const app = edge ? data.nodes.find((n) => n.id === edge.source) : undefined;
        return {
          appName: app?.name ?? td.name,
          appId: String(app?.properties.appId ?? ""),
          hours: Number(td.properties.technicalDebtHours ?? 0),
          ratio: Number(td.properties.technicalDebtRatioPercent ?? 0),
          rating: String(td.properties.maintainabilityRating ?? "-"),
        };
      })
      .sort((a, b) => b.ratio - a.ratio);

    const top = ranked.slice(0, 5);
    return [
      `Across **${debts.length} applications**, total technical debt is **${data.kpis.totalTechDebtHours.toLocaleString("en-US")} hours** (average debt ratio **${data.kpis.avgDebtRatio}%**).`,
      "",
      "**Highest Technical Debt Ratio:**",
      ...top.map(
        (item, idx) =>
          `${idx + 1}. **${item.appName}** (${item.appId}) — **${item.ratio}%** ratio, Rating **${item.rating}**, ${item.hours.toLocaleString("en-US")} hrs`
      ),
    ].join("\n");
  }

  // 3. Technology / Out of support / End of support
  if (q.includes("tech") || q.includes("support") || q.includes("eos") || q.includes("legacy") || q.includes("risk") || q.includes("eol")) {
    const flagged = techs.filter((t) => {
      const status = String(t.properties.lifecycleStatus ?? "").toLowerCase();
      const eos = String(t.properties.endOfSupportDate ?? "").trim();
      return status.includes("out of support") || status.includes("extended") || eos !== "";
    });

    const outOfSupport = techs.filter((t) =>
      String(t.properties.lifecycleStatus ?? "").toLowerCase().includes("out of support")
    );

    const list = (outOfSupport.length ? outOfSupport : flagged).slice(0, 8).map((t) => {
      const appsUsing = data.edges
        .filter((e) => e.type === "RUNS_ON" && e.target === t.id)
        .map((e) => data.nodes.find((n) => n.id === e.source)?.name ?? e.source);
      return `- **${t.name} ${t.properties.version ?? ""}** (${t.properties.lifecycleStatus}, EOS: ${t.properties.endOfSupportDate || "N/A"}) → used by ${appsUsing.join(", ")}`;
    });

    return [
      `Tracking **${techs.length} technology mappings**, with **${data.kpis.outOfSupportTech}** out-of-support or expiring within 12 months.`,
      "",
      "**Technologies Requiring Lifecycle Attention:**",
      ...list,
    ].join("\n");
  }

  // 4. Incidents
  if (q.includes("incident") || q.includes("outage") || q.includes("critical") || q.includes("active")) {
    const active = incidents.filter((i) => i.properties.active === true);
    const critical = incidents.filter(
      (i) => String(i.properties.severity ?? "").toLowerCase() === "critical"
    );
    return [
      `There are **${incidents.length} incidents** in the graph (**${critical.length} Critical**, **${active.length} currently Active / In Progress**).`,
      "",
      "**Active Incidents:**",
      ...(active.length
        ? active.map(
            (i) =>
              `- **${i.properties.number}** — ${i.properties.shortDescription} (*${i.properties.state}*, ${i.properties.priority}, assigned to ${i.properties.assignmentGroup})`
          )
        : ["- None"]),
      "",
      "**Critical Incidents:**",
      ...critical.slice(0, 5).map(
        (i) =>
          `- **${i.properties.number}** — ${i.properties.shortDescription} (${i.properties.daysToResolve}d to resolve)`
      ),
    ].join("\n");
  }

  // 5. Cost / Spend
  if (q.includes("cost") || q.includes("spend") || q.includes("budget") || q.includes("license") || q.includes("money")) {
    const appSpendMap = new Map<string, number>();
    for (const edge of data.edges) {
      if (edge.type === "ALLOCATED_TO") {
        const amt = Number(edge.properties.allocatedAnnualCost ?? 0);
        appSpendMap.set(edge.target, (appSpendMap.get(edge.target) ?? 0) + amt);
      }
    }
    const topApps = Array.from(appSpendMap.entries())
      .map(([nodeId, total]) => ({
        name: data.nodes.find((n) => n.id === nodeId)?.name ?? nodeId,
        total,
      }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);

    const sharedCosts = costs.filter((c) => c.properties.sharedCost === true);
    return [
      `Total annual IT spend across **${costs.length} cost items** is **${formatCurrency(data.kpis.totalAnnualSpend)}**.`,
      "",
      "**Top 5 Applications by Total Allocated Spend:**",
      ...topApps.map((a, idx) => `${idx + 1}. **${a.name}** — ${formatCurrency(a.total)}/yr`),
      "",
      sharedCosts.length
        ? `**Shared Cost Pools:** ${sharedCosts.map((c) => `${c.name} (${formatCurrency(Number(c.properties.totalAnnualCost ?? 0))})`).join(", ")}`
        : "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  // 6. Dependencies
  if (q.includes("depend") || q.includes("hub") || q.includes("integration") || q.includes("connected")) {
    const degree = new Map<string, { in: number; out: number }>();
    for (const e of data.edges) {
      if (e.type !== "DEPENDS_ON") continue;
      const src = degree.get(e.source) ?? { in: 0, out: 0 };
      src.out++;
      degree.set(e.source, src);
      const dst = degree.get(e.target) ?? { in: 0, out: 0 };
      dst.in++;
      degree.set(e.target, dst);
    }
    const hubs = Array.from(degree.entries())
      .map(([id, deg]) => ({
        name: data.nodes.find((n) => n.id === id)?.name ?? id,
        ...deg,
        total: deg.in + deg.out,
      }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);

    return [
      `There are **${data.kpis.totalDependencies} application dependencies** (**${data.kpis.criticalDependencies} Critical**).`,
      "",
      "**Most Connected Application Hubs:**",
      ...hubs.map(
        (h, idx) => `${idx + 1}. **${h.name}** — ${h.total} links (${h.in} inbound, ${h.out} outbound)`
      ),
    ].join("\n");
  }

  // Default portfolio overview
  return [
    `Here is a snapshot from your **${data.source === "neo4j" ? "Neo4j Live Graph" : "Local CSV Graph"}**:`,
    `- **Applications:** ${data.kpis.totalApplications}`,
    `- **Annual IT Spend:** ${formatCurrency(data.kpis.totalAnnualSpend)}`,
    `- **Technical Debt:** ${data.kpis.totalTechDebtHours.toLocaleString("en-US")} hrs (avg ratio ${data.kpis.avgDebtRatio}%)`,
    `- **Incidents:** ${data.kpis.totalIncidents} total (${data.kpis.criticalIncidents} critical)`,
    `- **Dependencies:** ${data.kpis.totalDependencies} total (${data.kpis.criticalDependencies} critical)`,
    `- **Technologies:** ${data.kpis.totalTechnologies} (${data.kpis.outOfSupportTech} out-of-support or expiring within 12m)`,
    "",
    `Try asking about a specific app (e.g. \`APP-ERP-001\`), **technical debt**, **out-of-support technologies**, **active incidents**, **dependencies**, or **annual spend**.`,
  ].join("\n");
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      message?: string;
      thread_id?: string;
      prompt_version?: string;
    };
    const message = body?.message?.trim();
    if (!message) {
      return NextResponse.json({ error: "Message is required" }, { status: 400 });
    }

    const backendUrl = process.env.BACKEND_URL || "http://localhost:8000";
    try {
      const backendRes = await fetch(`${backendUrl.replace(/\/$/, "")}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message,
          thread_id: body.thread_id || "default",
          ...(body.prompt_version ? { prompt_version: body.prompt_version } : {}),
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(45000),
      });
      if (backendRes.ok) {
        const backendData = (await backendRes.json()) as {
          reply?: string;
          source?: string;
          engine?: string;
          promptVersion?: string;
          toolsUsed?: string[];
        };
        if (backendData.reply) {
          return NextResponse.json(backendData, { status: 200 });
        }
      }
    } catch {
      // Fall back cleanly if backend is offline
    }

    const data = await loadGraphData();
    const reply = answerFromGraph(message, data);
    return NextResponse.json({ reply, source: data.source }, { status: 200 });
  } catch (error) {
    console.error("Chat API error:", error);
    return NextResponse.json({ error: "Failed to process chat request" }, { status: 500 });
  }
}
