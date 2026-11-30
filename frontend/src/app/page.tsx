import { DashboardClient } from "@/components/DashboardClient";
import { loadGraphData } from "@/lib/graph-data";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const data = await loadGraphData();
  return <DashboardClient data={data} />;
}
