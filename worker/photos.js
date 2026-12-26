const MAX_BYTES = 6_000_000;

/** POST /api/s3-presign — keeps the client contract; uploadUrl is a same-origin PUT handled below. */
export async function presign(request, env) {
  if (request.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405 });
  const key = `arrowzs/${Date.now()}-${crypto.randomUUID()}.jpg`;
  const publicBase = (env.R2_PUBLIC_URL || "").replace(/\/$/, "");
  return Response.json({ ok: true, uploadUrl: `/api/photo-put?key=${encodeURIComponent(key)}`, publicUrl: `${publicBase}/${key}`, key });
}

export async function photoPut(request, env) {
  if (request.method !== "PUT") return Response.json({ error: "Method not allowed" }, { status: 405 });
  const key = new URL(request.url).searchParams.get("key") || "";
  if (!/^arrowzs\/\d+-[0-9a-f-]{36}\.jpg$/.test(key)) return Response.json({ error: "bad key" }, { status: 400 });
  const buf = await request.arrayBuffer();
  if (!buf.byteLength || buf.byteLength > MAX_BYTES) return Response.json({ error: "bad size" }, { status: 413 });
  await env.PHOTOS.put(key, buf, { httpMetadata: { contentType: "image/jpeg" } });
  return Response.json({ ok: true, key });
}
