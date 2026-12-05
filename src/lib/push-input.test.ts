import { describe, expect, test } from 'bun:test';
import { parsePushSubscription } from './push-input';

describe('validasi langganan web push', () => {
	test('menerima langganan https yang valid dan menormalkan spasi luar', () => {
		const result = parsePushSubscription({
			endpoint: ' https://fcm.googleapis.com/fcm/send/abc123 ',
			expirationTime: null,
			keys: {
				p256dh: ' BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U ',
				auth: ' tBHItJI5svbpez7KI4CCXg '
			}
		});
		expect(result).toEqual({
			ok: true,
			data: {
				endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
				keys: {
					p256dh: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
					auth: 'tBHItJI5svbpez7KI4CCXg'
				}
			}
		});
	});

	test('menerima endpoint localhost http untuk pengujian lokal', () => {
		const result = parsePushSubscription({
			endpoint: 'http://localhost:8080/push/1',
			keys: { p256dh: 'abc', auth: 'def' }
		});
		expect(result.ok).toBe(true);
	});

	test('menolak payload non-objek atau field kunci yang hilang', () => {
		for (const invalid of [
			null,
			[],
			'https://example.com',
			{ endpoint: 'https://example.com/push' },
			{ endpoint: 'https://example.com/push', keys: { p256dh: 'abc', auth: '   ' } },
			{ endpoint: 'https://example.com/push', keys: { p256dh: 'bad key', auth: 'def' } }
		]) {
			expect(parsePushSubscription(invalid).ok).toBe(false);
		}
	});

	test('menolak endpoint non-https atau url tidak valid', () => {
		for (const endpoint of ['not-a-url', 'http://example.com/push', 'javascript:alert(1)', 'ftp://example.com']) {
			const result = parsePushSubscription({
				endpoint,
				keys: { p256dh: 'abc', auth: 'def' }
			});
			expect(result.ok).toBe(false);
		}
	});
});
