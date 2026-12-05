import { isCronRequestAuthorized } from '#lib/server/cron-auth';
import { envVar } from '#lib/server/env';
import { pollWarnings } from '#lib/server/poll';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

const run: RequestHandler = async ({ request }) => {
	if (!isCronRequestAuthorized(request, envVar('CRON_SECRET'))) {
		return json({ error: 'Tidak diizinkan.' }, { status: 401 });
	}
	return json(await pollWarnings());
};

export const GET = run;
export const POST = run;
