import { NextRequest, NextResponse } from "next/server";

const getBackendUrl = () => (process.env.BACKEND_URL || "http://localhost:8000").replace(/\/$/, "");

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ threadId: string }> }
) {
  const { threadId } = await context.params;
  try {
    const res = await fetch(
      `${getBackendUrl()}/api/chat/sessions/${encodeURIComponent(threadId)}`,
      {
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      }
    );
    const data = await res.json();
    return NextResponse.json(data, { status: res.status });
  } catch (error) {
    return NextResponse.json(
      { threadId, messages: [], error: String(error) },
      { status: 503 }
    );
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ threadId: string }> }
) {
  const { threadId } = await context.params;
  try {
    const res = await fetch(
      `${getBackendUrl()}/api/chat/sessions/${encodeURIComponent(threadId)}`,
      {
        method: "DELETE",
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      }
    );
    const data = await res.json();
    return NextResponse.json(data, { status: res.status });
  } catch (error) {
    return NextResponse.json(
      { deleted: false, threadId, error: String(error) },
      { status: 503 }
    );
  }
}
