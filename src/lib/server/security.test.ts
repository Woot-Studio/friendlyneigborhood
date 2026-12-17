import { Database } from 'bun:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'bun:test';
import type { Cookies } from '@sveltejs/kit';
import { safeNotificationUrl } from '../safe-url';
import * as aiEndpoint from '../../routes/api/ai/ringkasan/+server';
import * as healthEndpoint from '../../routes/api/health/+server';
import * as streamEndpoint from '../../routes/api/stream/+server';
import * as daftarRoute from '../../routes/daftar/+page.server';
import * as kelurahanRoute from '../../routes/kelurahan/+page.server';
import * as masukRoute from '../../routes/masuk/+page.server';
import * as rtRoute from '../../routes/rt/+page.server';
import * as pengumumanRoute from '../../routes/rt/pengumuman/+page.server';
import * as poskoRoute from '../../routes/rt/posko/+page.server';
import * as simulasiRoute from '../../routes/rt/simulasi/+page.server';
import * as wargaDetailRoute from '../../routes/rt/warga/[id]/+page.server';
import * as wilayahRoute from '../../routes/wilayah/+page.server';
import { clearAiSummaryCache, summarizeKelurahan } from './ai';
import {
	d1BumpSessionVersion,
	d1CheckRateLimit,
	d1FullUser,
	d1GetAiSummary,
	d1LatestLiveEventId,
	d1LiveEventsAfter,
	d1RecordLiveEvent,
	d1Register,
	d1SetAiSummary,
	d1SetKelurahan,
	ensureD1Ready
} from './d1';
import { emit, state, subscribe, toPublic } from './memory';
import { checkRateLimit, resetMemoryRateLimits } from './rate-limit';
import { sanitizeNextPath } from './redirect';
import { applySecurityHeaders } from './security-headers';
import { getAuthenticatedUser, register, revokeSessions, setKelurahan } from './db';
import type { D1DatabaseLike, D1PreparedStatementLike } from './env';
import { isDemoResetAllowed } from './env';
import { resetDemo } from './logic';
import { hashPassword, verifyPassword } from './passwords';
import { DEMO_HASH, DEMO_PASSWORD, IDS } from './seed';
import {
	clearSession,
	parseSession,
	readSession,
	SESSION_COOKIE,
	setSession,
	shouldUseSecureCookie,
	signSession
} from './session';
import { TOMANG_ID } from './wilayah-data';

const GROGOL_ID = '31.73.04.1002';

function createSqliteD1(): D1DatabaseLike {
	const sqlite = new Database(':memory:');
	function makeStmt(sql: string, values: unknown[] = []): D1PreparedStatementLike {
		return {
			bind(...next: unknown[]) {
				return makeStmt(sql, next);
			},
			async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
				const row = sqlite.query(sql).get(...(values as never[])) as Record<string, unknown> | null;
				if (!row) return null;
				if (colName) return (row[colName] as T) ?? null;
				return row as T;
			},
			async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
				return { results: sqlite.query(sql).all(...(values as never[])) as T[] };
			},
			async run() {
				const res = sqlite.query(sql).run(...(values as never[]));
				return { success: true, meta: { changes: res.changes, last_row_id: Number(res.lastInsertRowid) } };
			}
		};
	}
	return {
		prepare: (q) => makeStmt(q),
		async batch(stmts) {
			const out: unknown[] = [];
			sqlite.exec('BEGIN');
			try {
				for (const s of stmts) out.push(await s.run());
				sqlite.exec('COMMIT');
			} catch (err) {
				sqlite.exec('ROLLBACK');
				throw err;
			}
			return out;
		},
		async exec(q) {
			sqlite.exec(q);
			return { ok: true };
		}
	};
}

function createMockCookies() {
	const jar = new Map<string, { value: string; opts: unknown }>();
	const deleted: Array<{ name: string; opts: unknown }> = [];
	const cookies: Cookies = {
		get: (name) => jar.get(name)?.value,
		getAll: () => [...jar.entries()].map(([name, entry]) => ({ name, value: entry.value })),
		set: (name, value, opts) => {
			jar.set(name, { value, opts });
		},
		delete: (name, opts) => {
			jar.delete(name);
			deleted.push({ name, opts });
		},
		serialize: (name, value) => `${name}=${value}`
	};
	return { cookies, jar, deleted };
}

