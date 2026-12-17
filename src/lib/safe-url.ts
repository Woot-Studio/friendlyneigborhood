export function safeNotificationUrl(raw: unknown, origin: string): string {
	if (typeof raw !== 'string') return '/beranda';
	const trimmed = raw.trim();
	if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed) || trimmed.includes('\\')) return '/beranda';
	try {
		const base = new URL(origin);
		const resolved = new URL(trimmed, base);
		if (resolved.origin !== base.origin) return '/beranda';
		if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return '/beranda';
		return `${resolved.pathname}${resolved.search}${resolved.hash}`;
	} catch {
		return '/beranda';
	}
}
