"use client";

/** Error from our own API, with the plain-language reason and an optional fix. */
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public hint?: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: { method?: string; body?: unknown; signal?: AbortSignal; keepalive?: boolean }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init?.method ?? (init?.body !== undefined ? "POST" : "GET"),
      headers: init?.body !== undefined ? { "content-type": "application/json" } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
      signal: init?.signal,
      keepalive: init?.keepalive,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError("The dashboard server isn't answering.", 0, "Check that it's still running.");
  }
  const text = await res.text();
  let data: unknown = undefined;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const d = (data ?? {}) as { error?: string; hint?: string };
    throw new ApiError(d.error ?? `Request failed (${res.status}).`, res.status, d.hint);
  }
  return data as T;
}

export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const errHint = (e: unknown) => (e instanceof ApiError ? e.hint : undefined);
