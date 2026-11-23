import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import type { ZodType } from "zod";

const SESSION_COOKIE = "pawsense_session";
const SESSION_SECONDS = 8 * 60 * 60;

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

export function equalSecret(value: string, expected: string) {
  const hash = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(hash(value), hash(expected));
}

function sign(expiry: string, key: string) {
  return createHmac("sha256", key).update("pawsense:" + expiry).digest("base64url");
}

export function hasSession(request: NextRequest, key: string) {
  const cookie = request.cookies.get(SESSION_COOKIE)?.value ?? "";
  const [expires, signature] = cookie.split(".");
  return Boolean(signature && /^\d+$/.test(expires) && Number(expires) > Date.now() &&
    equalSecret(signature, sign(expires, key)));
}

export function sessionResponse(request: NextRequest, key?: string) {
  const expiry = String(Date.now() + SESSION_SECONDS * 1000);
  const response = json({ ok: true });
  response.cookies.set(SESSION_COOKIE, key ? expiry + "." + sign(expiry, key) : "", {
    httpOnly: true,
    secure: request.nextUrl.protocol === "https:" || process.env.VERCEL === "1",
    sameSite: "strict",
    path: "/",
    maxAge: key ? SESSION_SECONDS : 0,
  });
  return response;
}

export function requireSameOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (request.headers.get("sec-fetch-site") === "cross-site" ||
    (origin && origin !== "https://" + host && origin !== "http://" + host)) {
    throw new ApiError(403, "Permintaan berasal dari situs lain.");
  }
}

export async function parseJson<T>(request: Request, schema: ZodType<T>, maxBytes = 4096): Promise<T> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new ApiError(415, "Gunakan Content-Type application/json.");
  }
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, "Body JSON diperlukan.");
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        throw new ApiError(413, "Payload terlalu besar.");
      }
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
  } finally {
    reader.releaseLock();
  }

  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    throw new ApiError(400, "JSON tidak valid.");
  }

  const result = schema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue.path.join(".");
    throw new ApiError(400, path ? path + ": " + issue.message : issue.message);
  }
  return result.data;
}

export async function respond(handler: () => Promise<Response>) {
  try {
    return await handler();
  } catch (error) {
    if (error instanceof ApiError) return json({ error: error.message }, error.status);
    if ((error as { code?: string })?.code === "23505") {
      return json({ error: "Sudah ada jadwal di jam tersebut." }, 409);
    }
    console.error("PawSense API:", (error as { code?: string; name?: string })?.code ??
      (error as Error)?.name ?? "unknown");
    return json({ error: "Layanan penyimpanan sedang tidak tersedia." }, 503);
  }
}
