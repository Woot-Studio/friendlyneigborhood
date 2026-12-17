import { randomUUID } from 'node:crypto';
import { buildRows, SLA_MINUTES, sortRows } from '#lib/domain';
import type { AlertEvent, Checkin, HelpType, ResidentRow, Result, Scenario } from '#lib/types';
import type { D1DatabaseLike, D1PreparedStatementLike } from '../env';
import {
	mapCheckin,
	mapEvent,
	mapUser,
	toPublicUser,
	type CheckinRow,
	type EventRow,
	type UserRow
} from './mappers';
import { ensureD1Ready, fail, runBatched } from './schema';
import { d1EnsureStaff, d1FullUser } from './users';
import { d1PlacePath } from './wilayah';

export async function d1CurrentAlert(d1: D1DatabaseLike, kelurahanId: string | null): Promise<AlertEvent | null> {
	if (!kelurahanId) return null;
	await ensureD1Ready(d1);
	const row = await d1
		.prepare(
			`SELECT * FROM events
			 WHERE kelurahan_id = ?1 AND relevant = 1 AND ended_at IS NULL
			 ORDER BY started_at DESC LIMIT 1`
		)
		.bind(kelurahanId)
		.first<EventRow>();
	return row ? mapEvent(row) : null;
}

export async function d1History(d1: D1DatabaseLike, kelurahanId: string): Promise<AlertEvent[]> {
	await ensureD1Ready(d1);
	const rows = await d1
		.prepare('SELECT * FROM events WHERE kelurahan_id = ?1 ORDER BY started_at DESC')
		.bind(kelurahanId)
		.all<EventRow>();
	return rows.results.map(mapEvent);
}

export async function d1GetEvent(d1: D1DatabaseLike, id: string): Promise<AlertEvent | null> {
	await ensureD1Ready(d1);
	const row = await d1.prepare('SELECT * FROM events WHERE id = ?1').bind(id).first<EventRow>();
	return row ? mapEvent(row) : null;
}

export async function d1CheckinsFor(d1: D1DatabaseLike, eventId: string): Promise<Checkin[]> {
	await ensureD1Ready(d1);
	const rows = await d1.prepare('SELECT * FROM checkins WHERE event_id = ?1').bind(eventId).all<CheckinRow>();
	return rows.results.map(mapCheckin);
}

export async function d1MyCheckin(d1: D1DatabaseLike, eventId: string, userId: string): Promise<Checkin | null> {
	await ensureD1Ready(d1);
	const row = await d1
		.prepare('SELECT * FROM checkins WHERE event_id = ?1 AND user_id = ?2')
		.bind(eventId, userId)
		.first<CheckinRow>();
	return row ? mapCheckin(row) : null;
}

export async function d1ResidentBoard(
	d1: D1DatabaseLike,
	kelurahanId: string,
	eventId: string | null
): Promise<ResidentRow[]> {
	await ensureD1Ready(d1);
	const [allUsers, checkins] = await Promise.all([
		d1.prepare('SELECT * FROM users WHERE kelurahan_id = ?1').bind(kelurahanId).all<UserRow>(),
		eventId ? d1CheckinsFor(d1, eventId) : Promise.resolve([])
	]);
	const users = allUsers.results.map(mapUser);
	const names = new Map(users.map((u) => [u.id, u.fullName]));
	const warga = users.filter((u) => u.role === 'warga').map(toPublicUser);
	return sortRows(buildRows(warga, checkins, names));
}

