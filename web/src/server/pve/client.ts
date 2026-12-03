import "server-only";
import http from "node:http";
import https from "node:https";
import { DASHBOARD_ROLE } from "@/lib/access";
import { HttpError } from "../errors";
import type { ProxmoxConn } from "../config";

/** Accepts `192.168.1.10`, `pve.lan:8006` or `https://pve.lan:8006/` and returns the API origin. */
export function normalizeHost(input: string): URL {
  let s = input.trim();
  if (!s) throw new HttpError(400, "Enter the address of your Proxmox host.", "It's what you type to open the Proxmox web interface, such as 192.168.1.10:8006.");
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new HttpError(400, "That doesn't look like an address.", "Try something like 192.168.1.10:8006.");
  }
  if (!u.port && u.protocol === "https:") u.port = "8006";
  return new URL(`${u.protocol}//${u.host}`);
}

export function validTokenId(id: string) {
  return /^[^\s@!]+@[^\s@!]+![A-Za-z][A-Za-z0-9._-]*$/.test(id.trim());
}

type Params = Record<string, string | number | boolean | undefined | null>;

function encode(params: Params | undefined) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v === undefined || v === null) continue;
    q.set(k, typeof v === "boolean" ? (v ? "1" : "0") : String(v));
  }
  return q;
}

const CERT_CODES = new Set([
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "CERT_HAS_EXPIRED",
]);

/** Turn low-level failures into something a homelabber can act on. */
export function explain(err: unknown, host: string): HttpError {
  if (err instanceof HttpError) return err;
  const e = err as NodeJS.ErrnoException & { code?: string };
  const code = e?.code ?? "";
  if (CERT_CODES.has(code))
    return new HttpError(502, `${host} uses a certificate this server doesn't trust.`, "Proxmox ships with a self-signed certificate. Turn on “Accept a self-signed certificate”, or install a trusted one on the host.");
  if (code === "ECONNREFUSED") return new HttpError(502, `${host} refused the connection.`, "Check the port. The Proxmox web interface normally listens on 8006.");
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return new HttpError(502, `Couldn't find ${host} on the network.`, "Check the spelling, or use the IP address instead of the name.");
  if (code === "ETIMEDOUT" || code === "ECONNRESET" || code === "EHOSTUNREACH" || code === "ENETUNREACH" || code === "TIMEOUT")
    return new HttpError(504, `${host} didn't answer in time.`, "Make sure the host is on and this computer can reach it.");
  if (code === "EPROTO" || /wrong version number/i.test(e?.message ?? ""))
    return new HttpError(502, `${host} didn't speak HTTPS on that port.`, "Use https and port 8006, as in https://192.168.1.10:8006.");
  return new HttpError(502, `Talking to ${host} failed: ${e?.message ?? "unknown error"}.`);
}

/** A Proxmox sign-in ticket and its form token. */
export interface SignedIn {
  ticket: string;
  csrf: string;
}

export class PveClient {
  readonly origin: URL;
  private agent: http.Agent;

  constructor(private conn: ProxmoxConn) {
    this.origin = normalizeHost(conn.host);
    this.agent =
      this.origin.protocol === "https:"
        ? new https.Agent({ keepAlive: true, maxSockets: 8, rejectUnauthorized: !conn.insecureTLS })
        : new http.Agent({ keepAlive: true, maxSockets: 8 });
  }

  get host() {
    return this.origin.host;
  }

  get<T>(path: string, params?: Params) {
    return this.request<T>("GET", path, params);
  }
  post<T>(path: string, params?: Params) {
    return this.request<T>("POST", path, params);
  }
  put<T>(path: string, params?: Params) {
    return this.request<T>("PUT", path, params);
  }
  del<T>(path: string, params?: Params) {
    return this.request<T>("DELETE", path, params);
  }

  /** POST as a signed-in Proxmox user (a ticket from the helper) instead of with the API token. */
  postAs<T>(path: string, params: Params | undefined, as: SignedIn) {
    return this.request<T>("POST", path, params, 15000, as);
  }

