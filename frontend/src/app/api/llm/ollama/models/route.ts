import { NextRequest, NextResponse } from "next/server";

const getBackendUrl = () => (process.env.BACKEND_URL || "http://localhost:8000").replace(/\/$/, "");

export async function GET(req: NextRequest) {
  const baseUrl = req.nextUrl.searchParams.get("base_url") || "";
  const query = baseUrl ? `?base_url=${encodeURIComponent(baseUrl)}` : "";
  try {
    const res = await fetch(`${getBackendUrl()}/api/llm/ollama/models${query}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    const data = await res.json();
    return NextResponse.json(data, { status: res.status });
  } catch (error) {
    return NextResponse.json(
      { reachable: false, baseUrl: baseUrl || "http://localhost:11434", models: [], error: String(error) },
      { status: 200 }
    );
  }
}
