import { parsePushSubscription } from '#lib/push-input';
import { setPush } from '#lib/server/db';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.user) return json({ error: 'Masuk terlebih dahulu.' }, { status: 401 });
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return json({ error: 'Format langganan push tidak valid.' }, { status: 400 });
	}
	const parsed = parsePushSubscription(body);
	if (!parsed.ok) {
		return json({ error: parsed.error }, { status: 400 });
	}
	const result = await setPush(locals.user.id, parsed.data);
	if (!result.ok) return json({ error: result.error }, { status: 400 });
	return json({ ok: true });
};
