import { createServer } from 'node:http';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import {
  ApiError, consent, credentials, readBody, validateConversations, validateProfile, validateProgress
} from './api-validation.mjs';
import { askCoach, coachConfigured } from './coach.mjs';

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 4173);
const production = process.env.NODE_ENV === 'production';
const origin = process.env.APP_ORIGIN ? new URL(process.env.APP_ORIGIN).origin : null;
if (production && !origin?.startsWith('https://')) throw new Error('Set an HTTPS APP_ORIGIN in production.');
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Set a valid PORT.');

const localOrigins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://[::1]:${port}`]);
const publicRoot = fileURLToPath(new URL('./public', import.meta.url));
const databasePath = process.env.DATABASE_PATH || fileURLToPath(new URL('./data/fitness.sqlite', import.meta.url));
if (databasePath !== ':memory:') mkdirSync(dirname(databasePath), { recursive: true, mode: 0o700 });
const database = new DatabaseSync(databasePath);
database.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA secure_delete = ON;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    account_consent_at INTEGER NOT NULL,
    profile TEXT,
    progress TEXT NOT NULL DEFAULT '[]',
    conversations TEXT NOT NULL DEFAULT '[]'
  ) STRICT;
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires_at);
  CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account_id);
`);

const findAccount = database.prepare('SELECT * FROM accounts WHERE email = ?');
const sessionAccount = database.prepare(`
  SELECT accounts.* FROM sessions JOIN accounts ON account_id = accounts.id
  WHERE token_hash = ? AND expires_at > ?
