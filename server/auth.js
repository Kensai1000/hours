import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { HttpError } from './util.js';

const COOKIE = 'sw_session';
const SESSION_DAYS = 90;
const MAX_ATTEMPTS = 8;
const WINDOW_MS = 15 * 60 * 1000;

const sha256 = (value) => createHash('sha256').update(value).digest();

export function createAuth({ db, password, disabled }) {
  const attempts = new Map(); // ip -> { count, resetAt }

  function clientIp(req) {
    return (
      req.headers['cf-connecting-ip'] ||
      String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
      req.socket.remoteAddress ||
      'unknown'
    );
  }

  function readCookie(req) {
    const header = req.headers.cookie || '';
    for (const part of header.split(';')) {
      const [name, ...rest] = part.trim().split('=');
      if (name === COOKIE) return rest.join('=');
    }
    return null;
  }

  function cookieHeader(req, value, maxAge) {
    const secure = req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted;
    return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
  }

  function isAuthenticated(req) {
    if (disabled) return true;
    const token = readCookie(req);
    if (!token) return false;
    const row = db
      .prepare('SELECT expires_at FROM sessions WHERE token_hash = ?')
      .get(sha256(token).toString('hex'));
    return Boolean(row && row.expires_at > Date.now());
  }

  function login(req, res, candidate) {
    if (disabled) return;
    const ip = clientIp(req);
    const now = Date.now();
    if (attempts.size > 5000) {
      for (const [key, value] of attempts) if (value.resetAt < now) attempts.delete(key);
    }
    let slot = attempts.get(ip);
    if (!slot || slot.resetAt < now) {
      slot = { count: 0, resetAt: now + WINDOW_MS };
      attempts.set(ip, slot);
    }
    if (slot.count >= MAX_ATTEMPTS) {
      throw new HttpError(429, 'Zu viele Versuche. Bitte in einigen Minuten erneut probieren.');
    }
    const ok =
      typeof candidate === 'string' && timingSafeEqual(sha256(candidate), sha256(password));
    if (!ok) {
      slot.count += 1;
      throw new HttpError(401, 'Falsches Passwort');
    }
    attempts.delete(ip);
    const token = randomBytes(32).toString('base64url');
    const expires = now + SESSION_DAYS * 86400 * 1000;
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
    db.prepare('INSERT INTO sessions (token_hash, expires_at) VALUES (?, ?)').run(
      sha256(token).toString('hex'),
      expires,
    );
    res.setHeader('Set-Cookie', cookieHeader(req, token, SESSION_DAYS * 86400));
  }

  function logout(req, res) {
    const token = readCookie(req);
    if (token) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token).toString('hex'));
    }
    res.setHeader('Set-Cookie', cookieHeader(req, '', 0));
  }

  return { isAuthenticated, login, logout, disabled: Boolean(disabled) };
}
