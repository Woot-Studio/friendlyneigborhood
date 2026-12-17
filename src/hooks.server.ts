import { getAuthenticatedUser } from '#lib/server/db';
import { initRuntimeEnv } from '#lib/server/env';
import { applySecurityHeaders } from '#lib/server/security-headers';
import { clearSession, parseSession, SESSION_COOKIE } from '#lib/server/session';
import type { Handle } from '@sveltejs/kit/hooks';

export const handle: Handle = async ({ event, resolve }) => {
	await initRuntimeEnv();
	const raw = event.cookies.get(SESSION_COOKIE);
	const parsed = parseSession(raw);
	event.locals.user = parsed ? await getAuthenticatedUser(parsed.userId, parsed.version) : null;
	if (raw && !event.locals.user) {
		clearSession(event.cookies, event.url);
	}
	const response = await resolve(event);
	return applySecurityHeaders(response, {
		url: event.url,
		isAuthenticated: Boolean(event.locals.user)
	});
};
