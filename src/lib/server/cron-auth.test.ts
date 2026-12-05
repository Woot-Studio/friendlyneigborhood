import { afterEach, describe, expect, test } from 'bun:test';
import { summarizeKelurahan } from './ai';
import { isCronRequestAuthorized } from './cron-auth';
import { fetchAutogempa } from './providers';
import { TOMANG_ID } from './wilayah-data';

const originalFetch = globalThis.fetch;
const originalLlmKey = process.env.LLM_API_KEY;

afterEach(() => {
	globalThis.fetch = originalFetch;
	if (originalLlmKey === undefined) delete process.env.LLM_API_KEY;
	else process.env.LLM_API_KEY = originalLlmKey;
});

describe('otorisasi cron /api/cron/poll', () => {
	test('mewajibkan Bearer secret yang tepat ketika CRON_SECRET diatur', () => {
		const valid = new Request('https://example.workers.dev/api/cron/poll', {
			headers: { authorization: 'Bearer top-secret' }
		});
		const wrong = new Request('https://example.workers.dev/api/cron/poll', {
			headers: { authorization: 'Bearer wrong', 'x-internal-cron': '1' }
		});
		const spoofed = new Request('https://internal.cron/api/cron/poll', {
			headers: { 'x-internal-cron': '1' }
		});
		expect(isCronRequestAuthorized(valid, 'top-secret')).toBe(true);
		expect(isCronRequestAuthorized(wrong, 'top-secret')).toBe(false);
		expect(isCronRequestAuthorized(spoofed, 'top-secret')).toBe(false);
	});

	test('menolak permintaan publik dan header x-internal-cron palsu saat CRON_SECRET kosong', () => {
		const publicReq = new Request('https://friendly-neighborhood.workers.dev/api/cron/poll');
		const spoofedHeader = new Request('https://friendly-neighborhood.workers.dev/api/cron/poll', {
			headers: { 'x-internal-cron': '1' }
		});
		expect(isCronRequestAuthorized(publicReq, undefined)).toBe(false);
		expect(isCronRequestAuthorized(spoofedHeader, undefined)).toBe(false);
	});

	test('mengizinkan trigger internal.cron dan localhost saat CRON_SECRET kosong', () => {
		const internalReq = new Request('https://internal.cron/api/cron/poll', {
			method: 'POST',
			headers: { 'x-internal-cron': '1' }
		});
		const localReq = new Request('http://localhost:43721/api/cron/poll');
		expect(isCronRequestAuthorized(internalReq, undefined)).toBe(true);
		expect(isCronRequestAuthorized(localReq, undefined)).toBe(true);
	});
});

describe('timeout permintaan API eksternal', () => {
	test('menyertakan AbortSignal pada fetchAutogempa dan fallback AI saat LLM gagal', async () => {
		let seenSignal: AbortSignal | undefined;
		globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
			seenSignal = init?.signal ?? undefined;
			return new Response(JSON.stringify({ Infogempa: { gempa: null } }), { status: 200 });
		}) as unknown as typeof fetch;

		await fetchAutogempa();
		expect(seenSignal).toBeInstanceOf(AbortSignal);

		let aiSignal: AbortSignal | undefined;
		process.env.LLM_API_KEY = 'test-key';
		globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
			aiSignal = init?.signal ?? undefined;
			throw new DOMException('Timed out', 'TimeoutError');
		}) as unknown as typeof fetch;

		const summary = await summarizeKelurahan(TOMANG_ID);
		expect(aiSignal).toBeInstanceOf(AbortSignal);
		expect(summary.source).toBe('template');
		expect(summary.text).toContain('Kel. Tomang');
	});
});
