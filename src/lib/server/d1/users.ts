import { randomUUID } from 'node:crypto';
import { isVulnerable, normalizePhone } from '#lib/domain';
import type { Audience, PublicUser, Result, Role, SetupStep, User, Vulnerability } from '#lib/types';
import type { D1DatabaseLike } from '../env';
import { hashPassword, verifyPassword } from '../passwords';
import { verifyStaffInviteCode } from '../staff-auth';
import { mapUser, toPublicUser, type UserRow } from './mappers';
import { ensureD1Ready, fail } from './schema';
import { d1GetWilayah } from './wilayah';

export async function d1FullUser(d1: D1DatabaseLike, id: string): Promise<User | null> {
	await ensureD1Ready(d1);
	const row = await d1.prepare('SELECT * FROM users WHERE id = ?1').bind(id).first<UserRow>();
	return row ? mapUser(row) : null;
}

export async function d1GetUser(d1: D1DatabaseLike, id: string | null): Promise<PublicUser | null> {
	if (!id) return null;
	const user = await d1FullUser(d1, id);
	return user ? toPublicUser(user) : null;
}

export async function d1EnsureStaff(d1: D1DatabaseLike, actorId: string, kelurahanId: string): Promise<Result<User>> {
	const actor = await d1FullUser(d1, actorId);
	if (!actor) return fail('Akun tidak ditemukan.');
	if (actor.role === 'warga') return fail('Hanya ketua RT atau relawan yang dapat melakukan ini.');
	if (actor.kelurahanId !== kelurahanId) return fail('Bukan kelurahan Anda.');
	return { ok: true, data: actor };
}

export async function d1Login(d1: D1DatabaseLike, phone: string, password: string): Promise<Result<User>> {
	await ensureD1Ready(d1);
	const normalized = normalizePhone(phone);
	const row = await d1.prepare('SELECT * FROM users WHERE phone = ?1').bind(normalized).first<UserRow>();
	if (!row) return fail('Nomor HP atau kata sandi tidak sesuai.');
	const user = mapUser(row);
	if (!(await verifyPassword(password, user.passwordHash))) {
		return fail('Nomor HP atau kata sandi tidak sesuai.');
	}
	return { ok: true, data: user };
}

export async function d1Register(
	d1: D1DatabaseLike,
	input: { fullName: string; phone: string; password: string; role: Role; inviteCode?: string }
): Promise<Result<User>> {
	await ensureD1Ready(d1);
	const fullName = input.fullName.trim();
	const phone = normalizePhone(input.phone);
	if (fullName.length < 3 || fullName.length > 100) return fail('Nama lengkap minimal 3 huruf.');
	if (phone.length < 10 || phone.length > 15) return fail('Nomor HP tidak valid.');
	if (input.password.length < 8) return fail('Kata sandi minimal 8 karakter.');
	if (!['warga', 'rt', 'relawan'].includes(input.role)) return fail('Pilih peran Anda.');
	if (input.role !== 'warga') {
		const gate = verifyStaffInviteCode(input.inviteCode);
		if (!gate.ok) return gate;
	}

	const exists = await d1.prepare('SELECT id FROM users WHERE phone = ?1').bind(phone).first();
	if (exists) return fail('Nomor HP ini sudah terdaftar.');

	const user: User = {
		id: randomUUID(),
		fullName,
		phone,
		passwordHash: await hashPassword(input.password),
		role: input.role,
		setupStep: 'wilayah',
		kelurahanId: null,
		rt: '',
		rw: '',
		address: '',
		lat: null,
		lng: null,
		notifyEnabled: false,
		locationOnConfirm: true,
		pushSubscription: null,
		vulnerability: null,
		lastStatus: null,
		lastStatusAt: null,
		sessionVersion: 1,
		createdAt: new Date().toISOString()
	};

	try {
		await d1
			.prepare(
				`INSERT INTO users (
					id, full_name, phone, password_hash, role, setup_step, kelurahan_id,
					rt, rw, address, lat, lng, notify_enabled, location_on_confirm,
					push_subscription_json, vulnerability_json, last_status, last_status_at,
					session_version, created_at
				) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)`
			)
			.bind(
				user.id,
				user.fullName,
				user.phone,
				user.passwordHash,
				user.role,
				user.setupStep,
				user.kelurahanId,
				user.rt,
				user.rw,
				user.address,
				user.lat,
				user.lng,
				0,
				1,
				null,
				null,
				null,
				null,
				user.sessionVersion,
				user.createdAt
			)
			.run();
	} catch {
		return fail('Nomor HP ini sudah terdaftar.');
	}
	return { ok: true, data: user };
}

