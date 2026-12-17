export function sanitizeNextPath(raw: string | null | undefined): string {
	if (typeof raw !== 'string') return '';
	const trimmed = raw.trim();
	if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed) || trimmed.includes('\\')) return '';
	if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return '';
	try {
		const parsed = new URL(trimmed, 'https://app.local');
		if (parsed.origin !== 'https://app.local') return '';
		if (parsed.pathname === '/masuk' || parsed.pathname === '/daftar' || parsed.pathname.startsWith('/api/')) {
			return '';
		}
		return `${parsed.pathname}${parsed.search}${parsed.hash}`;
	} catch {
		return '';
	}
}
