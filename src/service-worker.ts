/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />

import { assets, immutable, prerendered } from '$app/manifest';
import { version } from '$app/env';
import { safeNotificationUrl } from './lib/safe-url';

const worker = globalThis as unknown as ServiceWorkerGlobalScope;
const CACHE = `friendly-${version}`;
const ASSETS = [...immutable, ...assets, ...prerendered].map((item) => item.path);
const ASSET_SET = new Set(ASSETS);

worker.addEventListener('install', (event) => {
	event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)));
});

worker.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
			.then(() => worker.clients.claim())
	);
});

worker.addEventListener('fetch', (event) => {
	const url = new URL(event.request.url);
	if (event.request.method !== 'GET' || url.origin !== worker.location.origin) return;
	if (url.pathname.startsWith('/api/') || !ASSET_SET.has(url.pathname)) return;
	event.respondWith(
		(async () => {
			const cached = await caches.match(event.request);
			try {
				const fresh = await fetch(event.request);
				const cacheControl = fresh.headers.get('cache-control') ?? '';
				if (fresh.ok && fresh.type === 'basic' && !cacheControl.includes('no-store')) {
					const cache = await caches.open(CACHE);
					await cache.put(event.request, fresh.clone());
				}
				return fresh;
			} catch {
				if (cached) return cached;
				return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
			}
		})()
	);
});

worker.addEventListener('push', (event) => {
	let title = 'Friendly Neighborhood';
	let body = 'Ada kabar siaga untuk kelurahan Anda.';
	let url = '/beranda';

	if (event.data) {
		try {
			const parsed = event.data.json() as { title?: unknown; body?: unknown; url?: unknown } | null;
			if (parsed && typeof parsed === 'object') {
				if (typeof parsed.title === 'string' && parsed.title.trim()) {
					title = parsed.title.trim().slice(0, 140);
				}
				if (typeof parsed.body === 'string' && parsed.body.trim()) {
					body = parsed.body.trim().slice(0, 400);
				}
				url = safeNotificationUrl(parsed.url, worker.location.origin);
			}
		} catch {
			try {
				const text = event.data.text().trim();
				if (text) body = text.slice(0, 400);
			} catch {
				/* keep default text */
			}
		}
	}

	event.waitUntil(
		worker.registration.showNotification(title, {
			body,
			data: { url },
			lang: 'id'
		})
	);
});

worker.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const data = event.notification.data as { url?: unknown } | undefined;
	const url = safeNotificationUrl(data?.url, worker.location.origin);
	event.waitUntil(worker.clients.openWindow(url));
});
