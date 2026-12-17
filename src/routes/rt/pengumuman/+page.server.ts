import { announcementsFor, publishAnnouncement } from '#lib/server/db';
import { requireStaffAction, requireStaffPage } from '#lib/server/guards';
import { notifyKelurahan } from '#lib/server/push';
import type { Audience } from '#lib/types';
import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	const staff = requireStaffPage(locals);
	const draf = url.searchParams.get('draf');
	return {
		items: await announcementsFor(staff.kelurahanId, staff),
		draft:
			draf === 'posko'
				? 'Posko sementara sudah dibuka di Masjid Contoh Al-Hidayah. Bawa obat pribadi dan dokumen penting.'
				: ''
	};
};

export const actions: Actions = {
	default: async ({ request, locals }) => {
		const staff = requireStaffAction(locals);
		if (!staff.ok) {
			return fail(403, {
				message: staff.response.data.message,
				body: '',
				audience: 'semua' as Audience
			});
		}
		const form = await request.formData();
		const audience: Audience = String(form.get('audience') ?? 'semua') === 'rentan' ? 'rentan' : 'semua';
		const rawBody = String(form.get('body') ?? '');
		const result = await publishAnnouncement(staff.user.id, {
			body: rawBody,
			audience
		});
		if (!result.ok) return fail(400, { message: result.error, body: rawBody, audience });
		await notifyKelurahan(
			result.data.kelurahanId,
			{
				title: 'Pengumuman ketua RT',
				body: result.data.body,
				url: '/beranda'
			},
			{ audience: result.data.audience }
		);
		return { sent: true };
	}
};
