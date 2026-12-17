import { Database } from 'bun:sqlite';
import { createECDH, randomBytes } from 'node:crypto';
import { afterEach, describe, expect, test } from 'bun:test';
import { generateVAPIDKeys } from 'web-push';
import { d1SetPush, d1Subscribers, ensureD1Ready } from './d1';
import { setPush } from './db';
import type { D1DatabaseLike, D1PreparedStatementLike } from './env';
import { resetDemo } from './logic';
import { state } from './memory';
import { notifyKelurahan } from './push';
import { IDS } from './seed';
import { TOMANG_ID } from './wilayah-data';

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

function makeClientKeys() {
	const ecdh = createECDH('prime256v1');
	ecdh.generateKeys();
	return {
		p256dh: ecdh.getPublicKey().toString('base64url'),
		auth: randomBytes(16).toString('base64url')
	};
}

const originalFetch = globalThis.fetch;
const originalPublic = process.env.PUBLIC_VAPID_KEY;
const originalPrivate = process.env.VAPID_PRIVATE_KEY;

afterEach(() => {
	globalThis.fetch = originalFetch;
	if (originalPublic === undefined) delete process.env.PUBLIC_VAPID_KEY;
	else process.env.PUBLIC_VAPID_KEY = originalPublic;
	if (originalPrivate === undefined) delete process.env.VAPID_PRIVATE_KEY;
	else process.env.VAPID_PRIVATE_KEY = originalPrivate;
	resetDemo(state());
});

describe('pengiriman web push', () => {
	test('mempertahankan langganan saat jaringan gagal sementara dan menghapusnya saat 410 Gone', async () => {
		const vapid = generateVAPIDKeys();
		process.env.PUBLIC_VAPID_KEY = vapid.publicKey;
		process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
		resetDemo(state());

		const sub = {
			endpoint: 'https://push.example.test/sub-1',
			keys: makeClientKeys()
		};
		await setPush(IDS.sari, sub);

		globalThis.fetch = (async () => {
			throw new Error('temporary network failure');
		}) as unknown as typeof fetch;

		const transient = await notifyKelurahan(TOMANG_ID, {
			title: 'Siaga',
			body: 'Uji jaringan',
			url: '/beranda'
		});
		expect(transient).toEqual({ sent: 0, mode: 'webpush' });
		expect(state().users.find((u) => u.id === IDS.sari)?.pushSubscription).toEqual(sub);

		globalThis.fetch = (async () => new Response(null, { status: 410 })) as unknown as typeof fetch;

		const gone = await notifyKelurahan(TOMANG_ID, {
			title: 'Siaga',
			body: 'Uji 410',
			url: '/beranda'
		});
		expect(gone).toEqual({ sent: 0, mode: 'webpush' });
		expect(state().users.find((u) => u.id === IDS.sari)?.pushSubscription).toBeNull();
	});

	test('menghitung kiriman berhasil saat gateway merespons 201', async () => {
		const vapid = generateVAPIDKeys();
		process.env.PUBLIC_VAPID_KEY = vapid.publicKey;
		process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
		resetDemo(state());

		const sub = {
			endpoint: 'https://push.example.test/sub-2',
			keys: makeClientKeys()
		};
		await setPush(IDS.sari, sub);

		globalThis.fetch = (async () => new Response(null, { status: 201 })) as unknown as typeof fetch;

		const ok = await notifyKelurahan(TOMANG_ID, {
			title: 'Siaga',
			body: 'Uji sukses',
			url: '/beranda'
		});
		expect(ok).toEqual({ sent: 1, mode: 'webpush' });
		expect(state().users.find((u) => u.id === IDS.sari)?.pushSubscription).toEqual(sub);
	});

	test('pengumuman audience rentan hanya mengirim push ke warga rentan (memory dan D1)', async () => {
		const vapid = generateVAPIDKeys();
		process.env.PUBLIC_VAPID_KEY = vapid.publicKey;
		process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
		resetDemo(state());

		const subSari = { endpoint: 'https://push.example.test/sari', keys: makeClientKeys() };
		const subAgus = { endpoint: 'https://push.example.test/agus', keys: makeClientKeys() };
		const subDina = { endpoint: 'https://push.example.test/dina', keys: makeClientKeys() };
		await setPush(IDS.sari, subSari); // warga rentan (bayi)
		await setPush(IDS.agus, subAgus); // warga non-rentan
		await setPush(IDS.dina, subDina); // staf RT

		const delivered: string[] = [];
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			delivered.push(String(input));
			return new Response(null, { status: 201 });
		}) as unknown as typeof fetch;

		const rentanRes = await notifyKelurahan(
			TOMANG_ID,
			{ title: 'Khusus Rentan', body: 'Bantuan diprioritaskan', url: '/beranda' },
			{ audience: 'rentan' }
		);
		expect(rentanRes).toEqual({ sent: 1, mode: 'webpush' });
		expect(delivered).toEqual(['https://push.example.test/sari']);

		delivered.length = 0;
		const semuaRes = await notifyKelurahan(
			TOMANG_ID,
			{ title: 'Semua Warga', body: 'Info umum', url: '/beranda' },
			{ audience: 'semua' }
		);
		expect(semuaRes).toEqual({ sent: 3, mode: 'webpush' });
		expect(delivered.sort()).toEqual([
			'https://push.example.test/agus',
			'https://push.example.test/dina',
			'https://push.example.test/sari'
		]);

		const d1 = createSqliteD1();
		await ensureD1Ready(d1);
		await d1SetPush(d1, IDS.sari, subSari);
		await d1SetPush(d1, IDS.agus, subAgus);
		await d1SetPush(d1, IDS.dina, subDina);

		const d1Rentan = await d1Subscribers(d1, TOMANG_ID, 'rentan');
		expect(d1Rentan.map((u) => u.id)).toEqual([IDS.sari]);
		const d1Semua = await d1Subscribers(d1, TOMANG_ID, 'semua');
		expect(d1Semua.map((u) => u.id).sort()).toEqual([IDS.sari, IDS.agus, IDS.dina].sort());
	});
});