export async function d1SetKelurahan(d1: D1DatabaseLike, userId: string, kelurahanId: string): Promise<Result<User>> {
	const user = await d1FullUser(d1, userId);
	const kel = await d1GetWilayah(d1, kelurahanId);
	if (!user) return fail('Akun tidak ditemukan.');
	if (!kel || kel.level !== 'kelurahan') return fail('Pilih kelurahan terlebih dahulu.');
	if (user.role !== 'warga' && user.kelurahanId && user.kelurahanId !== kel.id) {
		return fail('Kelurahan petugas sudah terkunci dan tidak dapat dipindahkan.');
	}
	const lat = user.lat ?? kel.lat;
	const lng = user.lng ?? kel.lng;
	const nextStep: SetupStep = user.setupStep === 'wilayah' ? 'kerentanan' : user.setupStep;
	await d1
		.prepare('UPDATE users SET kelurahan_id = ?1, lat = ?2, lng = ?3, setup_step = ?4 WHERE id = ?5')
		.bind(kel.id, lat, lng, nextStep, userId)
		.run();
	return { ok: true, data: { ...user, kelurahanId: kel.id, lat, lng, setupStep: nextStep } };
}

export async function d1SetVulnerability(
	d1: D1DatabaseLike,
	userId: string,
	input: { lansia: boolean; disabilitas: boolean; bayi: boolean; consent: boolean },
	skip: boolean
): Promise<Result<User>> {
	const user = await d1FullUser(d1, userId);
	if (!user) return fail('Akun tidak ditemukan.');
	let vulnerability: Vulnerability | null = null;
	if (!skip) {
		const any = input.lansia || input.disabilitas || input.bayi;
		if (any && !input.consent) {
			return fail('Centang persetujuan agar data kerentanan bisa disimpan.');
		}
		vulnerability = any
			? {
					lansia: input.lansia,
					disabilitas: input.disabilitas,
					bayi: input.bayi,
					consent: true,
					consentAt: new Date().toISOString()
				}
			: null;
	}
	const nextStep: SetupStep = user.setupStep === 'kerentanan' ? 'izin' : user.setupStep;
	await d1
		.prepare('UPDATE users SET vulnerability_json = ?1, setup_step = ?2 WHERE id = ?3')
		.bind(vulnerability ? JSON.stringify(vulnerability) : null, nextStep, userId)
		.run();
	return { ok: true, data: { ...user, vulnerability, setupStep: nextStep } };
}

export async function d1SetPrefs(
	d1: D1DatabaseLike,
	userId: string,
	input: { notifyEnabled: boolean; locationOnConfirm: boolean }
): Promise<Result<User>> {
	const user = await d1FullUser(d1, userId);
	if (!user) return fail('Akun tidak ditemukan.');
	const nextStep: SetupStep = user.setupStep === 'izin' ? 'done' : user.setupStep;
	await d1
		.prepare('UPDATE users SET notify_enabled = ?1, location_on_confirm = ?2, setup_step = ?3 WHERE id = ?4')
		.bind(input.notifyEnabled ? 1 : 0, input.locationOnConfirm ? 1 : 0, nextStep, userId)
		.run();
	return {
		ok: true,
		data: {
			...user,
			notifyEnabled: input.notifyEnabled,
			locationOnConfirm: input.locationOnConfirm,
			setupStep: nextStep
		}
	};
}

