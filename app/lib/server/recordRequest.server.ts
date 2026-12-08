import { data } from "react-router";
import { rateLimit } from "./rateLimit.server";
import { VerificationError } from "./verifyTx.server";

const MAX_BODY_BYTES = 4_096;

/** Shared handling for the endpoints that save a transaction. */
export async function recordRequest(
  request: Request,
  what: string,
  save: (body: any) => Promise<number | undefined>
) {
  if (request.method !== "POST") return data({ error: "Method not allowed" }, { status: 405 });
  const limited = rateLimit(request, "record", 30);
  if (limited) return limited;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return data({ error: "Request body is too large" }, { status: 413 });
    let body: any;
    try {
      body = JSON.parse(raw);
    } catch {
      return data({ error: "Invalid JSON" }, { status: 400 });
    }
    if (!body || typeof body !== "object") return data({ error: "Invalid body" }, { status: 400 });
    return data({ success: true, id: await save(body) });
  } catch (error) {
    if (error instanceof VerificationError) {
      return data({ error: error.message }, { status: error.status });
    }
    console.error(`Error recording ${what}:`, error);
    return data({ error: `Failed to record ${what}` }, { status: 500 });
  }
}
