import { timingSafeEqual } from 'node:crypto';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function safeEquals(left: string, right: string): boolean {
	const a = Buffer.from(left);
	const b = Buffer.from(right);
	if (a.length !== b.length) return false;
	return timingSafeEqual(a, b);
}

/** Verify whether a /api/cron/poll request is authorized via bearer secret, internal cron dispatch, or localhost dev. */
export function isCronRequestAuthorized(request: Request, secret: string | undefined): boolean {
	if (secret) {
		const auth = request.headers.get('authorization') ?? '';
		return safeEquals(auth, `Bearer ${secret}`);
	}
	try {
		const { hostname } = new URL(request.url);
		if (hostname === 'internal.cron' && request.headers.get('x-internal-cron') === '1') {
			return true;
		}
		return LOCAL_HOSTS.has(hostname);
	} catch {
		return false;
	}
}