`);
const insertAccount = database.prepare('INSERT INTO accounts (email, password_hash, account_consent_at) VALUES (?, ?, ?)');
const insertSession = database.prepare('INSERT INTO sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)');
const clearSession = database.prepare('DELETE FROM sessions WHERE token_hash = ?');
const clearExpired = database.prepare('DELETE FROM sessions WHERE expires_at <= ?');
const deleteAccount = database.prepare('DELETE FROM accounts WHERE id = ?');
const editors = {
  '/api/profile': { field: 'profile', validate: validateProfile, save: database.prepare('UPDATE accounts SET profile = ? WHERE id = ? AND profile IS ?') },
  '/api/progress': { field: 'progress', validate: validateProgress, save: database.prepare('UPDATE accounts SET progress = ? WHERE id = ? AND progress IS ?') },
  '/api/conversations': { field: 'conversations', validate: validateConversations, save: database.prepare('UPDATE accounts SET conversations = ? WHERE id = ? AND conversations IS ?') }
};
const sessionDuration = 7 * 24 * 60 * 60 * 1000;
const sessionCookie = production ? '__Host-fitness_buddy' : 'fitness_buddy';
const scryptAsync = promisify(scrypt);
const dummyPassword = `${randomBytes(16).toString('hex')}:${randomBytes(64).toString('hex')}`;

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

function snapshot(account) {
  return {
    user: account ? { email: account.email } : null,
    profile: account?.profile ? JSON.parse(account.profile) : null,
    progress: account ? JSON.parse(account.progress) : [],
    conversations: account ? JSON.parse(account.conversations) : [],
    versions: account ? {
      profile: fieldVersion(account.id, 'profile', account.profile),
      progress: fieldVersion(account.id, 'progress', account.progress),
      conversations: fieldVersion(account.id, 'conversations', account.conversations)
    } : {},
    aiConfigured: coachConfigured
  };
}

function tokenHash(request) {
  const token = request.headers.cookie?.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(`${sessionCookie}=`))?.slice(sessionCookie.length + 1);
  return /^[a-f\d]{64}$/u.test(token ?? '') ? hashToken(token) : '';
}

function currentAccount(request) {
  return sessionAccount.get(tokenHash(request), Date.now());
}

function requireSameAccount(request, account) {
  const current = currentAccount(request);
  if (!current || current.id !== account.id) throw new ApiError(401, 'Sign in to use this feature.');
  return current;
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function fieldVersion(accountId, field, serialized) {
  const digest = createHash('sha256').update(`${accountId}:${field}:${serialized ?? 'null'}`).digest('hex');
  return `"${digest}"`;
}

function setCookie(response, token, maxAge) {
  const secure = production ? '; Secure' : '';
  response.setHeader('Set-Cookie', `${sessionCookie}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`);
}

function createSession(request, response, account) {
  const now = Date.now();
  clearExpired.run(now);
  clearSession.run(tokenHash(request));
  const token = randomBytes(32).toString('hex');
  insertSession.run(hashToken(token), account.id, now + sessionDuration);
  setCookie(response, token, sessionDuration / 1000);
}

async function derivePassword(password, salt) {
  return scryptAsync(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

async function makePassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await derivePassword(password, salt);
  return `${salt}:${key.toString('hex')}`;
}

async function validPassword(password, stored) {
  const [salt, key] = stored.split(':');
  return timingSafeEqual(await derivePassword(password, salt), Buffer.from(key, 'hex'));
}

const requestLimits = new Map();
const rateWindow = 15 * 60 * 1000;
const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of requestLimits) {
    if (entry.expires <= now) requestLimits.delete(key);
  }
}, 60_000);
cleanupTimer.unref();

function rateLimit(key, maximum) {
  const now = Date.now();
  let entry = requestLimits.get(key);
  if (!entry || entry.expires <= now) {
    if (requestLimits.size >= 10000 && !entry) throw new ApiError(429, 'Too many requests. Try again later.');
    entry = { count: 0, expires: now + rateWindow };
    requestLimits.set(key, entry);
  }
  if (entry.count >= maximum) throw new ApiError(429, 'Too many requests. Try again later.');
  entry.count += 1;
}

function verifyBrowserRequest(request, checkOrigin) {
  const requestOrigin = request.headers.origin;
  const requestHost = request.headers.host;
  const allowedHosts = origin ? [new URL(origin).host] : [...localOrigins].map((value) => new URL(value).host);
  if (!allowedHosts.includes(requestHost)) {
    throw new ApiError(421, 'Open the configured application address.');
  }
  const expectedOrigin = origin ?? `http://${requestHost}`;
  if (checkOrigin && (request.headers['sec-fetch-site'] === 'cross-site' ||
      (requestOrigin && requestOrigin !== expectedOrigin))) {
    throw new ApiError(403, 'Open this feature from the fitness app.');
  }
}

