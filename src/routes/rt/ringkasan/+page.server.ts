import { summarizeKelurahan } from '#lib/server/ai';
import { requireStaffPage } from '#lib/server/guards';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const staff = requireStaffPage(locals);
	const summary = await summarizeKelurahan(staff.kelurahanId);
	return { summary, at: new Date().toISOString() };
};
