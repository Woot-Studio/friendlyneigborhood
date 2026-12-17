import { formatWib } from '#lib/domain';
import {
	claimResident,
	currentAlert,
	finishCheck,
	getUser,
	placePath,
	residentBoard,
	roster,
	unclaimResident
} from '#lib/server/db';
import { requireStaffAction, requireStaffPage, type StaffUser } from '#lib/server/guards';
import { error, fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, params }) => {
	const staff = requireStaffPage(locals);
	const [people, event, path] = await Promise.all([
		roster(staff.kelurahanId),
		currentAlert(staff.kelurahanId),
		placePath(staff.kelurahanId)
	]);
	const person = people.find((item) => item.id === params.id);
	if (!person) error(404, 'Warga tidak ditemukan.');
	const board = event ? await residentBoard(staff.kelurahanId, event.id) : [];
	const row = board.find((item) => item.userId === person.id) ?? null;
	const kel = path.find((item) => item.level === 'kelurahan');
	return {
		person,
		row,
		event,
		when: row?.claimedAt ? formatWib(row.claimedAt) : null,
		center: { lat: row?.lat ?? person.lat ?? kel?.lat ?? -6.171, lng: row?.lng ?? person.lng ?? kel?.lng ?? 106.797 }
	};
};

async function act(
	staff: StaffUser,
	residentId: string,
	kind: 'cek' | 'batal' | 'aman' | 'dibantu'
) {
	const [event, resident] = await Promise.all([currentAlert(staff.kelurahanId), getUser(residentId)]);
	if (!resident || resident.kelurahanId !== staff.kelurahanId) {
		return fail(404, { message: 'Warga tidak ditemukan.' });
	}
	if (!event) return fail(400, { message: 'Tidak ada siaga aktif.' });
	const result =
		kind === 'cek'
			? await claimResident(staff.id, event.id, residentId)
			: kind === 'batal'
				? await unclaimResident(staff.id, event.id, residentId)
				: await finishCheck(staff.id, event.id, residentId, kind);
	if (!result.ok) return fail(400, { message: result.error });
	return { ok: true };
}

export const actions: Actions = {
	cek: async ({ locals, params }) => {
		const staff = requireStaffAction(locals);
		if (!staff.ok) return staff.response;
		return act(staff.user, params.id, 'cek');
	},
	batal: async ({ locals, params }) => {
		const staff = requireStaffAction(locals);
		if (!staff.ok) return staff.response;
		return act(staff.user, params.id, 'batal');
	},
	aman: async ({ locals, params }) => {
		const staff = requireStaffAction(locals);
		if (!staff.ok) return staff.response;
		return act(staff.user, params.id, 'aman');
	},
	dibantu: async ({ locals, params }) => {
		const staff = requireStaffAction(locals);
		if (!staff.ok) return staff.response;
		return act(staff.user, params.id, 'dibantu');
	}
};