const savedEnv: Record<string, string | undefined> = {};
function setEnv(name: string, value: string | undefined) {
	if (!(name in savedEnv)) savedEnv[name] = process.env[name];
	if (value === undefined) delete process.env[name];
	else process.env[name] = value;
}

const originalFetch = globalThis.fetch;

afterEach(() => {
	for (const [key, val] of Object.entries(savedEnv)) {
		if (val === undefined) delete process.env[key];
		else process.env[key] = val;
		delete savedEnv[key];
	}
	globalThis.fetch = originalFetch;
	resetDemo(state());
	clearAiSummaryCache();
	resetMemoryRateLimits();
});

describe('session signing, expiry, secure flag, dan revokasi versi', () => {
	test('fail-closed di production tanpa SESSION_SECRET dan validasi expiry/tampering', () => {
		setEnv('NODE_ENV', 'production');
		setEnv('SESSION_SECRET', undefined);
		expect(() => signSession(IDS.sari)).toThrow('SESSION_SECRET wajib dikonfigurasi di environment production.');
		expect(() => parseSession('abc.def')).toThrow('SESSION_SECRET wajib dikonfigurasi di environment production.');

		setEnv('SESSION_SECRET', 'prod-secret-very-strong');
		const now = 1_700_000_000_000;
		const token = signSession(IDS.sari, 2, { nowMs: now, ttlSeconds: 60 });
		expect(parseSession(token, now + 1000)).toEqual({
			userId: IDS.sari,
			version: 2,
			exp: Math.floor(now / 1000) + 60
		});
		expect(readSession(token, now + 61_000)).toBeNull();
		expect(readSession(`${token}tampered`, now + 1000)).toBeNull();
	});

	test('flag cookie secure sesuai environment dan revokasi sessionVersion menolak sesi lama', async () => {
		setEnv('NODE_ENV', 'development');
		expect(shouldUseSecureCookie(new URL('http://localhost:43721/masuk'))).toBe(false);
		expect(shouldUseSecureCookie(new URL('https://warga.example.com/masuk'))).toBe(true);
		setEnv('NODE_ENV', 'production');
		expect(shouldUseSecureCookie()).toBe(true);

		setEnv('SESSION_SECRET', 'test-session-secret');
		const { cookies, jar, deleted } = createMockCookies();
		setSession(cookies, IDS.sari, { version: 1, url: new URL('https://warga.example.com') });
		const entry = jar.get(SESSION_COOKIE);
		expect(entry?.opts).toMatchObject({ httpOnly: true, sameSite: 'lax', secure: true, path: '/' });

		expect((await getAuthenticatedUser(IDS.sari, 1))?.id).toBe(IDS.sari);
		await revokeSessions(IDS.sari);
		expect(await getAuthenticatedUser(IDS.sari, 1)).toBeNull();
		expect((await getAuthenticatedUser(IDS.sari, 2))?.id).toBe(IDS.sari);

		clearSession(cookies, new URL('https://warga.example.com'));
		expect(deleted[0]).toMatchObject({ name: SESSION_COOKIE, opts: { path: '/', secure: true } });

		const d1 = createSqliteD1();
		await ensureD1Ready(d1);
		await d1BumpSessionVersion(d1, IDS.sari);
		const d1User = await d1FullUser(d1, IDS.sari);
		expect(d1User?.sessionVersion).toBe(2);
	});
});

