import type { Audience } from '#lib/types';
import { setPush, subscribers } from './db';
import { envVar } from './env';

export interface PushPayload {
	title: string;
	body: string;
	url: string;
	simulation?: boolean;
}

export async function notifyKelurahan(
	kelurahanId: string,
	payload: PushPayload,
	options?: { audience?: Audience }
) {
	const targets = await subscribers(kelurahanId, options?.audience ?? 'semua');
	const publicKey = envVar('PUBLIC_VAPID_KEY');
	const privateKey = envVar('VAPID_PRIVATE_KEY');
	const subject = envVar('VAPID_SUBJECT') || 'mailto:demo@friendly.local';
	if (!publicKey || !privateKey || targets.length === 0) {
		return { sent: 0, mode: 'local' as const };
	}

	const webpush = await import('web-push');

	let sent = 0;
	const serialized = JSON.stringify(payload);
	for (const user of targets) {
		const sub = user.pushSubscription;
		if (!sub) continue;
		let endpointUrl: URL;
		let encrypted: ReturnType<typeof webpush.encrypt>;
		let vapid: ReturnType<typeof webpush.getVapidHeaders>;
		try {
			endpointUrl = new URL(sub.endpoint);
			encrypted = webpush.encrypt(sub.keys.p256dh, sub.keys.auth, serialized, 'aes128gcm');
			vapid = webpush.getVapidHeaders(endpointUrl.origin, subject, publicKey, privateKey, 'aes128gcm');
		} catch {
			await setPush(user.id, null);
			continue;
		}
		try {
			const response = await fetch(endpointUrl.toString(), {
				method: 'POST',
				headers: {
					TTL: '86400',
					Urgency: 'high',
					'Content-Encoding': 'aes128gcm',
					'Content-Type': 'application/octet-stream',
					Authorization: vapid.Authorization
				},
				body: new Uint8Array(encrypted.cipherText),
				signal: AbortSignal.timeout(10_000)
			});
			if (response.ok) {
				sent += 1;
			} else if (response.status === 404 || response.status === 410) {
				await setPush(user.id, null);
			}
		} catch {
			/* Preserve subscription on transient network or timeout errors. */
		}
	}
	return { sent, mode: 'webpush' as const };
}