  request<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, params?: Params, timeoutMs = 15000, as?: SignedIn): Promise<T> {
    const q = encode(params);
    const url = new URL(`/api2/json${path}`, this.origin);
    let body: string | undefined;
    if (method === "GET" || method === "DELETE") q.forEach((v, k) => url.searchParams.set(k, v));
    else body = q.toString();
    const lib = url.protocol === "https:" ? https : http;
    return new Promise<T>((resolve, reject) => {
      const req = lib.request(
        url,
        {
          method,
          agent: this.agent,
          headers: {
            ...(as
              ? { Cookie: `PVEAuthCookie=${encodeURIComponent(as.ticket)}`, CSRFPreventionToken: as.csrf }
              : { Authorization: `PVEAPIToken=${this.conn.tokenId.trim()}=${this.conn.secret.trim()}` }),
            Accept: "application/json",
            ...(body !== undefined ? { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(body) } : {}),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            const status = res.statusCode ?? 0;
            let json: { data?: unknown; errors?: Record<string, string>; message?: string } | null = null;
            try {
              json = text ? JSON.parse(text) : null;
            } catch {
              /* Proxmox sends plain text for some errors */
            }
            if (status >= 200 && status < 300) return resolve((json?.data ?? null) as T);
            const reason = (res.statusMessage || "").trim();
            const detail = json?.errors ? Object.entries(json.errors).map(([k, v]) => `${k}: ${String(v).trim()}`).join("; ") : "";
            if (status === 401) return reject(new HttpError(401, "Proxmox rejected the API token.", "Check the token ID and secret. The ID looks like dashboard@pve!web, and the secret is shown once when you create the token."));
            if (status === 403) {
              // "Permission check failed (/nodes/pve, Sys.AccessNetwork)": name the missing permission and how to add it.
              const m = /Permission check failed \(([^,]+),\s*([A-Za-z.]+)\)/.exec(reason);
              if (m) {
                const user = this.conn.tokenId.split("!")[0];
                return reject(
                  new HttpError(
                    403,
                    `The API token is missing the ${m[2]} permission on ${m[1]}.`,
                    `Add it to the role of ${user}. In the Proxmox shell: pveum role modify ${DASHBOARD_ROLE} --append 1 --privs ${m[2]} (use your role's name if it isn't ${DASHBOARD_ROLE}). Or run Sign in once again in Settings, which updates the role for you.`,
                  ),
                );
              }
              if (/root@pam/i.test(reason + detail)) return reject(new HttpError(403, `Proxmox only lets root@pam do that: ${reason}.`));
              return reject(new HttpError(403, `The API token isn't allowed to do that${reason ? ` (${reason})` : ""}.`, "Give the token's user the Dashboard role on /, and create the token with privilege separation off. The setup steps under “How to make an API token” list the exact commands."));
            }
            if (status === 501 || (status === 400 && /no such|not implemented/i.test(reason + detail)))
              return reject(new HttpError(501, `This Proxmox version doesn't support that yet${reason ? ` (${reason})` : ""}.`));
            return reject(new HttpError(status >= 500 ? 502 : status, `Proxmox said: ${[reason, detail].filter(Boolean).join(". ") || `HTTP ${status}`}.`));
          });
        },
      );
      // An overall deadline, not just an idle timer: the idle timer doesn't cover a connect that the OS keeps retrying (about 21 s on Windows).
      const deadline = setTimeout(() => req.destroy(Object.assign(new Error("timeout"), { code: "TIMEOUT" })), timeoutMs);
      req.on("close", () => clearTimeout(deadline));
      req.on("error", (e) => reject(explain(e, this.origin.host)));
      if (body !== undefined) req.write(body);
      req.end();
    });
  }

  /** Wait for a task to finish. Calls onLine with each new log line. Returns the exit status. */
  async waitTask(upid: string, onLine?: (t: string) => void, timeoutMs = 30 * 60 * 1000): Promise<string> {
    const node = upid.split(":")[1];
    const enc = encodeURIComponent(upid);
    let next = 0;
    const start = Date.now();
    for (;;) {
      const lines = await this.get<{ n: number; t: string }[]>(`/nodes/${node}/tasks/${enc}/log`, { start: next, limit: 500 });
      for (const l of lines ?? []) {
        if (l.n > next) {
          next = l.n;
          if (l.t && l.t !== "no content") onLine?.(l.t);
        }
      }
      const st = await this.get<{ status: string; exitstatus?: string }>(`/nodes/${node}/tasks/${enc}/status`);
      if (st.status === "stopped") return st.exitstatus ?? "unknown";
      if (Date.now() - start > timeoutMs) throw new HttpError(504, "The task is taking longer than 30 minutes. It's still running on the host.");
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}
