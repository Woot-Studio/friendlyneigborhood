import { randomUUID } from 'node:crypto';
import type { Facility, FacilityKind, ForecastDay, Wilayah } from '#lib/types';
import { envVar } from './env';

const BASE = 'https://use.apiindonesia.id';

export interface NowcastWarning {
	id: string;
	headline: string;
	area: string;
	province: string;
	event: string;
	description: string;
}

export interface Autogempa {
	DateTime: string;
	Magnitude: string;
	Wilayah: string;
	Dirasakan: string;
	Potensi: string;
	Jam: string;
	Tanggal: string;
	Coordinates: string;
}

interface ApiList<T> {
	data?: T;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function safeErrorMessage(error: unknown, fallback: string): string {
	let msg = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
	msg = msg.trim();
	if (!msg) return fallback;
	for (const secretName of ['API_INDONESIA_KEY', 'LLM_API_KEY', 'GEMINI_API_KEY'] as const) {
		const secret = envVar(secretName);
		if (secret) msg = msg.replaceAll(secret, '[redacted]');
	}
	return msg.slice(0, 200);
}

export function hasApiKey() {
	return Boolean(envVar('API_INDONESIA_KEY'));
}

export async function apiGet<T>(path: string, query?: Record<string, string | number | undefined>): Promise<T> {
	const key = envVar('API_INDONESIA_KEY');
	if (!key) throw new Error('API_INDONESIA_KEY belum diisi');
	const url = new URL(path, BASE);
	for (const [name, value] of Object.entries(query ?? {})) {
		if (value != null && value !== '') url.searchParams.set(name, String(value));
	}
	let response: Response;
	try {
		response = await fetch(url, {
			headers: { 'x-api-key': key, accept: 'application/json' },
			signal: AbortSignal.timeout(10_000)
		});
	} catch (error) {
		throw new Error(safeErrorMessage(error, `Gagal menghubungi API Indonesia pada ${path}`));
	}
	if (!response.ok) {
		throw new Error(`API Indonesia ${response.status} pada ${path}`);
	}
	try {
		return (await response.json()) as T;
	} catch {
		throw new Error(`Format respons API Indonesia tidak valid pada ${path}`);
	}
}

export async function fetchWarnings(province: string): Promise<NowcastWarning[]> {
	if (!hasApiKey()) return [];
	const payload = await apiGet<ApiList<unknown>>('/api/v1/peringatan-dini', { provinsi: province });
	if (!isRecord(payload) || !Array.isArray(payload.data)) return [];
	const out: NowcastWarning[] = [];
	for (const row of payload.data) {
		if (!isRecord(row)) continue;
		const id = typeof row.id === 'string' ? row.id.trim() : '';
		const headline = typeof row.headline === 'string' ? row.headline.trim() : '';
		const event = typeof row.event === 'string' ? row.event.trim() : '';
		if (!id || (!headline && !event)) continue;
		out.push({
			id,
			headline,
			area: typeof row.area === 'string' ? row.area.trim() : '',
			province: typeof row.province === 'string' ? row.province.trim() : '',
			event,
			description: typeof row.description === 'string' ? row.description.trim() : ''
		});
	}
	return out;
}

export async function fetchAutogempa(): Promise<Autogempa | null> {
	let response: Response;
	try {
		response = await fetch('https://data.bmkg.go.id/DataMKG/TEWS/autogempa.json', {
			headers: { accept: 'application/json' },
			signal: AbortSignal.timeout(10_000)
		});
	} catch (error) {
		throw new Error(safeErrorMessage(error, 'Umpan gempa BMKG tidak terjangkau'));
	}
	if (!response.ok) throw new Error('Umpan gempa BMKG tidak terjangkau');
	let payload: unknown;
	try {
		payload = await response.json();
	} catch {
		throw new Error('Format data gempa BMKG tidak valid');
	}
	if (!isRecord(payload) || !isRecord(payload.Infogempa) || !isRecord(payload.Infogempa.gempa)) {
		return null;
	}
	const g = payload.Infogempa.gempa;
	const dateTime = typeof g.DateTime === 'string' ? g.DateTime.trim() : '';
	const magnitude = typeof g.Magnitude === 'string' ? g.Magnitude.trim() : '';
	const wilayah = typeof g.Wilayah === 'string' ? g.Wilayah.trim() : '';
	if (!dateTime || !magnitude || !wilayah) return null;
	return {
		DateTime: dateTime,
		Magnitude: magnitude,
		Wilayah: wilayah,
		Dirasakan: typeof g.Dirasakan === 'string' ? g.Dirasakan.trim() : '',
		Potensi: typeof g.Potensi === 'string' ? g.Potensi.trim() : '',
		Jam: typeof g.Jam === 'string' ? g.Jam.trim() : '',
		Tanggal: typeof g.Tanggal === 'string' ? g.Tanggal.trim() : '',
		Coordinates: typeof g.Coordinates === 'string' ? g.Coordinates.trim() : ''
	};
}

interface CuacaRow {
	local_datetime?: string;
	datetime?: string;
	weather_desc?: string;
	weather?: string;
	temperature_c?: number;
}

export async function fetchForecast(adm4: string): Promise<ForecastDay[] | null> {
	if (!hasApiKey()) return null;
	const payload = await apiGet<ApiList<unknown>>('/api/v1/cuaca', { adm4 });
	if (!isRecord(payload) || !Array.isArray(payload.data)) return null;
	const rows: CuacaRow[] = [];
	for (const row of payload.data) {
		if (!isRecord(row)) continue;
		const localDt = typeof row.local_datetime === 'string' ? row.local_datetime : undefined;
		const dt = typeof row.datetime === 'string' ? row.datetime : undefined;
		if (!localDt && !dt) continue;
		const tempRaw = typeof row.temperature_c === 'number' ? row.temperature_c : Number(row.temperature_c);
		rows.push({
			local_datetime: localDt,
			datetime: dt,
			weather_desc: typeof row.weather_desc === 'string' ? row.weather_desc : undefined,
			weather: typeof row.weather === 'string' ? row.weather : undefined,
			temperature_c: Number.isFinite(tempRaw) ? tempRaw : 0
		});
	}
	if (!rows.length) return null;
	return summarizeForecast(rows);
}

export function summarizeForecast(rows: CuacaRow[]): ForecastDay[] {
	const byDay = new Map<string, CuacaRow>();
	for (const row of rows) {
		const raw = row.local_datetime || row.datetime;
		if (!raw) continue;
		const day = raw.slice(0, 10);
		const hour = Number(raw.slice(11, 13));
		const current = byDay.get(day);
		const currentHour = current ? Number((current.local_datetime || current.datetime || '').slice(11, 13)) : 99;
		if (!current || Math.abs(hour - 12) < Math.abs(currentHour - 12)) byDay.set(day, row);
	}
	const labels = ['Hari ini', 'Besok', 'Lusa'];
	return [...byDay.values()].slice(0, 3).map((row, index) => ({
		label: labels[index] ?? `Hari ${index + 1}`,
		weather: row.weather_desc || row.weather || 'Tidak diketahui',
		tempC: Math.round(row.temperature_c ?? 0)
	}));
}

interface FacilityRow {
	id: string;
	nama: string;
	lat: number;
	lng: number;
	distance_m?: number;
}

const KINDS: FacilityKind[] = ['puskesmas', 'polisi', 'pemadam_kebakaran', 'spbu'];

function parseFacilityRows(raw: unknown): FacilityRow[] {
	if (!Array.isArray(raw)) return [];
	const out: FacilityRow[] = [];
	for (const row of raw) {
		if (!isRecord(row)) continue;
		const id = typeof row.id === 'string' ? row.id.trim() : '';
		const nama = typeof row.nama === 'string' ? row.nama.trim() : '';
		const lat = typeof row.lat === 'number' ? row.lat : Number.NaN;
		const lng = typeof row.lng === 'number' ? row.lng : Number.NaN;
		if (!id || !nama || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
		if (Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
		const dist = typeof row.distance_m === 'number' && Number.isFinite(row.distance_m) ? Math.max(0, row.distance_m) : 0;
		out.push({ id, nama, lat, lng, distance_m: dist });
	}
	return out;
}

export async function fetchFacilitiesNear(kelurahan: Wilayah): Promise<Facility[] | null> {
	if (!hasApiKey() || kelurahan.lat == null || kelurahan.lng == null) return null;
	const collected: Facility[] = [];
	let okCalls = 0;
	let lastError: unknown = null;

	for (const kind of KINDS) {
		try {
			const payload = await apiGet<ApiList<unknown>>('/api/v1/fasilitas/nearby', {
				lat: kelurahan.lat,
				lng: kelurahan.lng,
				radius: 5000,
				limit: 5,
				kategori: kind
			});
			okCalls += 1;
			for (const row of parseFacilityRows(isRecord(payload) ? payload.data : null)) {
				collected.push(toFacility(kelurahan.id, row, kind));
			}
		} catch (error) {
			lastError = error;
		}
	}
	try {
		const worship = await apiGet<ApiList<unknown>>('/api/v1/fasilitas/nearby', {
			lat: kelurahan.lat,
			lng: kelurahan.lng,
			radius: 3000,
			limit: 6,
			kategori: 'ibadah'
		});
		okCalls += 1;
		for (const row of parseFacilityRows(isRecord(worship) ? worship.data : null)) {
			collected.push(toFacility(kelurahan.id, row, 'calon_posko'));
		}
	} catch (error) {
		lastError = error;
	}
	if (okCalls === 0 && lastError) {
		throw lastError instanceof Error ? lastError : new Error(safeErrorMessage(lastError, 'Gagal memuat fasilitas'));
	}
	return collected;
}

function toFacility(kelurahanId: string, row: FacilityRow, kind: FacilityKind): Facility {
	return {
		id: randomUUID(),
		kelurahanId,
		externalId: row.id,
		kind,
		name: row.nama,
		lat: row.lat,
		lng: row.lng,
		distanceM: Math.round(row.distance_m ?? 0),
		shelterConfirmed: false,
		confirmedBy: null,
		confirmedAt: null,
		source: 'api'
	};
}

export async function fetchWilayahPage(path: string, page: number) {
	return apiGet<ApiList<Array<Record<string, unknown>>> & { meta?: { total_pages?: number } }>(path, {
		page,
		per_page: 100
	});
}
