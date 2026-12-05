import { describe, expect, test } from 'bun:test';
import { submitCheckin } from './checkin-client';

describe('pengiriman check-in dari klien', () => {
	test('menyertakan koordinat saat diizinkan dan mengembalikan ok saat sukses', async () => {
		let capturedBody: FormData | null = null;
		const result = await submitCheckin({
			eventId: 'ev-1',
			status: 'aman',
			address: 'Jl. Tomang No. 1',
			includeLocation: true,
			locate: async () => ({ lat: -6.17, lng: 106.79 }),
			fetcher: (async (_input: RequestInfo | URL, init?: RequestInit) => {
				capturedBody = init?.body as FormData;
				return new Response(JSON.stringify({ ok: true }), { status: 200 });
			}) as typeof fetch
		});

		expect(result).toEqual({ ok: true, data: true });
		expect(capturedBody?.get('lat')).toBe('-6.17');
		expect(capturedBody?.get('lng')).toBe('106.79');
		expect(capturedBody?.get('locationLabel')).toBe('Jl. Tomang No. 1');
	});

	test('tidak mengambil GPS saat pengguna menonaktifkan pengiriman lokasi', async () => {
		let located = false;
		let capturedBody: FormData | null = null;
		const result = await submitCheckin({
			eventId: 'ev-1',
			status: 'butuh',
			helpType: 'evakuasi',
			note: 'Air naik',
			includeLocation: false,
			locate: async () => {
				located = true;
				return { lat: -6.17, lng: 106.79 };
			},
			fetcher: (async (_input: RequestInfo | URL, init?: RequestInit) => {
				capturedBody = init?.body as FormData;
				return new Response(JSON.stringify({ ok: true }), { status: 200 });
			}) as typeof fetch
		});

		expect(result.ok).toBe(true);
		expect(located).toBe(false);
		expect(capturedBody?.get('lat')).toBeNull();
		expect(capturedBody?.get('locationLabel')).toBe('Lokasi belum dibagikan');
	});

	test('menangani kegagalan jaringan dan respons error non-JSON tanpa melempar pengecualian', async () => {
		const offline = await submitCheckin({
			eventId: 'ev-1',
			status: 'aman',
			locate: async () => null,
			fetcher: (async () => {
				throw new Error('offline');
			}) as unknown as typeof fetch
		});
		expect(offline.ok).toBe(false);
		if (!offline.ok) expect(offline.error).toContain('koneksi');

		const htmlError = await submitCheckin({
			eventId: 'ev-1',
			status: 'butuh',
			helpType: 'medis',
			locate: async () => null,
			fetcher: (async () => new Response('<html>502 Bad Gateway</html>', { status: 502 })) as typeof fetch
		});
		expect(htmlError).toEqual({ ok: false, error: 'Permintaan belum terkirim.' });

		const apiError = await submitCheckin({
			eventId: 'ev-1',
			status: 'aman',
			locate: async () => null,
			fetcher: (async () =>
				new Response(JSON.stringify({ error: 'Siaga ini sudah ditutup.' }), { status: 400 })) as typeof fetch
		});
		expect(apiError).toEqual({ ok: false, error: 'Siaga ini sudah ditutup.' });
	});
});
