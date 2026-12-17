import type { Result } from '#lib/types';
import type { D1DatabaseLike, D1PreparedStatementLike } from '../env';
import { seedState } from '../seed';

const DDL_STATEMENTS = [
	`CREATE TABLE IF NOT EXISTS wilayah (
		id TEXT PRIMARY KEY,
		parent_id TEXT,
		level TEXT NOT NULL CHECK (level IN ('provinsi', 'kabupaten', 'kecamatan', 'kelurahan')),
		name TEXT NOT NULL,
		alt_name TEXT NOT NULL,
		lat REAL,
		lng REAL
	)`,
	`CREATE INDEX IF NOT EXISTS idx_wilayah_parent ON wilayah (level, parent_id)`,
	`CREATE TABLE IF NOT EXISTS users (
		id TEXT PRIMARY KEY,
		full_name TEXT NOT NULL,
		phone TEXT NOT NULL UNIQUE,
		password_hash TEXT NOT NULL,
		role TEXT NOT NULL CHECK (role IN ('warga', 'rt', 'relawan')),
		setup_step TEXT NOT NULL DEFAULT 'wilayah' CHECK (setup_step IN ('wilayah', 'kerentanan', 'izin', 'done')),
		kelurahan_id TEXT,
		rt TEXT NOT NULL DEFAULT '',
		rw TEXT NOT NULL DEFAULT '',
		address TEXT NOT NULL DEFAULT '',
		lat REAL,
		lng REAL,
		notify_enabled INTEGER NOT NULL DEFAULT 0,
		location_on_confirm INTEGER NOT NULL DEFAULT 1,
		push_subscription_json TEXT,
		vulnerability_json TEXT,
		last_status TEXT,
		last_status_at TEXT,
		session_version INTEGER NOT NULL DEFAULT 1,
		created_at TEXT NOT NULL
	)`,
	`CREATE INDEX IF NOT EXISTS idx_users_kelurahan ON users (kelurahan_id, role)`,
	`CREATE TABLE IF NOT EXISTS events (
		id TEXT PRIMARY KEY,
		kelurahan_id TEXT NOT NULL,
		kind TEXT NOT NULL CHECK (kind IN ('cuaca', 'gempa', 'simulasi')),
		scenario TEXT NOT NULL,
		title TEXT NOT NULL,
		headline TEXT NOT NULL,
		area_label TEXT NOT NULL,
		coverage_note TEXT NOT NULL,
		source_label TEXT NOT NULL,
		is_simulation INTEGER NOT NULL DEFAULT 0,
		relevant INTEGER NOT NULL DEFAULT 1,
		started_at TEXT NOT NULL,
		ended_at TEXT,
		external_id TEXT
	)`,
	`CREATE INDEX IF NOT EXISTS idx_events_kelurahan ON events (kelurahan_id, started_at DESC)`,
	`CREATE TABLE IF NOT EXISTS checkins (
		id TEXT PRIMARY KEY,
		event_id TEXT NOT NULL,
		user_id TEXT NOT NULL,
		status TEXT NOT NULL CHECK (status IN ('belum', 'aman', 'butuh', 'dicek', 'dibantu')),
		prior_status TEXT,
		help_type TEXT,
		note TEXT NOT NULL DEFAULT '',
		lat REAL,
		lng REAL,
		location_label TEXT NOT NULL DEFAULT '',
		claimed_by TEXT,
		claimed_at TEXT,
		updated_at TEXT NOT NULL,
		UNIQUE (event_id, user_id)
	)`,
	`CREATE INDEX IF NOT EXISTS idx_checkins_event ON checkins (event_id)`,
	`CREATE TABLE IF NOT EXISTS facilities (
		id TEXT PRIMARY KEY,
		kelurahan_id TEXT NOT NULL,
		external_id TEXT NOT NULL,
		kind TEXT NOT NULL,
		name TEXT NOT NULL,
		lat REAL NOT NULL,
		lng REAL NOT NULL,
		distance_m INTEGER NOT NULL,
		shelter_confirmed INTEGER NOT NULL DEFAULT 0,
		confirmed_by TEXT,
		confirmed_at TEXT,
		source TEXT NOT NULL DEFAULT 'fixture',
		UNIQUE (kelurahan_id, external_id)
	)`,
	`CREATE INDEX IF NOT EXISTS idx_facilities_kelurahan ON facilities (kelurahan_id)`,
	`CREATE TABLE IF NOT EXISTS announcements (
		id TEXT PRIMARY KEY,
		kelurahan_id TEXT NOT NULL,
		author_id TEXT NOT NULL,
		body TEXT NOT NULL,
		audience TEXT NOT NULL CHECK (audience IN ('semua', 'rentan')),
		created_at TEXT NOT NULL
	)`,
	`CREATE INDEX IF NOT EXISTS idx_announcements_kelurahan ON announcements (kelurahan_id, created_at DESC)`,
	`CREATE TABLE IF NOT EXISTS forecasts (
		kelurahan_id TEXT PRIMARY KEY,
		fetched_at TEXT NOT NULL,
		days_json TEXT NOT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS seen_keys (
		key TEXT PRIMARY KEY,
		created_at TEXT NOT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS live_events (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		kelurahan_id TEXT,
		payload_json TEXT NOT NULL,
		created_at TEXT NOT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS rate_limits (
		key TEXT PRIMARY KEY,
		count INTEGER NOT NULL,
		reset_at INTEGER NOT NULL
	)`,
	`CREATE INDEX IF NOT EXISTS idx_rate_limits_reset ON rate_limits (reset_at)`,
	`CREATE TABLE IF NOT EXISTS ai_summaries (
		kelurahan_id TEXT PRIMARY KEY,
		aggregate_hash TEXT NOT NULL,
		content TEXT NOT NULL,
		created_at TEXT NOT NULL
	)`
];

