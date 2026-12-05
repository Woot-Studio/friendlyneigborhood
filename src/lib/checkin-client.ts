import type { HelpType, Result } from './types';

export interface CheckinSubmitOptions {
	eventId: string;
	status: 'aman' | 'butuh';
	helpType?: HelpType;
	note?: string;
	address?: string;
	includeLocation?: boolean;
	locate?: () => Promise<{ lat: number; lng: number } | null>;
	fetcher?: typeof fetch;
	fallbackError?: string;
}

/** Resolve browser geolocation without failing the check-in flow if unavailable or denied. */
export function locateBrowser(): Promise<{ lat: number; lng: number } | null> {
	if (typeof navigator === 'undefined' || !navigator.geolocation) return Promise.resolve(null);
	return new Promise((resolve) => {
		navigator.geolocation.getCurrentPosition(
			(pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
			() => resolve(null),
			{ enableHighAccuracy: true, timeout: 8000 }
		);
	});
}

/** Submit a resident check-in safely, handling network failures and non-JSON error responses. */
export async function submitCheckin(options: CheckinSubmitOptions): Promise<Result<true>> {
	const fallbackError =
		options.fallbackError ?? (options.status === 'butuh' ? 'Permintaan belum terkirim.' : 'Status belum terkirim.');
	const body = new FormData();
	body.set('eventId', options.eventId);
	body.set('status', options.status);
	if (options.status === 'butuh' && options.helpType) {
		body.set('helpType', options.helpType);
		body.set('note', options.note ?? '');
	}

	const includeLocation = options.includeLocation ?? true;
	const loc = includeLocation ? await (options.locate ?? locateBrowser)() : null;
	if (loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lng)) {
		body.set('lat', String(loc.lat));
		body.set('lng', String(loc.lng));
	}
	body.set('locationLabel', options.address || (loc ? 'Lokasi GPS tercatat' : 'Lokasi belum dibagikan'));

	const fetcher = options.fetcher ?? fetch;
	let response: Response;
	try {
		response = await fetcher('/api/checkin', {
			method: 'POST',
			body,
			signal: AbortSignal.timeout(15_000)
		});
	} catch {
		return { ok: false, error: 'Gagal menghubungi server. Periksa koneksi lalu coba lagi.' };
	}

	if (!response.ok) {
		try {
			const payload = (await response.json()) as { error?: unknown };
			if (typeof payload?.error === 'string' && payload.error.trim()) {
				return { ok: false, error: payload.error };
			}
		} catch {
			/* Non-JSON error response (e.g., 502 HTML) */
		}
		return { ok: false, error: fallbackError };
	}

	return { ok: true, data: true };
}
