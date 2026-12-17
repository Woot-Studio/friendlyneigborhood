import { facilities, shelter } from '#lib/server/db';
import { requireStaffAction, requireStaffPage } from '#lib/server/guards';
import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const staff = requireStaffPage(locals);
	const all = await facilities(staff.kelurahanId);
	return {
		items: all.filter((item) => item.kind === 'calon_posko')
	};
};

export const actions: Actions = {
	default: async ({ request, locals }) => {
		const staff = requireStaffAction(locals);
		if (!staff.ok) return staff.response;
		const form = await request.formData();
		const result = await shelter(staff.user.id, String(form.get('id') ?? ''));
		if (!result.ok) return fail(400, { message: result.error });
		return { ok: true };
	}
};
