import { NextRequest, NextResponse } from "next/server";

const getBackendUrl = () => (process.env.BACKEND_URL || "http://localhost:8000").replace(/\/$/, "");

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as { node_id?: string | null };
    const res = await fetch(`${getBackendUrl()}/api/insights`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ node_id: body.node_id ?? null }),
      cache: "no-store",
      signal: AbortSignal.timeout(45000),
    });
    const data = await res.json();
    return NextResponse.json(data, { status: res.status });
  } catch (error) {
    return NextResponse.json(
      { error: `Failed to fetch intelligent insights: ${String(error)}` },
      { status: 503 }
    );
  }
}
