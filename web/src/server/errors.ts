/** An error with a status code and a plain-language message that is safe to show in the UI. */
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public hint?: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export const badRequest = (msg: string, hint?: string) => new HttpError(400, msg, hint);
export const notFound = (msg: string) => new HttpError(404, msg);
export const conflict = (msg: string, hint?: string) => new HttpError(409, msg, hint);
export const unsupported = (msg: string, hint?: string) => new HttpError(501, msg, hint);