describe('async scrypt password hashing', () => {
	test('hashPassword dan verifyPassword bersifat async dan kompatibel dengan DEMO_HASH', async () => {
		const promise = verifyPassword(DEMO_PASSWORD, DEMO_HASH);
		expect(promise).toBeInstanceOf(Promise);
		expect(await promise).toBe(true);
		expect(await verifyPassword('salah1234', DEMO_HASH)).toBe(false);
		expect(await verifyPassword(DEMO_PASSWORD, 'malformed')).toBe(false);
		expect(await verifyPassword(DEMO_PASSWORD, 'salt:nothex')).toBe(false);

		const hashed = await hashPassword('sandi-baru-99');
		expect(await verifyPassword('sandi-baru-99', hashed)).toBe(true);
		expect(await verifyPassword('lain', hashed)).toBe(false);
	});
});

describe('gate registrasi staf dan penguncian kelurahan', () => {
	test('menolak registrasi rt/relawan tanpa kode undangan dan mengizinkan dengan kode yang tepat (memory & D1)', async () => {
		setEnv('STAFF_INVITE_CODE', undefined);
		const memNoEnv = await register({
			fullName: 'Petugas Baru',
			phone: '081999900001',
			password: 'password123',
			role: 'rt'
		});
		expect(memNoEnv.ok).toBe(false);

		const wargaOk = await register({
			fullName: 'Warga Baru',
			phone: '081999900002',
			password: 'password123',
			role: 'warga'
		});
		expect(wargaOk.ok).toBe(true);

		setEnv('STAFF_INVITE_CODE', 'kode-rahasia-rt');
		const wrongCode = await register({
			fullName: 'Petugas Salah',
			phone: '081999900003',
			password: 'password123',
			role: 'relawan',
			inviteCode: 'salah'
		});
		expect(wrongCode.ok).toBe(false);

		const rightCode = await register({
			fullName: 'Petugas Sah',
			phone: '081999900004',
			password: 'password123',
			role: 'rt',
			inviteCode: 'kode-rahasia-rt'
		});
		expect(rightCode.ok).toBe(true);

		const d1 = createSqliteD1();
		await ensureD1Ready(d1);
		expect(
			(
				await d1Register(d1, {
					fullName: 'D1 Salah',
					phone: '081999900005',
					password: 'password123',
					role: 'relawan',
					inviteCode: 'salah'
				})
			).ok
		).toBe(false);
		expect(
			(
				await d1Register(d1, {
					fullName: 'D1 Sah',
					phone: '081999900006',
					password: 'password123',
					role: 'relawan',
					inviteCode: 'kode-rahasia-rt'
				})
			).ok
		).toBe(true);
	});

	test('staf tidak bisa pindah kelurahan setelah terkunci sementara warga tetap bisa (memory & D1)', async () => {
		expect((await setKelurahan(IDS.dina, TOMANG_ID)).ok).toBe(true);
		const staffMove = await setKelurahan(IDS.dina, GROGOL_ID);
		expect(staffMove).toEqual({
			ok: false,
			error: 'Kelurahan petugas sudah terkunci dan tidak dapat dipindahkan.'
		});
		expect((await setKelurahan(IDS.sari, GROGOL_ID)).ok).toBe(true);

		const d1 = createSqliteD1();
		await ensureD1Ready(d1);
		expect((await d1SetKelurahan(d1, IDS.rudi, TOMANG_ID)).ok).toBe(true);
		expect(await d1SetKelurahan(d1, IDS.rudi, GROGOL_ID)).toEqual({
			ok: false,
			error: 'Kelurahan petugas sudah terkunci dan tidak dapat dipindahkan.'
		});
		expect((await d1SetKelurahan(d1, IDS.sari, GROGOL_ID)).ok).toBe(true);

		const rtUser = toPublic(state().users.find((u) => u.id === IDS.dina)!);
		await expect(
			wilayahRoute.load({ url: new URL('http://localhost/wilayah'), locals: { user: rtUser } } as Parameters<
				typeof wilayahRoute.load
			>[0])
		).rejects.toMatchObject({ status: 303, location: '/profil' });

		const form = new FormData();
		form.set('kelurahanId', GROGOL_ID);
		const actRes = await wilayahRoute.actions.default({
			request: new Request('http://localhost/wilayah', { method: 'POST', body: form }),
			locals: { user: rtUser }
		} as Parameters<typeof wilayahRoute.actions.default>[0]);
		expect(actRes).toMatchObject({ status: 403 });
	});
});