export async function d1SetProfile(
	d1: D1DatabaseLike,
	userId: string,
	input: { rt?: string; rw?: string; address?: string; notifyEnabled?: boolean; locationOnConfirm?: boolean }
): Promise<Result<User>> {
	const user = await d1FullUser(d1, userId);
	if (!user) return fail('Akun tidak ditemukan.');
	const rt = input.rt != null ? input.rt.trim().slice(0, 10) : user.rt;
	const rw = input.rw != null ? input.rw.trim().slice(0, 10) : user.rw;
	const address = input.address != null ? input.address.trim().slice(0, 240) : user.address;
	const notifyEnabled = input.notifyEnabled != null ? input.notifyEnabled : user.notifyEnabled;
	const locationOnConfirm = input.locationOnConfirm != null ? input.locationOnConfirm : user.locationOnConfirm;
	await d1
		.prepare(
			'UPDATE users SET rt = ?1, rw = ?2, address = ?3, notify_enabled = ?4, location_on_confirm = ?5 WHERE id = ?6'
		)
		.bind(rt, rw, address, notifyEnabled ? 1 : 0, locationOnConfirm ? 1 : 0, userId)
		.run();
	return { ok: true, data: { ...user, rt, rw, address, notifyEnabled, locationOnConfirm } };
}

export async function d1SetPush(
	d1: D1DatabaseLike,
	userId: string,
	subscription: User['pushSubscription']
): Promise<Result<User>> {
	const user = await d1FullUser(d1, userId);
	if (!user) return fail('Akun tidak ditemukan.');
	const notifyEnabled = subscription ? true : user.notifyEnabled;
	await d1
		.prepare('UPDATE users SET push_subscription_json = ?1, notify_enabled = ?2 WHERE id = ?3')
		.bind(subscription ? JSON.stringify(subscription) : null, notifyEnabled ? 1 : 0, userId)
		.run();
	return { ok: true, data: { ...user, pushSubscription: subscription, notifyEnabled } };
}

export async function d1BumpSessionVersion(d1: D1DatabaseLike, userId: string): Promise<void> {
	await ensureD1Ready(d1);
	await d1.prepare('UPDATE users SET session_version = session_version + 1 WHERE id = ?1').bind(userId).run();
}

export async function d1RemoveAccount(d1: D1DatabaseLike, userId: string): Promise<Result<true>> {
	const user = await d1FullUser(d1, userId);
	if (!user) return fail('Akun tidak ditemukan.');
	const now = new Date().toISOString();
	await d1.batch([
		d1.prepare('DELETE FROM checkins WHERE user_id = ?1').bind(userId),
		d1
			.prepare(
				`UPDATE checkins
				 SET status = COALESCE(prior_status, 'belum'),
				     claimed_by = NULL,
				     claimed_at = NULL,
				     updated_at = ?1
				 WHERE claimed_by = ?2 AND status = 'dicek'`
			)
			.bind(now, userId),
		d1.prepare("UPDATE checkins SET claimed_by = NULL WHERE claimed_by = ?1 AND status != 'dicek'").bind(userId),
		d1.prepare('UPDATE facilities SET confirmed_by = NULL WHERE confirmed_by = ?1').bind(userId),
		d1.prepare('DELETE FROM users WHERE id = ?1').bind(userId)
	]);
	return { ok: true, data: true };
}

export async function d1Roster(d1: D1DatabaseLike, kelurahanId: string): Promise<PublicUser[]> {
	await ensureD1Ready(d1);
	const rows = await d1
		.prepare("SELECT * FROM users WHERE role = 'warga' AND kelurahan_id = ?1")
		.bind(kelurahanId)
		.all<UserRow>();
	return rows.results
		.map((r) => toPublicUser(mapUser(r)))
		.sort((a, b) => a.fullName.localeCompare(b.fullName, 'id'));
}

export async function d1Subscribers(
	d1: D1DatabaseLike,
	kelurahanId: string,
	audience: Audience = 'semua'
): Promise<User[]> {
	await ensureD1Ready(d1);
	const sql =
		audience === 'rentan'
			? "SELECT * FROM users WHERE kelurahan_id = ?1 AND role = 'warga' AND notify_enabled = 1 AND push_subscription_json IS NOT NULL AND vulnerability_json IS NOT NULL"
			: 'SELECT * FROM users WHERE kelurahan_id = ?1 AND notify_enabled = 1 AND push_subscription_json IS NOT NULL';
	const rows = await d1.prepare(sql).bind(kelurahanId).all<UserRow>();
	const mapped = rows.results.map(mapUser);
	return audience === 'rentan' ? mapped.filter((u) => isVulnerable(u.vulnerability)) : mapped;
}
