import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { promisify } from 'node:util';

const scryptAsync = promisify(crypto.scrypt);

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

export function isSigningSecretConfigured(): boolean {
  const configured = process.env.AUTH_TOKEN_SECRET?.trim();
  return Boolean(configured && configured.length >= 32);
}

export function getSigningSecret(): string {
  const configured = process.env.AUTH_TOKEN_SECRET?.trim();
  if (configured && configured.length >= 32) {
    return configured;
  }
  return EPHEMERAL_SECRET;
}

export function computeHmacSha256Hex(payload: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export function verifyHmacSha256Hex(payload: string, providedSig: string, secret: string): boolean {
  if (!providedSig || typeof providedSig !== 'string' || !secret) return false;
  const expected = computeHmacSha256Hex(payload, secret);
  const a = Buffer.from(providedSig.trim().toLowerCase(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export const SESSION_COOKIE_NAME = 'folio_session';
export const CSRF_COOKIE_NAME = 'folio_csrf';
const MAX_JSON_BODY_BYTES = 64 * 1024; // 64 KB cap for auth/admin/billing JSON payloads

export const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

export const CSP_HEADER = [
  "default-src 'self'",
  "script-src 'self' https://checkout.razorpay.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https://*.razorpay.com",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://api.razorpay.com https://lumberjack.razorpay.com",
  "frame-src 'self' https://api.razorpay.com https://checkout.razorpay.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

export function applySecurityHeaders(res: ServerResponse, isApi = false): void {
  for (const [key, val] of Object.entries(SECURITY_HEADERS)) {
    res.setHeader(key, val);
  }
  if (isApi) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
  } else {
    res.setHeader('Content-Security-Policy', CSP_HEADER);
  }
}

export function getAllowedOrigins(): Set<string> {
  const raw = process.env.ALLOWED_ORIGINS || 'http://127.0.0.1:4173,http://localhost:4173,http://127.0.0.1:5173,http://localhost:5173';
  const origins = new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
  if (process.env.VERCEL_URL) {
    origins.add(`https://${process.env.VERCEL_URL.trim()}`);
  }
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    origins.add(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL.trim()}`);
  }
  return origins;
}

export function applyCorsHeaders(req: IncomingMessage, res: ServerResponse): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  const hostHeader = req.headers['x-forwarded-host'] ?? req.headers.host;
  const host = Array.isArray(hostHeader) ? hostHeader[0] : hostHeader;
  const isSameOrigin =
    typeof host === 'string' &&
    host.length > 0 &&
    (origin === `https://${host}` || origin === `http://${host}`);
  const allowed = getAllowedOrigins();
  if (!isSameOrigin && !allowed.has(origin)) {
    return false;
  }
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-CSRF-Token');
  res.setHeader('Vary', 'Origin');
  return true;
}

/* -------------------------------------------------------------------------- */
/* Password Hashing (scrypt + constant-time comparison)                       */
/* -------------------------------------------------------------------------- */

const COMMON_WEAK_PASSWORDS = new Set([
  'password123',
  'password123!',
  'qwerty12345',
  'admin123456',
  '1234567890',
  'letmein123!',
  'welcome123!',
]);

export function validatePasswordStrength(password: string): string | null {
  if (typeof password !== 'string') return 'Password is required.';
  if (password.length < 10) return 'Password must be at least 10 characters long.';
  if (password.length > 128) return 'Password must not exceed 128 characters.';
  if (!/[a-z]/.test(password)) return 'Password must include a lowercase letter.';
  if (!/[A-Z]/.test(password)) return 'Password must include an uppercase letter.';
  if (!/\d/.test(password)) return 'Password must include a number.';
  if (!/[^A-Za-z0-9]/.test(password)) return 'Password must include a special character.';
  if (COMMON_WEAK_PASSWORDS.has(password.toLowerCase())) {
    return 'Please choose a less common password.';
  }
  return null;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return `scrypt:${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const derived = (await scryptAsync(password, salt, 64)) as Buffer;
    const expected = Buffer.from(hexHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/* Signed Session Tokens (HMAC-SHA256 JWT-like envelope)                      */
/* -------------------------------------------------------------------------- */

export interface SessionClaims {
  sub: string;
  email: string;
  role: 'analyst' | 'admin';
  iat: number;
  exp: number;
  jti: string;
}

function b64urlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function b64urlDecode(input: string): string {
  const pad = (4 - (input.length % 4)) % 4;
  const b64 = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(pad);
  return Buffer.from(b64, 'base64').toString('utf8');
}

export function signSessionToken(
  payload: Omit<SessionClaims, 'iat' | 'exp' | 'jti'>,
  ttlSeconds = 60 * 60 * 8
): string {
  const now = Math.floor(Date.now() / 1000);
  const fullClaims: SessionClaims = {
    ...payload,
    iat: now,
    exp: now + ttlSeconds,
    jti: crypto.randomUUID(),
  };
  const header = b64urlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64urlEncode(JSON.stringify(fullClaims));
  const data = `${header}.${body}`;
  const sig = b64urlEncode(crypto.createHmac('sha256', getSigningSecret()).update(data).digest());
  return `${data}.${sig}`;
}

export function verifySessionToken(token: string): SessionClaims | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  if (!header || !body || !sig) return null;

  const expectedSig = b64urlEncode(
    crypto.createHmac('sha256', getSigningSecret()).update(`${header}.${body}`).digest()
  );

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsedHeader = JSON.parse(b64urlDecode(header)) as { alg?: string };
    if (parsedHeader.alg !== 'HS256') return null;
    const claims = JSON.parse(b64urlDecode(body)) as SessionClaims;
    const now = Math.floor(Date.now() / 1000);
    if (!claims.sub || !claims.exp || claims.exp <= now) return null;
    return claims;
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* Cookies & CSRF                                                             */
/* -------------------------------------------------------------------------- */

export function parseCookies(req: IncomingMessage): Record<string, string> {
  const header = req.headers.cookie;
  const out: Record<string, string> = Object.create(null);
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function buildCookieHeader(
  name: string,
  value: string,
  opts: { httpOnly?: boolean; maxAge?: number; isSecure?: boolean }
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'SameSite=Strict',
  ];
  if (opts.httpOnly !== false) parts.push('HttpOnly');
  if (typeof opts.maxAge === 'number') parts.push(`Max-Age=${opts.maxAge}`);
  if (opts.isSecure) parts.push('Secure');
  return parts.join('; ');
}

export function isSecureRequest(req: IncomingMessage): boolean {
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim() === 'https') return true;
  return Boolean((req.socket as { encrypted?: boolean })?.encrypted);
}

export function generateCsrfToken(): string {
  return crypto.randomBytes(24).toString('hex');
}

export function verifyCsrf(req: IncomingMessage): boolean {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;

  const cookies = parseCookies(req);
  const cookieToken = cookies[CSRF_COOKIE_NAME];
  const headerToken = req.headers['x-csrf-token'];

  if (typeof headerToken !== 'string' || !cookieToken || !headerToken) {
    // Allow strict Bearer-authenticated API calls only if Origin matches or absent
    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      const origin = req.headers.origin;
      if (!origin || getAllowedOrigins().has(origin)) {
        return true;
      }
    }
    return false;
  }

  const a = Buffer.from(cookieToken);
  const b = Buffer.from(headerToken);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* -------------------------------------------------------------------------- */
/* Sliding-Window Rate Limiter                                                */
/* -------------------------------------------------------------------------- */

interface RateBucket {
  timestamps: number[];
}

export class SlidingWindowLimiter {
  private buckets = new Map<string, RateBucket>();

  check(key: string, maxRequests: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    const cutoff = now - windowMs;
    const bucket = this.buckets.get(key) ?? { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);

    if (bucket.timestamps.length >= maxRequests) {
      const oldest = bucket.timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      this.buckets.set(key, bucket);
      return { allowed: false, retryAfterSec };
    }

    bucket.timestamps.push(now);
    this.buckets.set(key, bucket);

    // Periodic cleanup to prevent unbounded memory growth
    if (this.buckets.size > 5000) {
      for (const [k, b] of this.buckets.entries()) {
        if (b.timestamps.every((t) => t <= cutoff)) {
          this.buckets.delete(k);
        }
      }
    }

    return { allowed: true, retryAfterSec: 0 };
  }

  reset(): void {
    this.buckets.clear();
  }
}

export const rateLimiter = new SlidingWindowLimiter();

export function getClientIp(req: IncomingMessage): string {
  const remote = req.socket?.remoteAddress || '127.0.0.1';
  if (process.env.TRUST_PROXY === 'true' || process.env.VERCEL === '1') {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      return xff.split(',')[0].trim();
    }
  }
  return remote;
}

/* -------------------------------------------------------------------------- */
/* Safe Input & JSON Body Parsing                                             */
/* -------------------------------------------------------------------------- */

export function sanitizePlainObject<T extends Record<string, unknown>>(obj: unknown): T {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return Object.create(null) as T;
  }
  const clean = Object.create(null) as Record<string, unknown>;
  for (const [key, val] of Object.entries(obj)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    clean[key] = val;
  }
  return clean as T;
}

export async function readRawBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > MAX_JSON_BODY_BYTES) {
        settled = true;
        req.resume();
        reject(Object.assign(new Error('Request payload too large.'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });

    req.on('error', () => {
      if (settled) return;
      settled = true;
      reject(Object.assign(new Error('Failed to read request body.'), { statusCode: 400 }));
    });
  });
}

export async function readSafeJsonBody<T extends Record<string, unknown>>(req: IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > MAX_JSON_BODY_BYTES) {
        settled = true;
        req.resume();
        reject(Object.assign(new Error('Request payload too large.'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (chunks.length === 0) {
        resolve(Object.create(null) as T);
        return;
      }
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(Object.assign(new Error('Expected a JSON object body.'), { statusCode: 400 }));
          return;
        }
        resolve(sanitizePlainObject<T>(parsed));
      } catch {
        reject(Object.assign(new Error('Invalid JSON payload.'), { statusCode: 400 }));
      }
    });

    req.on('error', () => {
      if (settled) return;
      settled = true;
      reject(Object.assign(new Error('Failed to read request body.'), { statusCode: 400 }));
    });
  });
}

export function sendJson(res: ServerResponse, status: number, body: unknown, extraCookies?: string[]): void {
  applySecurityHeaders(res, true);
  if (extraCookies && extraCookies.length > 0) {
    res.setHeader('Set-Cookie', extraCookies);
  }
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

export function sanitizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const email = raw.trim().toLowerCase();
  if (email.length < 5 || email.length > 254) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return null;
  return email;
}

export function sanitizeDisplayName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .trim()
    .slice(0, 80);
}

export function isProductionEnvironment(): boolean {
  return (
    process.env.VERCEL_ENV === 'production' ||
    process.env.VERCEL === '1' ||
    process.env.NODE_ENV === 'production'
  );
}

export function maskEmailForLog(email: string | null | undefined): string {
  if (!email || typeof email !== 'string') return 'unknown';
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.indexOf('@');
  if (at <= 0) return '***';
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  return `${local[0]}***@${domain}`;
}

export function redactSensitiveText(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:sb_secret|sb_publishable|rzp_live|rzp_test|AIza|sk-ant|sk-)[A-Za-z0-9\-_]{8,}\b/g, '[REDACTED]')
    .replace(/\beyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\b/g, '[REDACTED_JWT]')
    .slice(0, 400);
}

const SENSITIVE_LOG_KEY_RE = /(password|token|secret|authorization|cookie|apikey|api_key|service_role|anon_key|signature|key)/i;

function sanitizeLogMeta(meta?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!meta) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(meta)) {
    if (SENSITIVE_LOG_KEY_RE.test(key)) {
      out[key] = '[REDACTED]';
    } else if (key.toLowerCase().includes('email') && typeof val === 'string') {
      out[key] = maskEmailForLog(val);
    } else if (typeof val === 'string') {
      out[key] = redactSensitiveText(val);
    } else if (
      typeof val === 'number' ||
      typeof val === 'boolean' ||
      val === null ||
      val === undefined
    ) {
      out[key] = val;
    } else if (val instanceof Error) {
      out[key] = redactSensitiveText(val.message);
    } else {
      out[key] = redactSensitiveText(String(val));
    }
  }
  return out;
}

export function logServerEvent(
  level: 'info' | 'warn' | 'error',
  event: string,
  meta?: Record<string, unknown>
): void {
  const payload = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(meta ? { meta: sanitizeLogMeta(meta) } : {}),
  };
  const line = JSON.stringify(payload);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.info(line);
  }
}
