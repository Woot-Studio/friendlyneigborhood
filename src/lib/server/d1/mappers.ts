import type {
	AlertEvent,
	Announcement,
	Audience,
	Checkin,
	CheckStatus,
	Facility,
	FacilityKind,
	HelpType,
	PublicUser,
	PushSub,
	Role,
	Scenario,
	SetupStep,
	User,
	Vulnerability,
	Wilayah,
	WilayahLevel
} from '#lib/types';

export interface UserRow {
	id: string;
	full_name: string;
	phone: string;
	password_hash: string;
	role: Role;
	setup_step: SetupStep;
	kelurahan_id: string | null;
	rt: string;
	rw: string;
	address: string;
	lat: number | null;
	lng: number | null;
	notify_enabled: number;
	location_on_confirm: number;
	push_subscription_json: string | null;
	vulnerability_json: string | null;
	last_status: CheckStatus | null;
	last_status_at: string | null;
	session_version?: number;
	created_at: string;
}

export interface WilayahRow {
	id: string;
	parent_id: string | null;
	level: WilayahLevel;
	name: string;
	alt_name: string;
	lat: number | null;
	lng: number | null;
}

export interface EventRow {
	id: string;
	kelurahan_id: string;
	kind: 'cuaca' | 'gempa' | 'simulasi';
	scenario: Scenario;
	title: string;
	headline: string;
	area_label: string;
	coverage_note: string;
	source_label: string;
	is_simulation: number;
	relevant: number;
	started_at: string;
	ended_at: string | null;
	external_id: string | null;
}

export interface CheckinRow {
	id: string;
	event_id: string;
	user_id: string;
	status: CheckStatus;
	prior_status: CheckStatus | null;
	help_type: HelpType | null;
	note: string;
	lat: number | null;
	lng: number | null;
	location_label: string;
	claimed_by: string | null;
	claimed_at: string | null;
	updated_at: string;
}

export interface FacilityRow {
	id: string;
	kelurahan_id: string;
	external_id: string;
	kind: FacilityKind;
	name: string;
	lat: number;
	lng: number;
	distance_m: number;
	shelter_confirmed: number;
	confirmed_by: string | null;
	confirmed_at: string | null;
	source: 'fixture' | 'api';
}

export interface AnnouncementRow {
	id: string;
	kelurahan_id: string;
	author_id: string;
	body: string;
	audience: Audience;
	created_at: string;
}

function parseJson<T>(raw: string | null): T | null {
	if (!raw) return null;
	try {
		return JSON.parse(raw) as T;
	} catch {
		return null;
	}
}

export function toPublicUser(user: User): PublicUser {
	const { passwordHash: _pw, pushSubscription: _push, sessionVersion: _sv, ...rest } = user;
	return rest;
}

export function mapUser(row: UserRow): User {
	return {
		id: row.id,
		fullName: row.full_name,
		phone: row.phone,
		passwordHash: row.password_hash,
		role: row.role,
		setupStep: row.setup_step,
		kelurahanId: row.kelurahan_id,
		rt: row.rt,
		rw: row.rw,
		address: row.address,
		lat: row.lat,
		lng: row.lng,
		notifyEnabled: Boolean(row.notify_enabled),
		locationOnConfirm: Boolean(row.location_on_confirm),
		pushSubscription: parseJson<PushSub>(row.push_subscription_json),
		vulnerability: parseJson<Vulnerability>(row.vulnerability_json),
		lastStatus: row.last_status,
		lastStatusAt: row.last_status_at,
		sessionVersion: row.session_version ?? 1,
		createdAt: row.created_at
	};
}

export function mapWilayah(row: WilayahRow): Wilayah {
	return {
		id: row.id,
		parentId: row.parent_id,
		level: row.level,
		name: row.name,
		altName: row.alt_name,
		lat: row.lat,
		lng: row.lng
	};
}

export function mapEvent(row: EventRow): AlertEvent {
	return {
		id: row.id,
		kelurahanId: row.kelurahan_id,
		kind: row.kind,
		scenario: row.scenario,
		title: row.title,
		headline: row.headline,
		areaLabel: row.area_label,
		coverageNote: row.coverage_note,
		sourceLabel: row.source_label,
		isSimulation: Boolean(row.is_simulation),
		relevant: Boolean(row.relevant),
		startedAt: row.started_at,
		endedAt: row.ended_at,
		externalId: row.external_id
	};
}

export function mapCheckin(row: CheckinRow): Checkin {
	return {
		id: row.id,
		eventId: row.event_id,
		userId: row.user_id,
		status: row.status,
		priorStatus: row.prior_status,
		helpType: row.help_type,
		note: row.note,
		lat: row.lat,
		lng: row.lng,
		locationLabel: row.location_label,
		claimedBy: row.claimed_by,
		claimedAt: row.claimed_at,
		updatedAt: row.updated_at
	};
}

export function mapFacility(row: FacilityRow): Facility {
	return {
		id: row.id,
		kelurahanId: row.kelurahan_id,
		externalId: row.external_id,
		kind: row.kind,
		name: row.name,
		lat: row.lat,
		lng: row.lng,
		distanceM: row.distance_m,
		shelterConfirmed: Boolean(row.shelter_confirmed),
		confirmedBy: row.confirmed_by,
		confirmedAt: row.confirmed_at,
		source: row.source
	};
}

export function mapAnnouncement(row: AnnouncementRow): Announcement {
	return {
		id: row.id,
		kelurahanId: row.kelurahan_id,
		authorId: row.author_id,
		body: row.body,
		audience: row.audience,
		createdAt: row.created_at
	};
}