export async function d1BeginSimulation(
	d1: D1DatabaseLike,
	actorId: string,
	scenario: Extract<Scenario, 'hujan_lebat' | 'gempa_dirasakan'>
): Promise<Result<AlertEvent>> {
	const actor = await d1FullUser(d1, actorId);
	if (!actor?.kelurahanId) return fail('Pilih kelurahan terlebih dahulu.');
	const staff = await d1EnsureStaff(d1, actorId, actor.kelurahanId);
	if (!staff.ok) return staff;

	const now = new Date().toISOString();
	const path = await d1PlacePath(d1, actor.kelurahanId);
	const province = path.find((item) => item.level === 'provinsi');
	const area = province?.altName || 'wilayah Anda';
	const hujan = scenario === 'hujan_lebat';

	const event: AlertEvent = {
		id: randomUUID(),
		kelurahanId: actor.kelurahanId,
		kind: 'simulasi',
		scenario,
		title: hujan ? 'Simulasi: hujan lebat tingkat provinsi' : 'Simulasi: gempa dirasakan',
		headline: hujan
			? `Simulasi: peringatan dini cuaca hujan lebat untuk ${area}.`
			: `Simulasi: gempa dirasakan untuk ${area}.`,
		areaLabel: area,
		coverageNote: hujan ? 'Tingkat provinsi, bukan kelurahan' : 'Bukan peringatan instan',
		sourceLabel: 'Simulasi oleh Ketua RT, bukan BMKG',
		isSimulation: true,
		relevant: true,
		startedAt: now,
		endedAt: null,
		externalId: null
	};

	const wargaRows = await d1
		.prepare("SELECT id FROM users WHERE role = 'warga' AND kelurahan_id = ?1")
		.bind(actor.kelurahanId)
		.all<{ id: string }>();

	const statements: D1PreparedStatementLike[] = [
		d1
			.prepare('UPDATE events SET ended_at = ?1 WHERE kelurahan_id = ?2 AND relevant = 1 AND ended_at IS NULL')
			.bind(now, actor.kelurahanId),
		d1
			.prepare(
				`INSERT INTO events (
					id, kelurahan_id, kind, scenario, title, headline, area_label,
					coverage_note, source_label, is_simulation, relevant, started_at, ended_at, external_id
				) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 1, 1, ?10, NULL, NULL)`
			)
			.bind(
				event.id,
				event.kelurahanId,
				event.kind,
				event.scenario,
				event.title,
				event.headline,
				event.areaLabel,
				event.coverageNote,
				event.sourceLabel,
				event.startedAt
			),
		...wargaRows.results.map((resident) =>
			d1
				.prepare(
					`INSERT INTO checkins (
						id, event_id, user_id, status, prior_status, help_type, note,
						lat, lng, location_label, claimed_by, claimed_at, updated_at
					) VALUES (?1, ?2, ?3, 'belum', NULL, NULL, '', NULL, NULL, '', NULL, NULL, ?4)`
				)
				.bind(randomUUID(), event.id, resident.id, now)
		)
	];

	await runBatched(d1, statements);
	return { ok: true, data: event };
}

export async function d1IgnoreEvent(d1: D1DatabaseLike, actorId: string, eventId: string): Promise<Result<AlertEvent>> {
	const event = await d1GetEvent(d1, eventId);
	if (!event) return fail('Kejadian tidak ditemukan.');
	const staff = await d1EnsureStaff(d1, actorId, event.kelurahanId);
	if (!staff.ok) return staff;
	if (!event.relevant || event.endedAt) return fail('Kejadian ini sudah ditutup.');
	const endedAt = new Date().toISOString();
	await d1.prepare('UPDATE events SET relevant = 0, ended_at = ?1 WHERE id = ?2').bind(endedAt, eventId).run();
	return { ok: true, data: { ...event, relevant: false, endedAt } };
}

export async function d1BreachSla(d1: D1DatabaseLike, actorId: string, eventId: string): Promise<Result<AlertEvent>> {
	const event = await d1GetEvent(d1, eventId);
	if (!event) return fail('Kejadian tidak ditemukan.');
	const staff = await d1EnsureStaff(d1, actorId, event.kelurahanId);
	if (!staff.ok) return staff;
	if (!event.relevant || event.endedAt) return fail('Kejadian ini sudah ditutup.');
	const targetMs = Date.now() - (SLA_MINUTES + 1) * 60000;
	const startedAt =
		new Date(event.startedAt).getTime() > targetMs ? new Date(targetMs).toISOString() : event.startedAt;
	await d1.prepare('UPDATE events SET started_at = ?1 WHERE id = ?2').bind(startedAt, eventId).run();
	return { ok: true, data: { ...event, startedAt } };
}

export async function d1SendStatus(
	d1: D1DatabaseLike,
	input: {
		userId: string;
		eventId: string;
		status: 'aman' | 'butuh';
		helpType?: HelpType | null;
		note?: string;
		lat?: number | null;
		lng?: number | null;
		locationLabel?: string;
	}
): Promise<Result<Checkin>> {
	const [user, event] = await Promise.all([d1FullUser(d1, input.userId), d1GetEvent(d1, input.eventId)]);
	if (!user || !event) return fail('Data siaga tidak ditemukan.');
	if (user.kelurahanId !== event.kelurahanId) return fail('Siaga ini bukan untuk kelurahan Anda.');
	if (!event.relevant || event.endedAt) return fail('Siaga ini sudah ditutup.');
	if (input.status === 'butuh' && !input.helpType) return fail('Pilih jenis bantuan.');

	const now = new Date().toISOString();
	const helpType = input.status === 'butuh' ? (input.helpType ?? null) : null;
	const note = input.status === 'butuh' ? (input.note ?? '').trim() : '';
	const lat = input.lat ?? null;
	const lng = input.lng ?? null;
	const locationLabel = input.locationLabel || user.address || 'Lokasi tercatat';

	await d1.batch([
		d1
			.prepare(
				`INSERT INTO checkins (
					id, event_id, user_id, status, prior_status, help_type, note,
					lat, lng, location_label, claimed_by, claimed_at, updated_at
				) VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?6, ?7, ?8, ?9, NULL, NULL, ?10)
				ON CONFLICT(event_id, user_id) DO UPDATE SET
					status = excluded.status,
					help_type = excluded.help_type,
					note = excluded.note,
					lat = excluded.lat,
					lng = excluded.lng,
					location_label = excluded.location_label,
					claimed_by = NULL,
					claimed_at = NULL,
					updated_at = excluded.updated_at`
			)
			.bind(randomUUID(), event.id, user.id, input.status, helpType, note, lat, lng, locationLabel, now),
		d1.prepare('UPDATE users SET last_status = ?1, last_status_at = ?2 WHERE id = ?3').bind(input.status, now, user.id)
	]);

	const updated = await d1MyCheckin(d1, event.id, user.id);
	if (!updated) return fail('Gagal menyimpan respons.');
	return { ok: true, data: updated };
}

