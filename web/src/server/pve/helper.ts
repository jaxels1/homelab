import { existsSync } from "node:fs";
import net from "node:net";
import { HttpError } from "../errors";

/** The root helper's socket on the node (deploy/helper.mjs). Missing anywhere else, such as on a PC. */
const SOCK = process.env.STEROIDS_HELPER_SOCKET ?? "/run/pve-dashboard-helper/helper.sock";

export function helperAvailable(): boolean {
  return existsSync(SOCK);
}

/** Send one request to the helper. Its progress lines go to onLog; resolves with its final answer. */
export function callHelper<T = Record<string, unknown>>(req: Record<string, unknown>, onLog?: (line: string) => void, timeoutMs = 30 * 60 * 1000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const sock = net.connect(SOCK);
    let buf = "";
    let done = false;
    const finish = (err: Error | null, val?: T) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sock.destroy();
      if (err) reject(err);
      else resolve(val as T);
    };
    const timer = setTimeout(() => finish(new HttpError(504, "The helper on the node took too long.")), timeoutMs);
    sock.on("connect", () => sock.write(JSON.stringify(req) + "\n"));
    sock.on("data", (b) => {
      buf += b.toString();
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        let msg: { log?: string; ok?: boolean; error?: string };
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.log !== undefined) onLog?.(msg.log);
        else if (msg.error) finish(new HttpError(502, msg.error));
        else if (msg.ok) finish(null, msg as T);
      }
    });
    sock.on("error", (e) => finish(new HttpError(502, `Couldn't reach the helper on the node: ${e.message}`, "Run the installer again to set it up.")));
    sock.on("close", () => finish(new HttpError(502, "The helper on the node stopped answering.")));
  });
}
