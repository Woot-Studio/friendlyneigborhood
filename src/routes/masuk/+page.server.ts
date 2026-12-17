import { normalizePhone } from '#lib/domain';
import { login } from '#lib/server/db';
import { checkRateLimit, clientKey } from '#lib/server/rate-limit';
import { sanitizeNextPath } from '#lib/server/redirect';
import { setSession } from '#lib/server/session';
import { fail, redirect } from '@sveltejs/kit';
import type { Actions } from './$types';

const WINDOW_MS = 15 * 60 * 1000;

export const actions: Actions = {
	default: async ({ request, cookies, url, getClientAddress, setHeaders }) => {
		const form = await request.formData();
		const rawPhone = String(form.get('phone') ?? '');
		const password = String(form.get('password') ?? '');
		const ip = clientKey(request, getClientAddress);
		const normalizedPhone = normalizePhone(rawPhone);

		const ipLimit = await checkRateLimit(`login:ip:${ip}`, { limit: 15, windowMs: WINDOW_MS });
		const phoneLimit = normalizedPhone
			? await checkRateLimit(`login:phone:${normalizedPhone}`, { limit: 10, windowMs: WINDOW_MS })
			: { allowed: true, remaining: 10, retryAfterSeconds: 0 };

		if (!ipLimit.allowed || !phoneLimit.allowed) {
			const retryAfter = Math.max(ipLimit.retryAfterSeconds, phoneLimit.retryAfterSeconds);
			setHeaders({ 'retry-after': String(retryAfter) });
			return fail(429, {
				message: 'Terlalu banyak percobaan masuk. Coba lagi beberapa menit lagi.',
				phone: rawPhone
			});
		}

		const result = await login(rawPhone, password);
		if (!result.ok) return fail(400, { message: result.error, phone: rawPhone });
		setSession(cookies, result.data.id, { version: result.data.sessionVersion, url });
		if (result.data.setupStep !== 'done') {
			const dest =
				result.data.setupStep === 'wilayah'
					? '/wilayah'
					: result.data.setupStep === 'kerentanan'
						? '/kerentanan'
						: '/izin';
			redirect(303, dest);
		}
		const safeNext = sanitizeNextPath(String(form.get('next') ?? ''));
		redirect(303, result.data.role === 'warga' ? '/beranda' : safeNext || '/rt');
	}
};