async function api(request, response, path) {
  const account = currentAccount(request);
  const action = `${request.method} ${path}`;
  if (action === 'GET /api/account') return json(response, 200, snapshot(account));

  if (action === 'POST /api/register' || action === 'POST /api/login') {
    const body = await readBody(request);
    const { email, password } = credentials(body);
    rateLimit(`identity:${request.socket.remoteAddress}`, 60);
    rateLimit(`email:${email}`, 12);
    let nextAccount = findAccount.get(email);
    if (path === '/api/register') {
      consent(body.accountConsent);
      if (nextAccount) throw new ApiError(409, 'An account with that email already exists.');
      const passwordHash = await makePassword(password);
      try {
        insertAccount.run(email, passwordHash, Date.now());
      } catch (error) {
        if (error.errcode === 2067) throw new ApiError(409, 'An account with that email already exists.');
        throw error;
      }
      nextAccount = findAccount.get(email);
    } else {
      const valid = await validPassword(password, nextAccount?.password_hash ?? dummyPassword);
      if (!valid || !nextAccount || findAccount.get(email)?.id !== nextAccount.id) {
        throw new ApiError(401, 'Email or password is incorrect.');
      }
    }
    createSession(request, response, nextAccount);
    return json(response, path === '/api/register' ? 201 : 200, snapshot(nextAccount));
  }

  if (action === 'POST /api/logout') {
    clearSession.run(tokenHash(request));
    setCookie(response, '', 0);
    return json(response, 200, snapshot(null));
  }
  if (!account) throw new ApiError(401, 'Sign in to use this feature.');

  if (action === 'DELETE /api/account') {
    const { password } = await readBody(request);
    rateLimit(`delete:${account.id}`, 8);
    if (typeof password !== 'string' || password.length > 128 || !(await validPassword(password, account.password_hash))) {
      throw new ApiError(401, 'Enter your current password.');
    }
    requireSameAccount(request, account);
    deleteAccount.run(account.id);
    setCookie(response, '', 0);
    return json(response, 200, snapshot(null));
  }

  if (request.method === 'PUT' && Object.hasOwn(editors, path)) {
    const { field, validate, save } = editors[path];
    const body = await readBody(request);
    consent(body.consent);
    const value = validate(body[field]);
    const serialized = value === null ? null : JSON.stringify(value);
    const current = requireSameAccount(request, account);
    const previous = current[field];
    const expected = request.headers['if-match'];
    const conflict = 'This information changed since you opened it. Review the latest data and try again.';
    if (expected && expected !== fieldVersion(account.id, field, previous)) throw new ApiError(412, conflict);
    if (!save.run(serialized, account.id, previous).changes) {
      requireSameAccount(request, account);
      throw new ApiError(412, conflict);
    }
    response.setHeader('ETag', fieldVersion(account.id, field, serialized));
    return json(response, 200, { [field]: value });
  }

  if (action === 'POST /api/chat') {
    const body = await readBody(request);
    rateLimit('chat:global', 100);
    rateLimit(`chat:${account.id}`, 20);
    const current = requireSameAccount(request, account);
    const profile = current.profile ? JSON.parse(current.profile) : null;
    return json(response, 200, await askCoach(body, profile));
  }

  throw new ApiError(404, 'This feature could not be found.');
}

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

async function servePublic(request, response, path) {
  if (!['GET', 'HEAD'].includes(request.method)) throw new ApiError(405, 'This method is unavailable.');
  const extension = extname(path).toLowerCase();
  const asset = extension ? resolve(publicRoot, `.${path}`) : resolve(publicRoot, 'index.html');
  const type = contentTypes[extension || '.html'];
  if (!asset.startsWith(publicRoot + sep) || !type) throw new ApiError(404, 'File not found.');
  let contents;
  try {
    const actual = await realpath(asset);
    if (!actual.startsWith(publicRoot + sep)) throw new ApiError(404, 'File not found.');
    contents = await readFile(actual);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EISDIR') throw new ApiError(404, 'File not found.');
    throw error;
  }
  response.writeHead(200, {
    'Content-Type': type,
    'Content-Length': contents.length,
    'Cache-Control': type.startsWith('text/html') ? 'no-cache' : 'public, max-age=300'
  });
  response.end(request.method === 'HEAD' ? undefined : contents);
}

const server = createServer(async (request, response) => {
  response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data:; font-src 'self' https://fonts.gstatic.com; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (production) response.setHeader('Strict-Transport-Security', 'max-age=31536000');
  try {
    let path;
    try {
      path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    } catch {
      throw new ApiError(400, 'This address is invalid.');
    }
    if (path.includes('\\') || path.includes('\0')) throw new ApiError(400, 'This address is invalid.');
    verifyBrowserRequest(request, path.startsWith('/api/'));
    if (path.startsWith('/api/')) await api(request, response, path);
    else await servePublic(request, response, path);
  } catch (error) {
    if (!(error instanceof ApiError)) console.error('Request failed', error.code || error.name);
    if (!response.headersSent && !response.destroyed) {
      json(response, error instanceof ApiError ? error.status : 500, {
        error: error instanceof ApiError ? error.message : 'Something went wrong. Try again in a moment.'
      });
    }
  }
});

server.requestTimeout = 60_000;
server.headersTimeout = 15_000;
server.listen(port, host, () => console.log(`Your Fitness Buddy listening on http://${host}:${port}`));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => database.close()));
}
