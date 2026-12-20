// Respuestas JSON, errores con código HTTP y lectura del cuerpo, compartidos por las rutas.
export const MAX_BODY = 256 * 1024;
export const NO_CACHE = { 'cache-control': 'no-store' };

export const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', ...NO_CACHE, ...headers },
});
export const fail = (status, error) => json({ error }, status);

export class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

export async function readJson(req, max = MAX_BODY, tooBig = 'El presupuesto es demasiado grande.') {
  const text = await req.text();
  if (new TextEncoder().encode(text).length > max) throw new HttpError(413, tooBig);
  try { return JSON.parse(text); } catch { throw new HttpError(400, 'Los datos enviados no son válidos.'); }
}