const readyMap = new WeakMap<D1DatabaseLike, Promise<void>>();

export function fail(error: string): Result<never> {
	return { ok: false, error };
}

export async function runBatched(d1: D1DatabaseLike, statements: D1PreparedStatementLike[], chunkSize = 40) {
	for (let i = 0; i < statements.length; i += chunkSize) {
		await d1.batch(statements.slice(i, i + chunkSize));
	}
}

export async function seedD1(d1: D1DatabaseLike, wipeFirst = false) {
	const initial = seedState();
	if (wipeFirst) {
		await d1.batch([
			d1.prepare('DELETE FROM checkins'),
			d1.prepare('DELETE FROM events'),
			d1.prepare('DELETE FROM announcements'),
			d1.prepare('DELETE FROM facilities'),
			d1.prepare('DELETE FROM forecasts'),
			d1.prepare('DELETE FROM seen_keys'),
			d1.prepare('DELETE FROM ai_summaries'),
			d1.prepare('DELETE FROM live_events'),
			d1.prepare('DELETE FROM users')
		]);
	}

	const wilayahStmts = initial.wilayah.map((w) =>
		d1
			.prepare(
				`INSERT OR REPLACE INTO wilayah (id, parent_id, level, name, alt_name, lat, lng)
				 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
			)
			.bind(w.id, w.parentId, w.level, w.name, w.altName, w.lat, w.lng)
	);
	await runBatched(d1, wilayahStmts);

	const userStmts = initial.users.map((u) =>
		d1
			.prepare(
				`INSERT OR REPLACE INTO users (
					id, full_name, phone, password_hash, role, setup_step, kelurahan_id,
					rt, rw, address, lat, lng, notify_enabled, location_on_confirm,
					push_subscription_json, vulnerability_json, last_status, last_status_at,
					session_version, created_at
				) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)`
			)
			.bind(
				u.id,
				u.fullName,
				u.phone,
				u.passwordHash,
				u.role,
				u.setupStep,
				u.kelurahanId,
				u.rt,
				u.rw,
				u.address,
				u.lat,
				u.lng,
				u.notifyEnabled ? 1 : 0,
				u.locationOnConfirm ? 1 : 0,
				u.pushSubscription ? JSON.stringify(u.pushSubscription) : null,
				u.vulnerability ? JSON.stringify(u.vulnerability) : null,
				u.lastStatus,
				u.lastStatusAt,
				u.sessionVersion ?? 1,
				u.createdAt
			)
	);
	await runBatched(d1, userStmts);

	const facilityStmts = initial.facilities.map((f) =>
		d1
			.prepare(
				`INSERT OR REPLACE INTO facilities (
					id, kelurahan_id, external_id, kind, name, lat, lng,
					distance_m, shelter_confirmed, confirmed_by, confirmed_at, source
				) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`
			)
			.bind(
				f.id,
				f.kelurahanId,
				f.externalId,
				f.kind,
				f.name,
				f.lat,
				f.lng,
				f.distanceM,
				f.shelterConfirmed ? 1 : 0,
				f.confirmedBy,
				f.confirmedAt,
				f.source
			)
	);
	await runBatched(d1, facilityStmts);

	const eventStmts = initial.events.map((e) =>
		d1
			.prepare(
				`INSERT OR REPLACE INTO events (
					id, kelurahan_id, kind, scenario, title, headline, area_label,
					coverage_note, source_label, is_simulation, relevant, started_at, ended_at, external_id
				) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)`
			)
			.bind(
				e.id,
				e.kelurahanId,
				e.kind,
				e.scenario,
				e.title,
				e.headline,
				e.areaLabel,
				e.coverageNote,
				e.sourceLabel,
				e.isSimulation ? 1 : 0,
				e.relevant ? 1 : 0,
				e.startedAt,
				e.endedAt,
				e.externalId
			)
	);
	await runBatched(d1, eventStmts);

	const checkinStmts = initial.checkins.map((c) =>
		d1
			.prepare(
				`INSERT OR REPLACE INTO checkins (
					id, event_id, user_id, status, prior_status, help_type, note,
					lat, lng, location_label, claimed_by, claimed_at, updated_at
				) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`
			)
			.bind(
				c.id,
				c.eventId,
				c.userId,
				c.status,
				c.priorStatus,
				c.helpType,
				c.note,
				c.lat,
				c.lng,
				c.locationLabel,
				c.claimedBy,
				c.claimedAt,
				c.updatedAt
			)
	);
	await runBatched(d1, checkinStmts);

	const forecastStmts = Object.entries(initial.forecasts).map(([kelId, entry]) =>
		d1
			.prepare(
				`INSERT OR REPLACE INTO forecasts (kelurahan_id, fetched_at, days_json)
				 VALUES (?1, ?2, ?3)`
			)
			.bind(kelId, entry.at, JSON.stringify(entry.days))
	);
	if (forecastStmts.length) await runBatched(d1, forecastStmts);
}

export async function ensureD1Ready(d1: D1DatabaseLike): Promise<D1DatabaseLike> {
	let pending = readyMap.get(d1);
	if (!pending) {
		pending = (async () => {
			await d1.batch(DDL_STATEMENTS.map((sql) => d1.prepare(sql)));
			const userCols = await d1.prepare('PRAGMA table_info(users)').all<{ name: string }>();
			if (!userCols.results.some((c) => c.name === 'session_version')) {
				await d1.prepare('ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 1').run();
			}
			const liveCols = await d1.prepare('PRAGMA table_info(live_events)').all<{ name: string }>();
			if (!liveCols.results.some((c) => c.name === 'kelurahan_id')) {
				await d1.prepare('ALTER TABLE live_events ADD COLUMN kelurahan_id TEXT').run();
			}
			await d1
				.prepare('CREATE INDEX IF NOT EXISTS idx_live_events_kelurahan_id ON live_events (kelurahan_id, id)')
				.run();
			const countRow = await d1.prepare('SELECT COUNT(*) AS cnt FROM users').first<{ cnt: number }>();
			const wilayahRow = await d1.prepare('SELECT COUNT(*) AS cnt FROM wilayah').first<{ cnt: number }>();
			if (!wilayahRow?.cnt || !countRow?.cnt) {
				await seedD1(d1, false);
			}
		})().catch((err) => {
			readyMap.delete(d1);
			throw err;
		});
		readyMap.set(d1, pending);
	}
	await pending;
	return d1;
}
