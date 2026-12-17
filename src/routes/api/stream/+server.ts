import { isVulnerable } from '#lib/domain';
import { latestLiveEventId, liveEventsAfter, subscribe } from '#lib/server/db';
import type { LiveMessage } from '#lib/types';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, request }) => {
	const viewer = locals.user;
	if (!viewer) return new Response('Masuk terlebih dahulu.', { status: 401 });
	const kelurahanId = viewer.kelurahanId;
	if (!kelurahanId) return new Response('Kelurahan belum dipilih.', { status: 403 });

	const canReceive = (message: LiveMessage): boolean => {
		if (message.audience !== 'rentan') return true;
		return viewer.role !== 'warga' || isVulnerable(viewer.vulnerability);
	};

	const encoder = new TextEncoder();
	const lastHeader = Number(request.headers.get('last-event-id') ?? '');
	let cursor = Number.isFinite(lastHeader) && lastHeader > 0 ? lastHeader : await latestLiveEventId(kelurahanId);
	let unsubscribe = () => {};
	let ping: ReturnType<typeof setInterval> | null = null;
	let pollTimer: ReturnType<typeof setTimeout> | null = null;
	let onAbort: (() => void) | null = null;
	let closed = false;

	const cleanup = () => {
		if (closed) return;
		closed = true;
		unsubscribe();
		if (ping) {
			clearInterval(ping);
			ping = null;
		}
		if (pollTimer) {
			clearTimeout(pollTimer);
			pollTimer = null;
		}
		if (onAbort) {
			request.signal.removeEventListener('abort', onAbort);
			onAbort = null;
		}
	};

	const stream = new ReadableStream({
		async start(controller) {
			const send = (message: LiveMessage, id?: number) => {
				if (closed) return;
				if (id != null) {
					if (id <= cursor) return;
					cursor = id;
				}
				if (!canReceive(message)) return;
				try {
					const { audience: _audience, ...publicMessage } = message;
					const prefix = id != null ? `id: ${id}\n` : '';
					controller.enqueue(encoder.encode(`${prefix}data: ${JSON.stringify(publicMessage)}\n\n`));
				} catch {
					cleanup();
				}
			};

			if (Number.isFinite(lastHeader) && lastHeader > 0) {
				const missed = await liveEventsAfter(kelurahanId, lastHeader).catch(() => []);
				for (const item of missed) send(item.message, item.id);
			}

			unsubscribe = subscribe(kelurahanId, (msg, id) => send(msg, id));

			// ponytail: 2.5s non-overlapping D1 cursor poll syncs tabs across Worker isolates; upgrade to Durable Objects if sub-100ms cross-region fanout is needed
			const schedulePoll = () => {
				if (closed) return;
				pollTimer = setTimeout(async () => {
					try {
						if (closed) return;
						const rows = await liveEventsAfter(kelurahanId, cursor);
						for (const item of rows) send(item.message, item.id);
					} catch {
						/* abaikan */
					} finally {
						if (!closed) schedulePoll();
					}
				}, 2500);
			};
			schedulePoll();

			ping = setInterval(() => {
				if (closed) return;
				try {
					controller.enqueue(encoder.encode(': ping\n\n'));
				} catch {
					cleanup();
				}
			}, 15000);

			onAbort = () => {
				cleanup();
				try {
					controller.close();
				} catch {
					/* sudah ditutup */
				}
			};
			request.signal.addEventListener('abort', onAbort);
		},
		cancel() {
			cleanup();
		}
	});

	return new Response(stream, {
		headers: {
			'content-type': 'text/event-stream',
			'cache-control': 'no-store, no-cache, no-transform',
			connection: 'keep-alive'
		}
	});
};
