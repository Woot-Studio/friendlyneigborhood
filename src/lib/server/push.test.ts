import { createECDH, randomBytes } from 'node:crypto';
import { afterEach, describe, expect, test } from 'bun:test';
import { generateVAPIDKeys } from 'web-push';
import { setPush } from './db';
import { resetDemo } from './logic';
import { state } from './memory';
import { notifyKelurahan } from './push';
import { IDS } from './seed';
import { TOMANG_ID } from './wilayah-data';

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
});
