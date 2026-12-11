'use strict';
const http = require('node:http');

// A fixed loopback destination, never a URL or host supplied by a guest.
function playerProxy({ port = 8080, enabled = () => false } = {}) {
  return (req, res, next) => {
    const rawPath = req.url.split('?')[0];
    if (!rawPath.startsWith('/play/') && !rawPath.startsWith('/api/play/')) return next();
    // Reject ambiguous paths before either Express or an upstream can decode them.
    if (!/^\/(?:play|api\/play)\/[a-zA-Z0-9_./-]*$/.test(rawPath) ||
        rawPath.split('/').some((s) => s === '.' || s === '..') || rawPath.includes('//')) {
      return res.status(400).end();
    }
    if (!enabled()) return res.status(503).end();
    if (!['GET', 'POST', 'HEAD'].includes(req.method)) return res.status(405).end();
    const headers = { 'x-forwarded-for': req.socket.remoteAddress };
    // Do not forward cookies, proxy headers, hop-by-hop headers, or guest Host.
    for (const name of ['authorization', 'content-type', 'accept', 'last-event-id']) {
      if (req.headers[name]) headers[name] = req.headers[name];
    }
    const upstream = http.request({ hostname: '127.0.0.1', port, method: req.method,
      path: req.url, headers }, (reply) => {
      res.statusCode = reply.statusCode;
      for (const name of ['content-type', 'cache-control', 'content-security-policy', 'retry-after']) {
        if (reply.headers[name]) res.setHeader(name, reply.headers[name]);
      }
      // Player scripts and SSE are same-origin. The splash keeps its stricter CSP.
      if (!reply.headers['content-security-policy']) res.setHeader('Content-Security-Policy',
        "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
      res.flushHeaders();
      reply.on('error', () => res.destroy());
      reply.pipe(res);
    });
    upstream.setTimeout(45000, () => upstream.destroy());
    upstream.on('error', () => {
      if (!res.headersSent) res.status(502).end();
      else res.destroy();
    });
    req.on('aborted', () => upstream.destroy());
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  };
}
module.exports = { playerProxy };
