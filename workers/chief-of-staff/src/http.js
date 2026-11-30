var json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data, null, 2), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra }
});
var HttpError = class extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
};
var bad = (message, extra) => {
  throw new HttpError(422, message, extra);
};
function sqlError(err) {
  if (err instanceof HttpError) return json({ error: err.message, ...err.extra }, err.status);
  console.error("request failure", err?.stack || err);
  return json({ error: "internal error" }, 500);
}

export { HttpError, bad, json, sqlError };