describe('demo reset gate dan RBAC rute petugas', () => {
	test('restoreDemo/reset ditolak kecuali ALLOW_DEMO_RESET=true dan aktor ber-role rt', async () => {
		setEnv('ALLOW_DEMO_RESET', undefined);
		expect(isDemoResetAllowed()).toBe(false);

		const rtUser = toPublic(state().users.find((u) => u.id === IDS.dina)!);
		const relawanUser = toPublic(state().users.find((u) => u.id === IDS.rudi)!);
		const wargaUser = toPublic(state().users.find((u) => u.id === IDS.sari)!);

		const deniedDefault = await rtRoute.actions.reset({
			locals: { user: rtUser }
		} as Parameters<typeof rtRoute.actions.reset>[0]);
		expect(deniedDefault).toMatchObject({ status: 403 });

		setEnv('ALLOW_DEMO_RESET', 'true');
		expect(isDemoResetAllowed()).toBe(true);

		expect(
			await rtRoute.actions.reset({ locals: { user: relawanUser } } as Parameters<typeof rtRoute.actions.reset>[0])
		).toMatchObject({ status: 403 });
		expect(
			await rtRoute.actions.reset({ locals: { user: wargaUser } } as Parameters<typeof rtRoute.actions.reset>[0])
		).toMatchObject({ status: 403 });
		expect(
			await rtRoute.actions.reset({ locals: { user: rtUser } } as Parameters<typeof rtRoute.actions.reset>[0])
		).toEqual({ ok: true });
	});

	test('rute dan action /rt/* serta /kelurahan menolak warga', async () => {
		const wargaUser = toPublic(state().users.find((u) => u.id === IDS.sari)!);
		await expect(
			simulasiRoute.load({ locals: { user: wargaUser } } as Parameters<typeof simulasiRoute.load>[0])
		).rejects.toMatchObject({ status: 303, location: '/beranda' });

		const simForm = new FormData();
		simForm.set('scenario', 'hujan_lebat');
		expect(
			await simulasiRoute.actions.default({
				request: new Request('http://localhost/rt/simulasi', { method: 'POST', body: simForm }),
				locals: { user: wargaUser }
			} as Parameters<typeof simulasiRoute.actions.default>[0])
		).toMatchObject({ status: 403 });

		expect(
			await pengumumanRoute.actions.default({
				request: new Request('http://localhost/rt/pengumuman', { method: 'POST', body: new FormData() }),
				locals: { user: wargaUser }
			} as Parameters<typeof pengumumanRoute.actions.default>[0])
		).toMatchObject({ status: 403 });

		expect(
			await poskoRoute.actions.default({
				request: new Request('http://localhost/rt/posko', { method: 'POST', body: new FormData() }),
				locals: { user: wargaUser }
			} as Parameters<typeof poskoRoute.actions.default>[0])
		).toMatchObject({ status: 403 });

		expect(
			await kelurahanRoute.actions.cek({
				request: new Request('http://localhost/kelurahan?/cek', { method: 'POST', body: new FormData() }),
				locals: { user: wargaUser }
			} as Parameters<typeof kelurahanRoute.actions.cek>[0])
		).toMatchObject({ status: 403 });

		const rtUser = toPublic(state().users.find((u) => u.id === IDS.dina)!);
		await setKelurahan(IDS.sari, GROGOL_ID);
		const crossKel = await wargaDetailRoute.actions.cek({
			locals: { user: rtUser },
			params: { id: IDS.sari }
		} as Parameters<typeof wargaDetailRoute.actions.cek>[0]);
		expect(crossKel).toMatchObject({ status: 404 });
	});
});

