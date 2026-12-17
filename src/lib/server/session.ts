import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Cookies } from '@sveltejs/kit';
import { envVar, isProduction } from './env';

export const SESSION_COOKIE = 'fn_session';
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const globalForSecret = globalThis as typeof globalThis & { __fnDevSessionSecret?: string };

interface SessionPayload {
	uid: string;
	v: number;
	exp: number;
}

function secret(): string {
	const configured = envVar('SESSION_SECRET')?.trim();
	if (configured) return configured;
	if (isProduction()) {
		throw new Error('SESSION_SECRET wajib dikonfigurasi di environment production.');
	}
	if (!globalForSecret.__fnDevSessionSecret) {
		globalForSecret.__fnDevSessionSecret = randomBytes(32).toString('hex');
	}
	return globalForSecret.__fnDevSessionSecret;
}

export function shouldUseSecureCookie(url?: URL | null): boolean {
	if (url) {
		if (url.protocol === 'https:') return true;
		if (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname)) return false;
	}
	return isProduction();
}

export function signSession(
	id: string,
	version = 1,
	options?: { nowMs?: number; ttlSeconds?: number }
): string {
	const nowMs = options?.nowMs ?? Date.now();
	const ttlSeconds = options?.ttlSeconds ?? SESSION_TTL_SECONDS;
	const payload: SessionPayload = {
		uid: id,
		v: version,
		exp: Math.floor(nowMs / 1000) + ttlSeconds
	};
	const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
	const mac = createHmac('sha256', secret()).update(encoded).digest('base64url');
	return `${encoded}.${mac}`;
}

export function parseSession(
	raw: string | undefined,
	nowMs = Date.now()
): { userId: string; version: number; exp: number } | null {
	if (!raw) return null;
	const index = raw.lastIndexOf('.');
	if (index <= 0) return null;
	const encoded = raw.slice(0, index);
	const mac = raw.slice(index + 1);
	if (!encoded || !mac) return null;
	const expected = createHmac('sha256', secret()).update(encoded).digest('base64url');
	const left = Buffer.from(mac);
	const right = Buffer.from(expected);
	if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
	try {
		const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Partial<SessionPayload>;
		if (
			typeof parsed.uid !== 'string' ||
			!parsed.uid ||
			typeof parsed.v !== 'number' ||
			!Number.isInteger(parsed.v) ||
			parsed.v < 1 ||
			typeof parsed.exp !== 'number' ||
			!Number.isFinite(parsed.exp) ||
			parsed.exp * 1000 <= nowMs
		) {
			return null;
		}
		return { userId: parsed.uid, version: parsed.v, exp: parsed.exp };
	} catch {
		return null;
	}
}

export function readSession(raw: string | undefined, nowMs = Date.now()): string | null {
	return parseSession(raw, nowMs)?.userId ?? null;
}

export function setSession(
	cookies: Cookies,
	id: string,
	options?: { version?: number; url?: URL | null }
) {
	cookies.set(SESSION_COOKIE, signSession(id, options?.version ?? 1), {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: shouldUseSecureCookie(options?.url),
		maxAge: SESSION_TTL_SECONDS
	});
}

export function clearSession(cookies: Cookies, url?: URL | null) {
	cookies.delete(SESSION_COOKIE, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: shouldUseSecureCookie(url)
	});
}

export function sessionInfo(cookies: Cookies) {
	return parseSession(cookies.get(SESSION_COOKIE));
}

export function sessionUserId(cookies: Cookies): string | null {
	return sessionInfo(cookies)?.userId ?? null;
}
