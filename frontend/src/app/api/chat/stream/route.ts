import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

const getBackendUrl = () =>
  (process.env.BACKEND_URL || "http://localhost:8000").replace(/\/$/, "");

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      message?: string;
      thread_id?: string;
      prompt_version?: string;
    };
    const message = body?.message?.trim();
    if (!message) {
      return new Response(
        `data: ${JSON.stringify({ type: "error", error: "Message is required" })}\n\n`,
        {
          status: 400,
          headers: { "Content-Type": "text/event-stream" },
        }
      );
    }

    const backendRes = await fetch(`${getBackendUrl()}/api/chat/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message,
        thread_id: body.thread_id || "default",
        ...(body.prompt_version ? { prompt_version: body.prompt_version } : {}),
      }),
      cache: "no-store",
    });

    if (!backendRes.ok || !backendRes.body) {
      const errText = await backendRes.text().catch(() => "Backend stream failed");
      return new Response(
        `data: ${JSON.stringify({ type: "error", error: errText })}\n\n`,
        {
          status: 200,
          headers: {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
          },
        }
      );
    }

    const reader = backendRes.body.getReader();
    const stream = new ReadableStream({
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (done) {
            controller.close();
            return;
          }
          if (value) {
            controller.enqueue(value);
          }
        } catch (err) {
          controller.error(err);
        }
      },
      cancel() {
        void reader.cancel();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error) {
    return new Response(
      `data: ${JSON.stringify({
        type: "error",
        error: `Unable to connect to backend stream: ${String(error)}`,
      })}\n\n`,
      {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-transform",
        },
      }
    );
  }
}
