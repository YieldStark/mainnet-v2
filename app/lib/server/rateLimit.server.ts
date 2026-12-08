// A per-instance limit. Serverless instances do not share it, so it blunts
// bursts from one client; a hard limit belongs in the platform firewall.
const WINDOW_MS = 60_000;
const hits = new Map<string, { count: number; reset: number }>();

export function rateLimit(request: Request, bucket: string, perMinute: number): Response | null {
  const ip =
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0].trim() ??
    "unknown";
  const now = Date.now();
  if (hits.size > 5_000) {
    for (const [key, entry] of hits) if (entry.reset <= now) hits.delete(key);
  }
  const key = `${bucket}:${ip}`;
  let entry = hits.get(key);
  if (!entry || entry.reset <= now) {
    entry = { count: 0, reset: now + WINDOW_MS };
    hits.set(key, entry);
  }
  if (++entry.count <= perMinute) return null;
  return Response.json(
    { error: "Too many requests" },
    { status: 429, headers: { "Retry-After": String(Math.ceil((entry.reset - now) / 1000)) } }
  );
}
