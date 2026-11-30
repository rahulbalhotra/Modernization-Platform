import { NextResponse } from "next/server";
import { loadGraphData } from "@/lib/graph-data";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const payload = await loadGraphData();
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("Failed to load graph data:", error);
    return NextResponse.json(
      { error: "Failed to load graph data" },
      { status: 500 }
    );
  }
}
