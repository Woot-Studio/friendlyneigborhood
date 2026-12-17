import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';

const PARAMS = { N: 16384, r: 8, p: 1 } as const;

function scryptAsync(password: string, salt: string): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		scryptCb(password, salt, 32, PARAMS, (err, derivedKey) => {
			if (err) reject(err);
			else resolve(derivedKey);
		});
	});
}

export async function hashPassword(
	password: string,
	salt = randomBytes(16).toString('hex')
): Promise<string> {
	const hash = (await scryptAsync(password, salt)).toString('hex');
	return `${salt}:${hash}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
	const parts = stored.split(':');
	if (parts.length !== 2) return false;
	const [salt, hash] = parts;
	if (!salt || !hash || !/^[0-9a-f]+$/i.test(hash)) return false;
	const prev = Buffer.from(hash, 'hex');
	if (prev.length !== 32) return false;
	const next = await scryptAsync(password, salt);
	if (next.length !== prev.length) return false;
	return timingSafeEqual(next, prev);
}
