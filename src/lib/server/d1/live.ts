import type { LiveMessage } from '#lib/types';
import type { D1DatabaseLike } from '../env';
import { ensureD1Ready } from './schema';

export async function d1RecordLiveEvent(
	d1: D1DatabaseLike,
	kelurahanId: string | null,
	message: LiveMessage
): Promise<number | null> {
	if (!kelurahanId) return null;
	try {
		await ensureD1Ready(d1);
		const inserted = await d1
			.prepare('INSERT INTO live_events (kelurahan_id, payload_json, created_at) VALUES (?1, ?2, ?3)')
			.bind(kelurahanId, JSON.stringify(message), message.at)
			.run();
		const id = inserted.meta?.last_row_id ?? null;
		if (id && id % 25 === 0) {
			await d1
				.prepare('DELETE FROM live_events WHERE id <= ?1')
				.bind(id - 500)
				.run()
				.catch(() => null);
		}
		return id;
	} catch {
		return null;
	}
}

export async function d1LatestLiveEventId(d1: D1DatabaseLike, kelurahanId: string): Promise<number> {
	await ensureD1Ready(d1);
	const row = await d1
		.prepare('SELECT COALESCE(MAX(id), 0) AS max_id FROM live_events WHERE kelurahan_id = ?1')
		.bind(kelurahanId)
		.first<{ max_id: number }>();
	return row?.max_id ?? 0;
}

export async function d1LiveEventsAfter(
	d1: D1DatabaseLike,
	kelurahanId: string,
	afterId: number
): Promise<Array<{ id: number; message: LiveMessage }>> {
	await ensureD1Ready(d1);
	const rows = await d1
		.prepare('SELECT id, payload_json FROM live_events WHERE kelurahan_id = ?1 AND id > ?2 ORDER BY id ASC LIMIT 25')
		.bind(kelurahanId, afterId)
		.all<{ id: number; payload_json: string }>();
	const out: Array<{ id: number; message: LiveMessage }> = [];
	for (const row of rows.results) {
		try {
			out.push({ id: row.id, message: JSON.parse(row.payload_json) as LiveMessage });
		} catch {
			/* skip malformed */
		}
	}
	return out;
}

export async function d1CheckRateLimit(
	d1: D1DatabaseLike,
	key: string,
	limit: number,
	windowMs: number,
	nowMs = Date.now()
): Promise<{ allowed: boolean; remaining: number; retryAfterSeconds: number }> {
	await ensureD1Ready(d1);
	const nextReset = nowMs + windowMs;
	const row = await d1
		.prepare(
			`INSERT INTO rate_limits (key, count, reset_at)
			 VALUES (?1, 1, ?2)
			 ON CONFLICT(key) DO UPDATE SET
			 	count = CASE WHEN rate_limits.reset_at <= ?3 THEN 1 ELSE rate_limits.count + 1 END,
			 	reset_at = CASE WHEN rate_limits.reset_at <= ?3 THEN ?2 ELSE rate_limits.reset_at END
			 RETURNING count, reset_at`
		)
		.bind(key, nextReset, nowMs)
		.first<{ count: number; reset_at: number }>();
	const count = row?.count ?? 1;
	const resetAt = row?.reset_at ?? nextReset;
	if (Math.random() < 0.05) {
		await d1.prepare('DELETE FROM rate_limits WHERE reset_at <= ?1').bind(nowMs).run().catch(() => null);
	}
	const allowed = count <= limit;
	const remaining = Math.max(0, limit - count);
	const retryAfterSeconds = allowed ? 0 : Math.max(1, Math.ceil((resetAt - nowMs) / 1000));
	return { allowed, remaining, retryAfterSeconds };
}

export async function d1GetAiSummary(
	d1: D1DatabaseLike,
	kelurahanId: string,
	aggregateHash: string,
	maxAgeMs: number,
	nowMs = Date.now()
): Promise<string | null> {
	await ensureD1Ready(d1);
	const row = await d1
		.prepare('SELECT aggregate_hash, content, created_at FROM ai_summaries WHERE kelurahan_id = ?1')
		.bind(kelurahanId)
		.first<{ aggregate_hash: string; content: string; created_at: string }>();
	if (!row || row.aggregate_hash !== aggregateHash) return null;
	const createdMs = Date.parse(row.created_at);
	if (!Number.isFinite(createdMs) || nowMs - createdMs > maxAgeMs) return null;
	return row.content;
}

export async function d1SetAiSummary(
	d1: D1DatabaseLike,
	kelurahanId: string,
	aggregateHash: string,
	content: string,
	nowIso = new Date().toISOString()
): Promise<void> {
	await ensureD1Ready(d1);
	await d1
		.prepare(
			`INSERT OR REPLACE INTO ai_summaries (kelurahan_id, aggregate_hash, content, created_at)
			 VALUES (?1, ?2, ?3, ?4)`
		)
		.bind(kelurahanId, aggregateHash, content, nowIso)
		.run();
}
