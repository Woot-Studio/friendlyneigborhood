import type { AppState, LiveMessage, PublicUser, User } from '../types';
import { seedState } from './seed';

export type LiveListener = (message: LiveMessage, eventId?: number) => void;

export interface MemoryBag {
	state: AppState;
	listeners: Map<string, Set<LiveListener>>;
}

const globalBag = globalThis as typeof globalThis & { __fn?: MemoryBag };

export function bag(): MemoryBag {
	if (!globalBag.__fn) {
		globalBag.__fn = { state: seedState(), listeners: new Map() };
	}
	return globalBag.__fn;
}

export function state(): AppState {
	return bag().state;
}

export function emit(
	kelurahanId: string | null | undefined,
	message: LiveMessage = { type: 'update', at: new Date().toISOString() },
	eventId?: number
) {
	if (!kelurahanId) return;
	const bucket = bag().listeners.get(kelurahanId);
	if (!bucket) return;
	for (const listener of bucket) listener(message, eventId);
}

export function subscribe(kelurahanId: string, listener: LiveListener) {
	const listeners = bag().listeners;
	let bucket = listeners.get(kelurahanId);
	if (!bucket) {
		bucket = new Set();
		listeners.set(kelurahanId, bucket);
	}
	bucket.add(listener);
	return () => {
		bucket.delete(listener);
		if (bucket.size === 0) listeners.delete(kelurahanId);
	};
}

export function toPublic(user: User): PublicUser {
	const { passwordHash: _password, pushSubscription: _push, sessionVersion: _sv, ...rest } = user;
	return rest;
}
