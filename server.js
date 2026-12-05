const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT_DIR = __dirname;
const COOKIE_NAME = 'adsile_session';
const MAX_BODY_BYTES = 4096;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

/** @type {Map<string, number>} */
const sessions = new Map();

/**
 * Parses a .env-formatted file into a key-value map.
 * @param {string} filePath
 * @returns {Record<string, string>}
 */
function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const result = {};
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const eqIndex = line.indexOf('=');
    if (eqIndex === -1) continue;

    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) result[key] = value;
  }
  return result;
}

/**
 * Loads configuration from .env, .env.local, and process.env.
 * Priority: process.env > .env.local > .env
 * @returns {{ code: string, port: number }}
 */
function getConfig() {
  const baseEnv = parseEnvFile(path.join(ROOT_DIR, '.env'));
  const localEnv = parseEnvFile(path.join(ROOT_DIR, '.env.local'));
  const merged = { ...baseEnv, ...localEnv };

  const code = (process.env.CODE ?? merged.CODE ?? '').trim();
  const portRaw = process.env.PORT ?? merged.PORT ?? '3000';
  const port = Number.parseInt(portRaw, 10) || 3000;

  return { code, port };
}

/**
 * Parses HTTP Cookie header into key-value pairs.
 * @param {string | undefined} cookieHeader
 * @returns {Record<string, string>}
 */
function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;

  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex === -1) continue;
    const name = part.slice(0, eqIndex).trim();
    const val = part.slice(eqIndex + 1).trim();
    if (name) cookies[name] = decodeURIComponent(val);
  }
  return cookies;
}

/**
 * Checks whether the request carries an active, unexpired session cookie.
 * @param {http.IncomingMessage} req
 * @returns {string | null} Valid session token or null
 */
function getValidSession(req) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[COOKIE_NAME];
  if (!token) return null;

  const expiresAt = sessions.get(token);
  if (!expiresAt) return null;

  if (Date.now() > expiresAt) {
    sessions.delete(token);
    return null;
  }
  return token;
}

/**
 * Constant-time string comparison.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function safeEqual(a, b) {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Sends a JSON response.
 * @param {http.ServerResponse} res
 * @param {number} statusCode
 * @param {unknown} payload
 * @param {Record<string, string>} [extraHeaders]
 */
function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

/**
 * Serves an HTML file from ROOT_DIR.
 * @param {http.ServerResponse} res
 * @param {string} filename
 */
function serveHtml(res, filename) {
  const filePath = path.join(ROOT_DIR, filename);
  fs.readFile(filePath, 'utf8', (err, html) => {
    if (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Internal server error');
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(html);
  });
}

/**
 * Reads request body up to MAX_BODY_BYTES.
 * @param {http.IncomingMessage} req
 * @returns {Promise<string>}
 */
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  if (req.method === 'GET' && pathname === '/') {
    if (getValidSession(req)) {
      res.writeHead(302, { Location: '/hello', 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    serveHtml(res, 'index.html');
    return;
  }

  if (req.method === 'GET' && (pathname === '/hello' || pathname === '/hello.html')) {
    if (!getValidSession(req)) {
      res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    serveHtml(res, 'hello.html');
    return;
  }

  if (req.method === 'POST' && pathname === '/api/verify') {
    const { code: expectedCode } = getConfig();
    if (!expectedCode) {
      sendJson(res, 500, {
        ok: false,
        error: 'Server CODE is not configured in .env.local.',
      });
      return;
    }

    try {
      const raw = await readBody(req);
      const parsed = JSON.parse(raw || '{}');
      const submittedCode = typeof parsed.code === 'string' ? parsed.code.trim() : '';

      if (!submittedCode || !safeEqual(submittedCode, expectedCode)) {
        sendJson(res, 401, { ok: false, error: 'Invalid access code.' });
        return;
      }

      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(token, Date.now() + SESSION_TTL_MS);

      sendJson(
        res,
        200,
        { ok: true, redirect: '/hello' },
        {
          'Set-Cookie': `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/`,
        }
      );
    } catch {
      sendJson(res, 400, { ok: false, error: 'Invalid request.' });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/api/logout') {
    const token = getValidSession(req);
    if (token) sessions.delete(token);

    sendJson(
      res,
      200,
      { ok: true, redirect: '/' },
      {
        'Set-Cookie': `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`,
      }
    );
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

const { port, code } = getConfig();
server.listen(port, () => {
  console.log(`ADSILE server running at http://localhost:${port}`);
  if (!code) {
    console.warn('Warning: CODE is not set. Add CODE=XXXXXX to .env.local.');
  }
});
