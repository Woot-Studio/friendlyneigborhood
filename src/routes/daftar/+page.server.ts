import { register } from '#lib/server/db';
import { checkRateLimit, clientKey } from '#lib/server/rate-limit';
import { setSession } from '#lib/server/session';
import type { Role } from '#lib/types';
import { fail, redirect } from '@sveltejs/kit';
import type { Actions } from './$types';

const WINDOW_MS = 15 * 60 * 1000;

export const actions: Actions = {
	default: async ({ request, cookies, url, getClientAddress, setHeaders }) => {
		const form = await request.formData();
		const role = String(form.get('role') ?? 'warga') as Role;
		const fullName = String(form.get('fullName') ?? '');
		const phone = String(form.get('phone') ?? '');
		const ip = clientKey(request, getClientAddress);

		const limit = await checkRateLimit(`register:ip:${ip}`, { limit: 5, windowMs: WINDOW_MS });
		if (!limit.allowed) {
			setHeaders({ 'retry-after': String(limit.retryAfterSeconds) });
			return fail(429, {
				message: 'Terlalu banyak percobaan pendaftaran. Coba lagi beberapa menit lagi.',
				fullName,
				phone,
				role
			});
		}

		const result = await register({
			fullName,
			phone,
			password: String(form.get('password') ?? ''),
			role,
			inviteCode: String(form.get('inviteCode') ?? '')
		});
		if (!result.ok) return fail(400, { message: result.error, fullName, phone, role });
		setSession(cookies, result.data.id, { version: result.data.sessionVersion, url });
		redirect(303, '/wilayah');
	}
};
