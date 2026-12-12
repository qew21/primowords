export const RADEON_PREVIEW_PATH = '/api/local/radeon/chat/completions';
const upstream = 'https://developer.amd.com.cn/radeon/api/v1/chat/completions';
const maxBytes = 1024 * 1024;
const allowedFields = new Set([
  'model', 'messages', 'stream', 'max_tokens', 'response_format', 'tools', 'tool_choice', 'chat_template_kwargs',
]);

export function isLoopbackHost(host) {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

function isLocalRequest(request, host, port) {
  const { localAddress, remoteAddress } = request.socket;
  const authority = request.headers.host;
  const suffix = port === 80 ? '' : ':' + port;
  return isLoopbackHost(host) && isLoopbackHost(localAddress) && isLoopbackHost(remoteAddress)
    && ['127.0.0.1', 'localhost', '[::1]'].some(name => authority === name + suffix)
    && request.headers.origin === 'http://' + authority;
}

function isChatRequest(body) {
  return body?.stream === false && typeof body.model === 'string' && body.model.trim().length > 0
    && Array.isArray(body.messages) && body.messages.length > 0
    && Number.isSafeInteger(body.max_tokens) && body.max_tokens > 0 && body.max_tokens <= 8192
    && Object.keys(body).every(key => allowedFields.has(key));
}

export async function handleRadeonPreview(request, response, { host, port, fetchImpl = fetch }) {
  function reply(status, data = { error: 'Radeon request failed' }) {
    if (response.destroyed || response.headersSent) return;
    response.writeHead(status, {
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(JSON.stringify(data));
  }

  if (request.url !== RADEON_PREVIEW_PATH || !isLocalRequest(request, host, port)) return reply(403);
  if (request.method !== 'POST') return reply(405);
  const authorization = request.headers.authorization;
  if (!/^Bearer [^\s,]+$/i.test(authorization ?? '')) return reply(401);
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') return reply(415);

  let body;
  try {
    let size = 0;
    const chunks = [];
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > maxBytes) {
        request.resume();
        return reply(413);
      }
      chunks.push(chunk);
    }
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!isChatRequest(body)) return reply(400);
  } catch {
    return reply(400);
  }

  if (response.destroyed) return;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  response.once('close', cancel);
  const deadline = AbortSignal.timeout(85_000);
  try {
    // Only this request's credential is used. Never relay cookies, redirects or upstream error bodies.
    const result = await fetchImpl(upstream, {
      method: 'POST',
      headers: { Authorization: authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.any([controller.signal, deadline]),
      redirect: 'error',
    });
    if (!result.ok) {
      await result.body?.cancel();
      return reply(result.status >= 400 ? result.status : 502);
    }
    return reply(200, await result.json());
  } catch {
    return reply(deadline.aborted ? 504 : 502);
  } finally {
    response.off('close', cancel);
  }
}
