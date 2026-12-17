import type { Wilayah, WilayahLevel } from '#lib/types';
import type { D1DatabaseLike } from '../env';
import { mapWilayah, type WilayahRow } from './mappers';
import { ensureD1Ready } from './schema';

export async function d1GetWilayah(d1: D1DatabaseLike, id: string | null | undefined): Promise<Wilayah | null> {
	if (!id) return null;
	await ensureD1Ready(d1);
	const row = await d1.prepare('SELECT * FROM wilayah WHERE id = ?1').bind(id).first<WilayahRow>();
	return row ? mapWilayah(row) : null;
}

export async function d1PlacePath(d1: D1DatabaseLike, kelurahanId: string | null): Promise<Wilayah[]> {
	if (!kelurahanId) return [];
	await ensureD1Ready(d1);
	const path: Wilayah[] = [];
	let current = await d1GetWilayah(d1, kelurahanId);
	let guard = 0;
	while (current && guard < 6) {
		path.unshift(current);
		current = current.parentId ? await d1GetWilayah(d1, current.parentId) : null;
		guard += 1;
	}
	return path;
}

export async function d1PlaceLabel(d1: D1DatabaseLike, kelurahanId: string | null): Promise<string> {
	const kel = await d1GetWilayah(d1, kelurahanId);
	return kel ? `Kel. ${kel.altName}` : 'kelurahan Anda';
}

export async function d1ChildrenOf(
	d1: D1DatabaseLike,
	parentId: string | null,
	level: WilayahLevel,
	q = ''
): Promise<Wilayah[]> {
	await ensureD1Ready(d1);
	const trimmed = q.trim().toLowerCase();
	const rows =
		parentId === null
			? await d1.prepare('SELECT * FROM wilayah WHERE level = ?1 AND parent_id IS NULL').bind(level).all<WilayahRow>()
			: await d1
					.prepare('SELECT * FROM wilayah WHERE level = ?1 AND parent_id = ?2')
					.bind(level, parentId)
					.all<WilayahRow>();
	return rows.results
		.map(mapWilayah)
		.filter((item) => !trimmed || item.name.toLowerCase().includes(trimmed) || item.altName.toLowerCase().includes(trimmed))
		.sort((a, b) => a.name.localeCompare(b.name, 'id'));
}

export async function d1KelurahanWithResidents(d1: D1DatabaseLike) {
	await ensureD1Ready(d1);
	const rows = await d1
		.prepare("SELECT DISTINCT kelurahan_id FROM users WHERE role = 'warga' AND kelurahan_id IS NOT NULL")
		.all<{ kelurahan_id: string }>();
	return Promise.all(
		rows.results.map(async ({ kelurahan_id }) => ({
			id: kelurahan_id,
			path: await d1PlacePath(d1, kelurahan_id),
			center: await d1GetWilayah(d1, kelurahan_id)
		}))
	);
}
