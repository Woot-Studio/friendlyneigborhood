import { timingSafeEqual } from 'node:crypto';
import type { Result } from '#lib/types';
import { envVar } from './env';

export function verifyStaffInviteCode(code: string | null | undefined): Result<true> {
	const configured = envVar('STAFF_INVITE_CODE')?.trim();
	const provided = typeof code === 'string' ? code.trim() : '';
	if (!configured || !provided) {
		return { ok: false, error: 'Kode undangan staf tidak valid atau pendaftaran petugas belum diaktifkan.' };
	}
	const left = Buffer.from(provided);
	const right = Buffer.from(configured);
	if (left.length !== right.length || !timingSafeEqual(left, right)) {
		return { ok: false, error: 'Kode undangan staf tidak valid atau pendaftaran petugas belum diaktifkan.' };
	}
	return { ok: true, data: true };
}