export async function d1ClaimResident(
	d1: D1DatabaseLike,
	actorId: string,
	eventId: string,
	residentId: string
): Promise<Result<Checkin>> {
	const event = await d1GetEvent(d1, eventId);
	if (!event) return fail('Kejadian tidak ditemukan.');
	const staff = await d1EnsureStaff(d1, actorId, event.kelurahanId);
	if (!staff.ok) return staff;
	if (!event.relevant || event.endedAt) return fail('Siaga ini sudah ditutup.');

	const now = new Date().toISOString();
	const runResult = await d1
		.prepare(
			`UPDATE checkins
			 SET prior_status = CASE WHEN status != 'dicek' THEN status ELSE prior_status END,
			     status = 'dicek',
			     claimed_by = ?1,
			     claimed_at = ?2,
			     updated_at = ?2
			 WHERE event_id = ?3
			   AND user_id = ?4
			   AND status NOT IN ('aman', 'dibantu')
			   AND (status != 'dicek' OR claimed_by IS NULL OR claimed_by = ?1)`
		)
		.bind(actorId, now, eventId, residentId)
		.run();

	const current = await d1MyCheckin(d1, eventId, residentId);
	if (!current) return fail('Warga ini tidak ada pada siaga ini.');
	if (!runResult.meta?.changes) {
		if (current.status === 'aman' || current.status === 'dibantu') {
			return fail('Warga ini sudah ditandai selesai.');
		}
		if (current.status === 'dicek' && current.claimedBy && current.claimedBy !== actorId) {
			return fail('Sedang dicek relawan lain.');
		}
	}
	return { ok: true, data: current };
}

export async function d1UnclaimResident(
	d1: D1DatabaseLike,
	actorId: string,
	eventId: string,
	residentId: string
): Promise<Result<Checkin>> {
	const event = await d1GetEvent(d1, eventId);
	if (!event) return fail('Kejadian tidak ditemukan.');
	const staff = await d1EnsureStaff(d1, actorId, event.kelurahanId);
	if (!staff.ok) return staff;
	if (!event.relevant || event.endedAt) return fail('Siaga ini sudah ditutup.');
	const checkin = await d1MyCheckin(d1, eventId, residentId);
	if (!checkin || checkin.status !== 'dicek') return fail('Tidak ada klaim yang bisa dibatalkan.');
	if (staff.data.role !== 'rt' && checkin.claimedBy && checkin.claimedBy !== actorId) {
		return fail('Sedang dicek relawan lain.');
	}
	const now = new Date().toISOString();
	const restored = checkin.priorStatus ?? 'belum';
	const runResult =
		staff.data.role === 'rt'
			? await d1
					.prepare(
						`UPDATE checkins
						 SET status = ?1, claimed_by = NULL, claimed_at = NULL, updated_at = ?2
						 WHERE event_id = ?3 AND user_id = ?4 AND status = 'dicek'`
					)
					.bind(restored, now, eventId, residentId)
					.run()
			: await d1
					.prepare(
						`UPDATE checkins
						 SET status = ?1, claimed_by = NULL, claimed_at = NULL, updated_at = ?2
						 WHERE event_id = ?3 AND user_id = ?4 AND status = 'dicek'
						   AND (claimed_by IS NULL OR claimed_by = ?5)`
					)
					.bind(restored, now, eventId, residentId, actorId)
					.run();
	if (!runResult.meta?.changes) {
		const latest = await d1MyCheckin(d1, eventId, residentId);
		if (!latest || latest.status !== 'dicek') return fail('Tidak ada klaim yang bisa dibatalkan.');
		return fail('Sedang dicek relawan lain.');
	}
	return { ok: true, data: { ...checkin, status: restored, claimedBy: null, claimedAt: null, updatedAt: now } };
}

