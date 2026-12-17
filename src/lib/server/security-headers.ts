export const CSP_POLICY = [
	"default-src 'self'",
	"script-src 'self' 'unsafe-inline'",
	"style-src 'self' 'unsafe-inline'",
	"img-src 'self' data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org",
	"font-src 'self' data:",
	"connect-src 'self' https://tile.openstreetmap.org https://*.tile.openstreetmap.org",
	"worker-src 'self'",
	"manifest-src 'self'",
	"frame-ancestors 'none'",
	"object-src 'none'",
	"base-uri 'self'",
	"form-action 'self'"
].join('; ');

function setHeadersOn(headers: Headers, url: URL, isAuthenticated: boolean) {
	headers.set('x-content-type-options', 'nosniff');
	headers.set('x-frame-options', 'DENY');
	headers.set('referrer-policy', 'strict-origin-when-cross-origin');
	headers.set('permissions-policy', 'camera=(), microphone=(), payment=(), usb=(), geolocation=(self)');
	if (!headers.has('content-security-policy')) {
		headers.set('content-security-policy', CSP_POLICY);
	}
	if (url.protocol === 'https:') {
		headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
	}
	if (url.pathname.startsWith('/api/')) {
		const isStream = headers.get('content-type')?.includes('text/event-stream');
		headers.set('cache-control', isStream ? 'no-store, no-cache, no-transform' : 'no-store');
	} else if (isAuthenticated && !url.pathname.startsWith('/_app/immutable/')) {
		headers.set('cache-control', 'no-store');
		const existingVary = headers.get('vary');
		if (!existingVary) {
			headers.set('vary', 'Cookie');
		} else if (!existingVary.split(',').some((part) => part.trim().toLowerCase() === 'cookie')) {
			headers.set('vary', `${existingVary}, Cookie`);
		}
	}
}

export function applySecurityHeaders(
	response: Response,
	options: { url: URL; isAuthenticated: boolean }
): Response {
	try {
		setHeadersOn(response.headers, options.url, options.isAuthenticated);
		return response;
	} catch {
		const headers = new Headers(response.headers);
		setHeadersOn(headers, options.url, options.isAuthenticated);
		return new Response(response.body, {
			status: response.status,
			statusText: response.statusText,
			headers
		});
	}
}
