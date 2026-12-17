import { randomUUID } from 'node:crypto';
import { isVulnerable } from '#lib/domain';
import type { Announcement, Audience, Facility, ForecastDay, PublicUser, Result } from '#lib/types';
import type { D1DatabaseLike, D1PreparedStatementLike } from '../env';
import { mapAnnouncement, mapFacility, type AnnouncementRow, type FacilityRow } from './mappers';
import { ensureD1Ready, fail, runBatched } from './schema';
import { d1EnsureStaff, d1FullUser } from './users';

export async function d1Facilities(d1: D1DatabaseLike, kelurahanId: string): Promise<Facility[]> {
	await ensureD1Ready(d1);
	const rows = await d1
		.prepare('SELECT * FROM facilities WHERE kelurahan_id = ?1 ORDER BY distance_m ASC')
		.bind(kelurahanId)
		.all<FacilityRow>();
	return rows.results.map(mapFacility);
}

export async function d1SetFacilities(d1: D1DatabaseLike, kelurahanId: string, items: Facility[]) {
	await ensureD1Ready(d1);
	const statements: D1PreparedStatementLike[] = [
		d1.prepare('DELETE FROM facilities WHERE kelurahan_id = ?1').bind(kelurahanId),
		...items.map((f) =>
			d1
				.prepare(
					`INSERT OR REPLACE INTO facilities (
						id, kelurahan_id, external_id, kind, name, lat, lng,
						distance_m, shelter_confirmed, confirmed_by, confirmed_at, source
					) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`
				)
				.bind(
					f.id,
					f.kelurahanId,
					f.externalId,
					f.kind,
					f.name,
					f.lat,
					f.lng,
					f.distanceM,
					f.shelterConfirmed ? 1 : 0,
					f.confirmedBy,
					f.confirmedAt,
					f.source
				)
		)
	];
	await runBatched(d1, statements);
}

export async function d1Shelter(d1: D1DatabaseLike, actorId: string, facilityId: string): Promise<Result<Facility>> {
	await ensureD1Ready(d1);
	const row = await d1.prepare('SELECT * FROM facilities WHERE id = ?1').bind(facilityId).first<FacilityRow>();
	if (!row) return fail('Fasilitas tidak ditemukan.');
	const facility = mapFacility(row);
	const staff = await d1EnsureStaff(d1, actorId, facility.kelurahanId);
	if (!staff.ok) return staff;
	if (facility.kind !== 'calon_posko') return fail('Hanya calon posko yang dapat dikonfirmasi.');
	const confirmedAt = new Date().toISOString();
	await d1
		.prepare('UPDATE facilities SET shelter_confirmed = 1, confirmed_by = ?1, confirmed_at = ?2 WHERE id = ?3')
		.bind(actorId, confirmedAt, facilityId)
		.run();
	return { ok: true, data: { ...facility, shelterConfirmed: true, confirmedBy: actorId, confirmedAt } };
}

export async function d1AnnouncementsFor(
	d1: D1DatabaseLike,
	kelurahanId: string,
	viewer: PublicUser | null
): Promise<Announcement[]> {
	if (!viewer) return [];
	await ensureD1Ready(d1);
	const rows = await d1
		.prepare('SELECT * FROM announcements WHERE kelurahan_id = ?1 ORDER BY created_at DESC')
		.bind(kelurahanId)
		.all<AnnouncementRow>();
	return rows.results.map(mapAnnouncement).filter((item) => {
		if (viewer.role !== 'warga') return true;
		if (item.audience === 'semua') return true;
		return isVulnerable(viewer.vulnerability);
	});
}

export async function d1PublishAnnouncement(
	d1: D1DatabaseLike,
	actorId: string,
	input: { body: string; audience: Audience }
): Promise<Result<Announcement>> {
	const actor = await d1FullUser(d1, actorId);
	if (!actor?.kelurahanId) return fail('Kelurahan belum dipilih.');
	const staff = await d1EnsureStaff(d1, actorId, actor.kelurahanId);
	if (!staff.ok) return staff;
	const body = input.body.trim();
	if (body.length < 8) return fail('Isi pengumuman masih terlalu singkat.');
	if (body.length > 1000) return fail('Isi pengumuman maksimal 1000 karakter.');
	const item: Announcement = {
		id: randomUUID(),
		kelurahanId: actor.kelurahanId,
		authorId: actorId,
		body,
		audience: input.audience,
		createdAt: new Date().toISOString()
	};
	await d1
		.prepare(
			'INSERT INTO announcements (id, kelurahan_id, author_id, body, audience, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)'
		)
		.bind(item.id, item.kelurahanId, item.authorId, item.body, item.audience, item.createdAt)
		.run();
	return { ok: true, data: item };
}

export async function d1Forecast(d1: D1DatabaseLike, kelurahanId: string): Promise<ForecastDay[]> {
	await ensureD1Ready(d1);
	const row = await d1
		.prepare('SELECT days_json FROM forecasts WHERE kelurahan_id = ?1')
		.bind(kelurahanId)
		.first<{ days_json: string }>();
	if (row?.days_json) {
		try {
			return JSON.parse(row.days_json) as ForecastDay[];
		} catch {
			/* fallback */
		}
	}
	return [
		{ label: 'Hari ini', weather: 'Belum ada data', tempC: 0 },
		{ label: 'Besok', weather: 'Belum ada data', tempC: 0 },
		{ label: 'Lusa', weather: 'Belum ada data', tempC: 0 }
	];
}

export async function d1ForecastAge(d1: D1DatabaseLike, kelurahanId: string): Promise<string | null> {
	await ensureD1Ready(d1);
	const row = await d1
		.prepare('SELECT fetched_at FROM forecasts WHERE kelurahan_id = ?1')
		.bind(kelurahanId)
		.first<{ fetched_at: string }>();
	return row?.fetched_at ?? null;
}

export async function d1SetForecastDays(d1: D1DatabaseLike, kelurahanId: string, days: ForecastDay[]) {
	await ensureD1Ready(d1);
	await d1
		.prepare('INSERT OR REPLACE INTO forecasts (kelurahan_id, fetched_at, days_json) VALUES (?1, ?2, ?3)')
		.bind(kelurahanId, new Date().toISOString(), JSON.stringify(days))
		.run();
}
