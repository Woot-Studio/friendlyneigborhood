import { summarizeKelurahan } from '#lib/server/ai';
import { isCronRequestAuthorized } from '#lib/server/cron-auth';
import { envVar } from '#lib/server/env';
import { checkRateLimit, clientKey } from '#lib/server/rate-limit';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals, getClientAddress }) => {
	const secret = envVar('CRON_SECRET');
	const bearer = Boolean(secret && isCronRequestAuthorized(request, secret));
	const staff = locals.user && locals.user.role !== 'warga' ? locals.user : null;
	if (!staff && !bearer) return json({ error: 'Tidak diizinkan.' }, { status: 401 });

	const ip = clientKey(request, getClientAddress);
	const rateKey = bearer ? `ai:cron:${ip}` : `ai:user:${staff!.id}`;
	const rate = await checkRateLimit(rateKey, {
		limit: bearer ? 60 : 10,
		windowMs: 5 * 60 * 1000
	});
	if (!rate.allowed) {
		return json(
			{ error: 'Terlalu banyak permintaan ringkasan. Coba lagi nanti.' },
			{ status: 429, headers: { 'retry-after': String(rate.retryAfterSeconds) } }
		);
	}

	const body = (await request.json().catch(() => ({}))) as { kelurahanId?: unknown };
	const requestedKel = typeof body.kelurahanId === 'string' ? body.kelurahanId.trim() : '';
	const kelurahanId = bearer ? requestedKel || staff?.kelurahanId : staff?.kelurahanId;
	if (!kelurahanId) return json({ error: 'Kelurahan tidak ada.' }, { status: 400 });

	const summary = await summarizeKelurahan(kelurahanId);
	return json({ text: summary.text, source: summary.source, aggregate: summary.aggregate });
};