export async function d1FinishCheck(
	d1: D1DatabaseLike,
	actorId: string,
	eventId: string,
	residentId: string,
	status: 'aman' | 'dibantu'
): Promise<Result<Checkin>> {
	const event = await d1GetEvent(d1, eventId);
	if (!event) return fail('Kejadian tidak ditemukan.');
	const staff = await d1EnsureStaff(d1, actorId, event.kelurahanId);
	if (!staff.ok) return staff;
	if (!event.relevant || event.endedAt) return fail('Siaga ini sudah ditutup.');
	const [checkin, resident] = await Promise.all([d1MyCheckin(d1, eventId, residentId), d1FullUser(d1, residentId)]);
	if (!checkin || !resident || resident.kelurahanId !== event.kelurahanId) {
		return fail('Data warga tidak ditemukan.');
	}
	if (checkin.status !== 'dicek') return fail('Ketuk Saya cek terlebih dahulu.');
	if (staff.data.role !== 'rt' && checkin.claimedBy && checkin.claimedBy !== actorId) {
		return fail('Sedang dicek relawan lain.');
	}
	const now = new Date().toISOString();
	const helpType = status === 'aman' ? null : checkin.helpType;
	const runResult =
		staff.data.role === 'rt'
			? await d1
					.prepare(
						`UPDATE checkins
						 SET status = ?1, help_type = ?2, updated_at = ?3
						 WHERE event_id = ?4 AND user_id = ?5 AND status = 'dicek'`
					)
					.bind(status, helpType, now, eventId, residentId)
					.run()
			: await d1
					.prepare(
						`UPDATE checkins
						 SET status = ?1, help_type = ?2, updated_at = ?3
						 WHERE event_id = ?4 AND user_id = ?5 AND status = 'dicek'
						   AND (claimed_by IS NULL OR claimed_by = ?6)`
					)
					.bind(status, helpType, now, eventId, residentId, actorId)
					.run();
	if (!runResult.meta?.changes) {
		const latest = await d1MyCheckin(d1, eventId, residentId);
		if (!latest || latest.status !== 'dicek') return fail('Ketuk Saya cek terlebih dahulu.');
		return fail('Sedang dicek relawan lain.');
	}
	await d1.prepare('UPDATE users SET last_status = ?1, last_status_at = ?2 WHERE id = ?3').bind(status, now, residentId).run();
	return { ok: true, data: { ...checkin, status, helpType, updatedAt: now } };
}

export async function d1OpenExternal(
	d1: D1DatabaseLike,
	input: {
		kelurahanId: string;
		externalId: string;
		kind: 'cuaca' | 'gempa';
		scenario: Scenario;
		title: string;
		headline: string;
		areaLabel: string;
		coverageNote: string;
		sourceLabel: string;
	}
): Promise<AlertEvent | null> {
	await ensureD1Ready(d1);
	const key = `${input.kind}:${input.externalId}:${input.kelurahanId}`;
	const now = new Date().toISOString();
	const seen = await d1
		.prepare('INSERT OR IGNORE INTO seen_keys (key, created_at) VALUES (?1, ?2)')
		.bind(key, now)
		.run();
	if (!seen.meta?.changes) return null;

	const event: AlertEvent = {
		id: randomUUID(),
		kelurahanId: input.kelurahanId,
		kind: input.kind,
		scenario: input.scenario,
		title: input.title,
		headline: input.headline,
		areaLabel: input.areaLabel,
		coverageNote: input.coverageNote,
		sourceLabel: input.sourceLabel,
		isSimulation: false,
		relevant: true,
		startedAt: now,
		endedAt: null,
		externalId: input.externalId
	};

	const wargaRows = await d1
		.prepare("SELECT id FROM users WHERE role = 'warga' AND kelurahan_id = ?1")
		.bind(input.kelurahanId)
		.all<{ id: string }>();

	const statements: D1PreparedStatementLike[] = [
		d1
			.prepare(
				`INSERT INTO events (
					id, kelurahan_id, kind, scenario, title, headline, area_label,
					coverage_note, source_label, is_simulation, relevant, started_at, ended_at, external_id
				) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0, 1, ?10, NULL, ?11)`
			)
			.bind(
				event.id,
				event.kelurahanId,
				event.kind,
				event.scenario,
				event.title,
				event.headline,
				event.areaLabel,
				event.coverageNote,
				event.sourceLabel,
				event.startedAt,
				event.externalId
			),
		...wargaRows.results.map((resident) =>
			d1
				.prepare(
					`INSERT INTO checkins (
						id, event_id, user_id, status, prior_status, help_type, note,
						lat, lng, location_label, claimed_by, claimed_at, updated_at
					) VALUES (?1, ?2, ?3, 'belum', NULL, NULL, '', NULL, NULL, '', NULL, NULL, ?4)`
				)
				.bind(randomUUID(), event.id, resident.id, now)
		)
	];
	await runBatched(d1, statements);
	return event;
}
