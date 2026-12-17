import { createHash } from 'node:crypto';
import { buildAggregate, llmMessages, scenarioLabel, templateSummary } from '#lib/domain';
import type { Aggregate, AlertEvent, Facility, ResidentRow } from '#lib/types';
import { d1GetAiSummary, d1SetAiSummary } from './d1';
import { currentAlert, facilities, placeLabel, residentBoard } from './db';
import { envVar, getD1, getWorkersAi } from './env';
import { bag, clearMemoryAiSummaries } from './memory';

export const AI_SUMMARY_TTL_MS = 5 * 60 * 1000;

export interface KelurahanSummaryContext {
	event: AlertEvent | null;
	rows: ResidentRow[];
	facilities: Facility[];
	place: string;
}

export function clearAiSummaryCache() {
	clearMemoryAiSummaries();
}

async function readCachedSummary(kelurahanId: string, aggregateHash: string): Promise<string | null> {
	const d1 = await getD1();
	if (d1) {
		return d1GetAiSummary(d1, kelurahanId, aggregateHash, AI_SUMMARY_TTL_MS);
	}
	const entry = bag().aiSummaries.get(kelurahanId);
	if (!entry || entry.hash !== aggregateHash) return null;
	if (Date.now() - entry.createdAtMs > AI_SUMMARY_TTL_MS) {
		bag().aiSummaries.delete(kelurahanId);
		return null;
	}
	return entry.content;
}

async function writeCachedSummary(kelurahanId: string, aggregateHash: string, content: string): Promise<void> {
	const d1 = await getD1();
	if (d1) {
		await d1SetAiSummary(d1, kelurahanId, aggregateHash, content);
		return;
	}
	bag().aiSummaries.set(kelurahanId, { hash: aggregateHash, content, createdAtMs: Date.now() });
}

export async function summarizeKelurahan(
	kelurahanId: string,
	preloaded?: KelurahanSummaryContext
): Promise<{
	text: string;
	source: 'template' | 'llm';
	aggregate: Aggregate;
}> {
	const event = preloaded ? preloaded.event : await currentAlert(kelurahanId);
	const [rows, facList, place] = preloaded
		? [preloaded.rows, preloaded.facilities, preloaded.place]
		: await Promise.all([
				residentBoard(kelurahanId, event?.id ?? null),
				facilities(kelurahanId),
				placeLabel(kelurahanId)
			]);
	const pending = facList.filter((item) => item.kind === 'calon_posko' && !item.shelterConfirmed).length;
	const aggregate = buildAggregate(rows, event, pending);
	const scenarioText = event ? scenarioLabel(event.scenario) : 'kondisi tenang';
	const local = templateSummary(aggregate, place, scenarioText);
	const intro = local.split('\n\n')[0];
	const messages = llmMessages(aggregate);
	const aggregateHash = createHash('sha256').update(JSON.stringify(aggregate)).digest('hex').slice(0, 32);

	const geminiKey = envVar('GEMINI_API_KEY');
	const key = envVar('LLM_API_KEY') || geminiKey;
	const workersAi = await getWorkersAi();

	if (key || workersAi) {
		const cached = await readCachedSummary(kelurahanId, aggregateHash).catch(() => null);
		if (cached) {
			return { text: `${intro}\n\n${cached}`, source: 'llm', aggregate };
		}
	}

	if (key) {
		try {
			const defaultBase =
				geminiKey && !envVar('LLM_API_KEY')
					? 'https://generativelanguage.googleapis.com/v1beta/openai'
					: 'https://api.openai.com/v1';
			const base = (envVar('LLM_BASE_URL') || defaultBase).replace(/\/$/, '');
			const defaultModel = geminiKey && !envVar('LLM_API_KEY') ? 'gemini-2.5-flash' : 'gpt-4o-mini';
			const response = await fetch(`${base}/chat/completions`, {
				method: 'POST',
				headers: {
					authorization: `Bearer ${key}`,
					'content-type': 'application/json'
				},
				body: JSON.stringify({
					model: envVar('LLM_MODEL') || defaultModel,
					temperature: 0.2,
					messages
				}),
				signal: AbortSignal.timeout(15_000)
			});
			if (response.ok) {
				const payload = (await response.json()) as {
					choices?: Array<{ message?: { content?: string } }>;
				};
				const content = payload.choices?.[0]?.message?.content?.trim();
				if (content) {
					await writeCachedSummary(kelurahanId, aggregateHash, content).catch(() => null);
					return { text: `${intro}\n\n${content}`, source: 'llm', aggregate };
				}
			}
		} catch {
			/* fall through to Workers AI or template */
		}
	}

	if (workersAi) {
		try {
			const model = envVar('WORKERS_AI_MODEL') || '@cf/meta/llama-3.1-8b-instruct';
			const result = await workersAi.run(model, { messages, temperature: 0.2 });
			const content = result?.response?.trim();
			if (content) {
				await writeCachedSummary(kelurahanId, aggregateHash, content).catch(() => null);
				return { text: `${intro}\n\n${content}`, source: 'llm', aggregate };
			}
		} catch {
			/* fall through to template */
		}
	}

	return { text: local, source: 'template', aggregate };
}
