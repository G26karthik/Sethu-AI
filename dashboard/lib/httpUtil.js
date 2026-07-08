// Small helpers shared by every Node Vercel function in api/.

/**
 * Derives this deployment's own public base URL from the incoming request's
 * Host header. Used so agents can call sibling functions (e.g. the Intake
 * webhook calling the Forecast agent) without hardcoding a domain — this
 * works identically on localhost (vercel dev), preview deployments, and
 * production, with no extra env var required.
 */
export function baseUrlFromReq(req) {
  if (process.env.PUBLIC_BASE_URL) return process.env.PUBLIC_BASE_URL.replace(/\/$/, "");
  const proto = req.headers["x-forwarded-proto"] || "https";
  const host = req.headers["host"];
  return `${proto}://${host}`;
}

export function sendJson(res, status, body) {
  res.status(status).setHeader("content-type", "application/json").send(JSON.stringify(body));
}

export function methodNotAllowed(res, allowed) {
  res.setHeader("Allow", allowed.join(", "));
  sendJson(res, 405, { error: `Method not allowed. Use ${allowed.join(" or ")}.` });
}
