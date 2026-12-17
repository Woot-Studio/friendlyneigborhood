import { countRows, groupByRt, SLA_MINUTES, slaState } from '#lib/domain';
import { summarizeKelurahan } from '#lib/server/ai';
import {
	beginSimulation,
	claimResident,
	currentAlert,
	escalateSlaNow,
	facilities,
	placePath,
	residentBoard
} from '#lib/server/db';
import { requireStaffAction, requireStaffPage } from '#lib/server/guards';
import { notifyKelurahan } from '#lib/server/push';
import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const staff = requireStaffPage(locals);
	const kelId = staff.kelurahanId;

	const [event, path, facList] = await Promise.all([
		currentAlert(kelId),
		placePath(kelId),
		facilities(kelId)
	]);

	const rows = await residentBoard(kelId, event?.id ?? null);
	const kel = path.find((item) => item.level === 'kelurahan');
	const place = kel ? `Kel. ${kel.altName}` : 'kelurahan Anda';
	const summary = await summarizeKelurahan(kelId, {
		event,
		rows,
		facilities: facList,
		place
	});
	const poskoCandidates = facList.filter((item) => item.kind === 'calon_posko');

	return {
		event,
		rows,
		counts: countRows(rows),
		rtGroups: groupByRt(rows),
		sla: slaState(event, rows),
		slaMinutes: SLA_MINUTES,
		summary,
		summaryAt: new Date().toISOString(),
		peopleCount: rows.length,
		poskoReady: poskoCandidates.filter((item) => item.shelterConfirmed).length,
		poskoPending: poskoCandidates.filter((item) => !item.shelterConfirmed).length,
		center: { lat: kel?.lat ?? -6.171, lng: kel?.lng ?? 106.797 }
	};
};

export const actions: Actions = {
	simulasiSla: async ({ locals }) => {
		const staff = requireStaffAction(locals);
		if (!staff.ok) return staff.response;
		const event = await currentAlert(staff.user.kelurahanId);
		if (!event) return fail(400, { message: 'Mulai simulasi siaga terlebih dahulu.' });
		const result = await escalateSlaNow(staff.user.id, event.id);
		if (!result.ok) return fail(400, { message: result.error });
		return { ok: true };
	},
	cek: async ({ request, locals }) => {
		const staff = requireStaffAction(locals);
		if (!staff.ok) return staff.response;
		const event = await currentAlert(staff.user.kelurahanId);
		if (!event) return fail(400, { message: 'Tidak ada siaga aktif.' });
		const form = await request.formData();
		const result = await claimResident(staff.user.id, event.id, String(form.get('userId') ?? ''));
		if (!result.ok) return fail(400, { message: result.error });
		return { ok: true };
	},
	mulaiSimulasi: async ({ locals }) => {
		const staff = requireStaffAction(locals);
		if (!staff.ok) return staff.response;
		const started = await beginSimulation(staff.user.id, 'hujan_lebat');
		if (!started.ok) return fail(400, { message: started.error });
		await notifyKelurahan(started.data.kelurahanId, {
			title: `SIMULASI · ${started.data.title}`,
			body: 'Ini simulasi siaga kelurahan, bukan peringatan BMKG asli. Ketuk untuk memberi kabar.',
			url: `/siaga/${started.data.id}`,
			simulation: true
		});
		return { ok: true };
	}
};
