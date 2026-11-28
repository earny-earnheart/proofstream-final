function tokenOk(given, want) {
  if (!want || typeof given !== "string" || given.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= given.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}
function bearerToken(request) {
  return (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
}
function cookieToken(request) {
  const cookie = (request.headers.get("cookie") || "").split(";").map((s) => s.trim()).find((s) => s.startsWith("cos_token="));
  if (!cookie) return "";
  return decodeURIComponent(cookie.slice("cos_token=".length));
}
// Fail closed: dashboard data is not served unless DASH_TOKEN is configured.
function requireAuth(request, env) {
  if (!env.DASH_TOKEN) {
    return new Response(JSON.stringify({ error: "dashboard_not_configured" }, null, 2), {
      status: 503,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
    });
  }
  const url = new URL(request.url);
  const tok = url.searchParams.get("t") || bearerToken(request) || cookieToken(request);
  if (!tokenOk(tok, env.DASH_TOKEN)) return new Response("Unauthorized", { status: 401 });
  return null;
}

// Writes from the page need a JSON body (a cross-site form cannot send one
// without a CORS preflight) and, when the browser sends one, a same-origin Origin.
function writeGuard(request) {
  const refuse = (error, status) => new Response(JSON.stringify({ error }, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
  if (request.method !== "POST") return refuse("POST only", 405);
  if (!(request.headers.get("content-type") || "").startsWith("application/json")) {
    return refuse("content-type must be application/json", 415);
  }
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return refuse("cross-origin write refused", 403);
  return null;
}
function tokenCookieHeaders(request, env) {
  const url = new URL(request.url);
  const t = url.searchParams.get("t");
  if (!t || !env.DASH_TOKEN || !tokenOk(t, env.DASH_TOKEN)) return {};
  const secure = url.protocol === "https:" || request.headers.get("x-forwarded-proto") === "https";
  const secureFlag = secure ? "; Secure" : "";
  return {
    "set-cookie": `cos_token=${encodeURIComponent(t)}; Path=/; HttpOnly${secureFlag}; SameSite=Lax; Max-Age=2592000`
  };
}
function ingestAuthorized(request, env) {
  return tokenOk(bearerToken(request), env.INGEST_TOKEN);
}

export { ingestAuthorized, requireAuth, tokenCookieHeaders, tokenOk, writeGuard };