describe('migrasi backward-compatible D1 dan isolasi SSE /api/stream', () => {
	test('ensureD1Ready memutakhirkan skema 0001_init.sql secara aman', async () => {
		const d1 = createSqliteD1();
		const initSql = readFileSync(join(process.cwd(), 'migrations', '0001_init.sql'), 'utf8');
		await d1.exec(initSql);
		await ensureD1Ready(d1);

		const id = await d1RecordLiveEvent(d1, TOMANG_ID, {
			type: 'update',
			at: '2026-12-01T00:00:00.000Z'
		});
		expect(id).toBeGreaterThan(0);
		expect(await d1LatestLiveEventId(d1, TOMANG_ID)).toBe(id!);
		expect(await d1LatestLiveEventId(d1, GROGOL_ID)).toBe(0);
	});

	test('d1LiveEventsAfter, memory subscribe, dan /api/stream mengisolasi per kelurahanId dan audience', async () => {
		const d1 = createSqliteD1();
		await ensureD1Ready(d1);
		await d1RecordLiveEvent(d1, TOMANG_ID, { type: 'update', at: '2026-12-01T00:00:01.000Z', title: 'Tomang' });
		await d1RecordLiveEvent(d1, GROGOL_ID, { type: 'update', at: '2026-12-01T00:00:02.000Z', title: 'Grogol' });

		const tomangEvents = await d1LiveEventsAfter(d1, TOMANG_ID, 0);
		expect(tomangEvents.map((e) => e.message.title)).toEqual(['Tomang']);
		const grogolEvents = await d1LiveEventsAfter(d1, GROGOL_ID, 0);
		expect(grogolEvents.map((e) => e.message.title)).toEqual(['Grogol']);

		const unauth = await streamEndpoint.GET({
			locals: { user: null },
			request: new Request('http://localhost/api/stream')
		} as Parameters<typeof streamEndpoint.GET>[0]);
		expect(unauth.status).toBe(401);

		const noKel = toPublic({ ...state().users.find((u) => u.id === IDS.sari)!, kelurahanId: null });
		const forbidden = await streamEndpoint.GET({
			locals: { user: noKel },
			request: new Request('http://localhost/api/stream')
		} as Parameters<typeof streamEndpoint.GET>[0]);
		expect(forbidden.status).toBe(403);

		const agusUser = toPublic(state().users.find((u) => u.id === IDS.agus)!);
		const sariUser = toPublic(state().users.find((u) => u.id === IDS.sari)!);

		const ctrlAgus = new AbortController();
		const ctrlSari = new AbortController();
		const resAgus = await streamEndpoint.GET({
			locals: { user: agusUser },
			request: new Request('http://localhost/api/stream', { signal: ctrlAgus.signal })
		} as Parameters<typeof streamEndpoint.GET>[0]);
		const resSari = await streamEndpoint.GET({
			locals: { user: sariUser },
			request: new Request('http://localhost/api/stream', { signal: ctrlSari.signal })
		} as Parameters<typeof streamEndpoint.GET>[0]);

		const grogolSeen: string[] = [];
		const unsubGrogol = subscribe(GROGOL_ID, (msg) => grogolSeen.push(msg.title ?? 'update'));

		emit(TOMANG_ID, {
			type: 'alert',
			at: '2026-12-01T00:01:00.000Z',
			title: 'Khusus Rentan',
			body: 'Untuk kelompok rentan',
			audience: 'rentan'
		});
		emit(TOMANG_ID, {
			type: 'alert',
			at: '2026-12-01T00:02:00.000Z',
			title: 'Semua Warga',
			body: 'Untuk semua warga',
			audience: 'semua'
		});

		const readerAgus = resAgus.body!.getReader();
		const readerSari = resSari.body!.getReader();
		const decoder = new TextDecoder();

		const agusChunk = decoder.decode((await readerAgus.read()).value);
		const sariChunk1 = decoder.decode((await readerSari.read()).value);
		const sariChunk2 = decoder.decode((await readerSari.read()).value);

		expect(agusChunk).toContain('Semua Warga');
		expect(agusChunk).not.toContain('Khusus Rentan');
		expect(agusChunk).not.toContain('"audience"');
		expect(sariChunk1 + sariChunk2).toContain('Khusus Rentan');
		expect(sariChunk1 + sariChunk2).toContain('Semua Warga');
		expect(sariChunk1 + sariChunk2).not.toContain('"audience"');
		expect(grogolSeen).toEqual([]);

		unsubGrogol();
		ctrlAgus.abort();
		ctrlSari.abort();
		await readerAgus.cancel();
		await readerSari.cancel();
	});
});

