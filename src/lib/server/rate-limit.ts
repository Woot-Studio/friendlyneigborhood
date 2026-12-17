import { d1CheckRateLimit } from './d1';
import { getD1 } from './env';

interface Bucket {
	count: number;
	resetAt: number;
}

const memoryBuckets = new Map<string, Bucket>();

export function resetMemoryRateLimits() {
	memoryBuckets.clear();
}

export function clientKey(request: Request, getClientAddress?: () => string): string {
	const cfIp = request.headers.get('cf-connecting-ip')?.trim();
	if (cfIp) return cfIp;
	if (getClientAddress) {
		try {
			const addr = getClientAddress().trim();
			if (addr) return addr;
		} catch {
			/* adapter may throw when socket address is unavailable */
		}
	}
	return 'unknown';
}

export async function checkRateLimit(
	key: string,
	options: { limit: number; windowMs: number; nowMs?: number }
): Promise<{ allowed: boolean; remaining: number; retryAfterSeconds: number }> {
	const nowMs = options.nowMs ?? Date.now();
	const d1 = await getD1();
	if (d1) {
		return d1CheckRateLimit(d1, key, options.limit, options.windowMs, nowMs);
	}

	if (memoryBuckets.size > 500) {
		for (const [k, v] of memoryBuckets) {
			if (v.resetAt <= nowMs) memoryBuckets.delete(k);
		}
	}

	const existing = memoryBuckets.get(key);
	const current: Bucket =
		!existing || existing.resetAt <= nowMs
			? { count: 1, resetAt: nowMs + options.windowMs }
			: { count: existing.count + 1, resetAt: existing.resetAt };
	memoryBuckets.set(key, current);

	const allowed = current.count <= options.limit;
	const remaining = Math.max(0, options.limit - current.count);
	const retryAfterSeconds = allowed ? 0 : Math.max(1, Math.ceil((current.resetAt - nowMs) / 1000));
	return { allowed, remaining, retryAfterSeconds };
}
