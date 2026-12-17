import type { PublicUser } from '#lib/types';
import { fail, redirect } from '@sveltejs/kit';

export type StaffUser = PublicUser & { kelurahanId: string };

export function requireStaffPage(locals: App.Locals): StaffUser {
	if (!locals.user) redirect(303, '/masuk');
	if (locals.user.role === 'warga') redirect(303, '/beranda');
	if (!locals.user.kelurahanId) redirect(303, '/wilayah');
	return locals.user as StaffUser;
}

export function requireStaffAction(
	locals: App.Locals
): { ok: true; user: StaffUser } | { ok: false; response: ReturnType<typeof fail<{ message: string }>> } {
	if (!locals.user) redirect(303, '/masuk');
	if (locals.user.role === 'warga') {
		return {
			ok: false,
			response: fail(403, { message: 'Hanya ketua RT atau relawan yang dapat melakukan ini.' })
		};
	}
	if (!locals.user.kelurahanId) redirect(303, '/wilayah');
	return { ok: true, user: locals.user as StaffUser };
}