describe('API hardening, redirect, rate limit, security headers, SW URL, dan AI cache', () => {
	test('/api/ai/ringkasan memakai bearer timing-safe, menolak kelurahanId staf lain, dan rate limit 429', async () => {
		setEnv('CRON_SECRET', 'cron-ai-secret');
		const wrongBearer = await aiEndpoint.POST({
			request: new Request('http://localhost/api/ai/ringkasan', {
				method: 'POST',
				headers: { authorization: 'Bearer wrong', 'content-type': 'application/json' },
				body: JSON.stringify({ kelurahanId: TOMANG_ID })
			}),
			locals: { user: null },
			getClientAddress: () => '127.0.0.1'
		} as Parameters<typeof aiEndpoint.POST>[0]);
		expect(wrongBearer.status).toBe(401);

		const staffNoKel = toPublic({ ...state().users.find((u) => u.id === IDS.dina)!, kelurahanId: null });
		const bypassAttempt = await aiEndpoint.POST({
			request: new Request('http://localhost/api/ai/ringkasan', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ kelurahanId: TOMANG_ID })
			}),
			locals: { user: staffNoKel },
			getClientAddress: () => '127.0.0.1'
		} as Parameters<typeof aiEndpoint.POST>[0]);
		expect(bypassAttempt.status).toBe(400);

		resetMemoryRateLimits();
		const rtUser = toPublic(state().users.find((u) => u.id === IDS.dina)!);
		for (let i = 0; i < 10; i += 1) {
			const ok = await aiEndpoint.POST({
				request: new Request('http://localhost/api/ai/ringkasan', { method: 'POST', body: '{}' }),
				locals: { user: rtUser },
				getClientAddress: () => '127.0.0.1'
			} as Parameters<typeof aiEndpoint.POST>[0]);
			expect(ok.status).toBe(200);
		}
		const limited = await aiEndpoint.POST({
			request: new Request('http://localhost/api/ai/ringkasan', { method: 'POST', body: '{}' }),
			locals: { user: rtUser },
			getClientAddress: () => '127.0.0.1'
		} as Parameters<typeof aiEndpoint.POST>[0]);
		expect(limited.status).toBe(429);
		expect(limited.headers.get('retry-after')).toBeTruthy();
	});

	test('/masuk dan /daftar menerapkan rate limiting dan gate kode undangan staf', async () => {
		setEnv('STAFF_INVITE_CODE', 'kode-rahasia');
		const headers: Record<string, string> = {};
		for (let i = 0; i < 10; i += 1) {
			const { cookies } = createMockCookies();
			const form = new FormData();
			form.set('phone', '081234567890');
			form.set('password', 'salah-terus');
			const res = await masukRoute.actions.default({
				request: new Request('http://localhost/masuk', { method: 'POST', body: form }),
				cookies,
				url: new URL('http://localhost/masuk'),
				getClientAddress: () => '203.0.113.10',
				setHeaders: (h) => Object.assign(headers, h)
			} as Parameters<typeof masukRoute.actions.default>[0]);
			expect(res).toMatchObject({ status: 400 });
		}
		const { cookies: blockedCookies } = createMockCookies();
		const blockedForm = new FormData();
		blockedForm.set('phone', '081234567890');
		blockedForm.set('password', DEMO_PASSWORD);
		const loginBlocked = await masukRoute.actions.default({
			request: new Request('http://localhost/masuk', { method: 'POST', body: blockedForm }),
			cookies: blockedCookies,
			url: new URL('http://localhost/masuk'),
			getClientAddress: () => '203.0.113.10',
			setHeaders: (h) => Object.assign(headers, h)
		} as Parameters<typeof masukRoute.actions.default>[0]);
		expect(loginBlocked).toMatchObject({ status: 429 });
		expect(headers['retry-after']).toBeTruthy();

		resetMemoryRateLimits();
		for (let i = 0; i < 5; i += 1) {
			const { cookies } = createMockCookies();
			const form = new FormData();
			form.set('fullName', 'Calon Staf');
			form.set('phone', `08190001000${i}`);
			form.set('password', 'password123');
			form.set('role', 'rt');
			form.set('inviteCode', 'salah');
			const res = await daftarRoute.actions.default({
				request: new Request('http://localhost/daftar', { method: 'POST', body: form }),
				cookies,
				url: new URL('http://localhost/daftar'),
				getClientAddress: () => '203.0.113.11',
				setHeaders: (h) => Object.assign(headers, h)
			} as Parameters<typeof daftarRoute.actions.default>[0]);
			expect(res).toMatchObject({ status: 400 });
		}
		const { cookies: regBlockedCookies } = createMockCookies();
		const regBlockedForm = new FormData();
		regBlockedForm.set('fullName', 'Warga Baru');
		regBlockedForm.set('phone', '081900010099');
		regBlockedForm.set('password', 'password123');
		regBlockedForm.set('role', 'warga');
		const regBlocked = await daftarRoute.actions.default({
			request: new Request('http://localhost/daftar', { method: 'POST', body: regBlockedForm }),
			cookies: regBlockedCookies,
			url: new URL('http://localhost/daftar'),
			getClientAddress: () => '203.0.113.11',
			setHeaders: (h) => Object.assign(headers, h)
		} as Parameters<typeof daftarRoute.actions.default>[0]);
		expect(regBlocked).toMatchObject({ status: 429 });
	});

	test('/api/health menyembunyikan detail internal dari caller publik', async () => {
		setEnv('CRON_SECRET', 'health-secret');
		const pubRes = await healthEndpoint.GET({
			request: new Request('http://localhost/api/health')
		} as Parameters<typeof healthEndpoint.GET>[0]);
		const pubBody = (await pubRes.json()) as Record<string, unknown>;
		expect(Object.keys(pubBody).sort()).toEqual(['ok', 'timestamp']);

		const authRes = await healthEndpoint.GET({
			request: new Request('http://localhost/api/health', {
				headers: { authorization: 'Bearer health-secret' }
			})
		} as Parameters<typeof healthEndpoint.GET>[0]);
		const authBody = (await authRes.json()) as Record<string, unknown>;
		expect(authBody.ok).toBe(true);
		expect(authBody.storage).toBe('memory');
		expect('apiIndonesiaConfigured' in authBody).toBe(true);
	});

	test('sanitizeNextPath dan safeNotificationUrl menolak open redirect', () => {
		expect(sanitizeNextPath('/kelurahan')).toBe('/kelurahan');
		expect(sanitizeNextPath('/rt?saring=belum#daftar')).toBe('/rt?saring=belum#daftar');
		for (const bad of [
			'//evil.com',
			'/\\evil.com',
			'https://evil.com',
			'javascript:alert(1)',
			'/masuk',
			'/api/health',
			'/rt\r\nSet-Cookie: a=b'
		]) {
			expect(sanitizeNextPath(bad)).toBe('');
		}

		expect(safeNotificationUrl('/siaga/123?x=1#a', 'https://app.example')).toBe('/siaga/123?x=1#a');
		expect(safeNotificationUrl('https://app.example/beranda', 'https://app.example')).toBe('/beranda');
		for (const bad of ['https://evil.com/x', '//evil.com', '/\\evil.com', 'javascript:alert(1)', '']) {
			expect(safeNotificationUrl(bad, 'https://app.example')).toBe('/beranda');
		}
	});

	test('rate limiter memory dan D1 membatasi dan reset setelah window berakhir', async () => {
		for (let i = 0; i < 3; i += 1) {
			expect((await checkRateLimit('k1', { limit: 3, windowMs: 1000, nowMs: 1000 })).allowed).toBe(true);
		}
		const blocked = await checkRateLimit('k1', { limit: 3, windowMs: 1000, nowMs: 1500 });
		expect(blocked.allowed).toBe(false);
		expect(blocked.retryAfterSeconds).toBe(1);
		expect((await checkRateLimit('k1', { limit: 3, windowMs: 1000, nowMs: 2001 })).allowed).toBe(true);

		const d1 = createSqliteD1();
		await ensureD1Ready(d1);
		for (let i = 0; i < 2; i += 1) {
			expect((await d1CheckRateLimit(d1, 'd1k', 2, 1000, 1000)).allowed).toBe(true);
		}
		expect((await d1CheckRateLimit(d1, 'd1k', 2, 1000, 1200)).allowed).toBe(false);
		expect((await d1CheckRateLimit(d1, 'd1k', 2, 1000, 2001)).allowed).toBe(true);
	});

	test('applySecurityHeaders menambahkan header keamanan termasuk CSP, HSTS, dan Cache-Control', () => {
		const res = applySecurityHeaders(new Response('ok', { headers: { vary: 'Accept-Encoding' } }), {
			url: new URL('https://app.example/rt'),
			isAuthenticated: true
		});
		expect(res.headers.get('x-content-type-options')).toBe('nosniff');
		expect(res.headers.get('x-frame-options')).toBe('DENY');
		expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
		expect(res.headers.get('permissions-policy')).toContain('geolocation=(self)');
		expect(res.headers.get('content-security-policy')).toContain('tile.openstreetmap.org');
		expect(res.headers.get('strict-transport-security')).toContain('max-age=31536000');
		expect(res.headers.get('cache-control')).toBe('no-store');
		expect(res.headers.get('vary')).toBe('Accept-Encoding, Cookie');

		const redir = applySecurityHeaders(Response.redirect('https://app.example/rt', 303), {
			url: new URL('https://app.example/api/health'),
			isAuthenticated: false
		});
		expect(redir.status).toBe(303);
		expect(redir.headers.get('cache-control')).toBe('no-store');
	});

	test('AI summary cache mencegah panggilan LLM berulang pada /kelurahan (memory & D1)', async () => {
		setEnv('LLM_API_KEY', 'test-llm-key');
		let fetchCount = 0;
		globalThis.fetch = (async () => {
			fetchCount += 1;
			return new Response(
				JSON.stringify({ choices: [{ message: { content: `Ringkasan ke-${fetchCount}.` } }] }),
				{ status: 200, headers: { 'content-type': 'application/json' } }
			);
		}) as unknown as typeof fetch;

		const rtUser = toPublic(state().users.find((u) => u.id === IDS.dina)!);
		const first = await kelurahanRoute.load({ locals: { user: rtUser } } as Parameters<
			typeof kelurahanRoute.load
		>[0]);
		const second = await kelurahanRoute.load({ locals: { user: rtUser } } as Parameters<
			typeof kelurahanRoute.load
		>[0]);
		expect(fetchCount).toBe(1);
		expect(first && 'summary' in first ? first.summary.text : '').toContain('Ringkasan ke-1.');
		expect(second && 'summary' in second ? second.summary.text : '').toContain('Ringkasan ke-1.');

		const changed = await summarizeKelurahan(TOMANG_ID, {
			event: null,
			rows: [],
			facilities: [],
			place: 'Kel. Tomang'
		});
		expect(fetchCount).toBe(2);
		expect(changed.text).toContain('Ringkasan ke-2.');

		const d1 = createSqliteD1();
		await ensureD1Ready(d1);
		await d1SetAiSummary(d1, TOMANG_ID, 'hash-1', 'Tersimpan D1', new Date(1000).toISOString());
		expect(await d1GetAiSummary(d1, TOMANG_ID, 'hash-1', 5000, 3000)).toBe('Tersimpan D1');
		expect(await d1GetAiSummary(d1, TOMANG_ID, 'hash-2', 5000, 3000)).toBeNull();
		expect(await d1GetAiSummary(d1, TOMANG_ID, 'hash-1', 5000, 7000)).toBeNull();
	});
});
