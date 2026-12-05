import type { PushSub, Result } from './types';

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAllowedEndpoint(raw: string): boolean {
	try {
		const url = new URL(raw);
		if (url.protocol === 'https:') return true;
		return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
	} catch {
		return false;
	}
}

function cleanKey(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const trimmed = value.trim();
	if (!trimmed || /\s/.test(trimmed)) return null;
	return trimmed;
}

/** Validate and normalize a browser Web Push subscription payload. */
export function parsePushSubscription(raw: unknown): Result<PushSub> {
	if (!isPlainObject(raw)) {
		return { ok: false, error: 'Langganan push tidak lengkap.' };
	}
	const endpoint = typeof raw.endpoint === 'string' ? raw.endpoint.trim() : '';
	const keys = isPlainObject(raw.keys) ? raw.keys : null;
	const p256dh = keys ? cleanKey(keys.p256dh) : null;
	const auth = keys ? cleanKey(keys.auth) : null;

	if (!endpoint || !p256dh || !auth) {
		return { ok: false, error: 'Langganan push tidak lengkap.' };
	}
	if (!isAllowedEndpoint(endpoint)) {
		return { ok: false, error: 'Endpoint langganan push tidak valid.' };
	}

	return {
		ok: true,
		data: {
			endpoint,
			keys: { p256dh, auth }
		}
	};
}
