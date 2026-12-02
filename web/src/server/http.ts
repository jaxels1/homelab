import "server-only";
import { HttpError } from "./errors";

/** Mutating requests must come from this dashboard's own pages. */
export function assertSameOrigin(req: Request) {
  if (req.method === "GET" || req.method === "HEAD") return;
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!origin) {
    // Browsers always send Origin on cross-site POSTs; a missing one means a same-origin
    // navigation or a non-browser client such as curl, which CSRF can't come from.
    if (req.headers.get("sec-fetch-site") === "cross-site") throw new HttpError(403, "Blocked a request from another site.");
    return;
  }
  try {
    if (new URL(origin).host !== host) throw new Error();
  } catch {
    throw new HttpError(403, "Blocked a request from another site.");
  }
}

export async function readJson<T>(req: Request): Promise<T> {
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) throw new HttpError(415, "Send JSON.");
  try {
    return (await req.json()) as T;
  } catch {
    throw new HttpError(400, "The request body isn't valid JSON.");
  }
}

/** Wrap a route handler: same-origin check, JSON response, friendly errors. */
export function route<C = unknown>(fn: (req: Request, ctx: C) => Promise<unknown>) {
  return async (req: Request, ctx: C): Promise<Response> => {
    try {
      assertSameOrigin(req);
      const data = await fn(req, ctx);
      if (data instanceof Response) return data;
      return Response.json(data ?? { ok: true }, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      if (e instanceof HttpError) {
        return Response.json({ error: e.message, hint: e.hint }, { status: e.status, headers: { "Cache-Control": "no-store" } });
      }
      console.error("[api]", e);
      return Response.json({ error: "Something went wrong on the server. The details are in its log." }, { status: 500 });
    }
  };
}
