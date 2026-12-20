// Private, single-household relay. No public registration, backup credentials or plaintext.
import { createHash, timingSafeEqual } from "node:crypto";

export async function relay(req, expected, openStore) {
  const reply = (status, data = {}) => Response.json(data, {
    status, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }
  });
  if (req.method !== "POST") return reply(405);
  if (!/^[a-f0-9]{64}$/.test(expected || "")) return reply(503);
  const auth = req.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/);
  if (!auth || !timingSafeEqual(createHash("sha256").update(auth[1]).digest(), Buffer.from(expected, "hex"))) return reply(403);
  if (!(req.headers.get("content-type") || "").startsWith("application/json")) return reply(415);
  try {
    const body = await req.text();
    if (body.length > 1650000) return reply(413);
    const {op, part, value, rev} = JSON.parse(body);
    const isHead = part === "head";
    if (!isHead && !/^[a-f0-9]{32}-[0-9]{1,3}$/.test(String(part))) return reply(400);
    if (typeof part !== "string") return reply(400);
    const store = openStore();
    const key = expected + "/" + part;
    if (op === "read") {
      const item = await store.getWithMetadata(key, { type: "text" });
      return reply(200, {value: item?.data ?? null, rev: item?.etag ?? null});
    }
    if (op === "release" && !isHead) {
      await store.delete(key);
      return reply(200);
    }
    if (op !== "write" || typeof value !== "string" || !/^[A-Za-z0-9+/=]{40,1600000}$/.test(value)
        || (isHead && value.length > 24000)) return reply(400);
    if (rev !== null && (!isHead || typeof rev !== "string" || !rev || rev.length > 200 || /[\r\n]/.test(rev))) return reply(400);
    const result = await store.set(key, value, rev === null ? {onlyIfNew:true} : {onlyIfMatch:rev});
    return reply(result.modified ? 200 : 409, {rev: result.etag});
  } catch { return reply(502); }
}
