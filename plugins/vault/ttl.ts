// TTL presets, validation, and human-readable duration formatting.

/** Minimum allowed TTL in milliseconds (1 second; custom UI enforces 1 minute). */
export const MIN_TTL = 1_000;
/** Maximum allowed TTL in milliseconds (365 days). */
export const MAX_TTL = 365 * 24 * 60 * 60_000;

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** Preset TTL durations offered in the UI, in milliseconds. */
export const TTL_PRESETS = [15 * MINUTE, 30 * MINUTE, HOUR, 4 * HOUR, DAY, 7 * DAY] as const;

export type TtlUnit = "minutes" | "hours" | "days";

const UNIT_MS: Record<TtlUnit, number> = {
	minutes: MINUTE,
	hours: HOUR,
	days: DAY,
};

/** Parses a custom TTL input into integer milliseconds, or `undefined` if invalid or out of range. */
export function parseCustomTtl(amount: string, unit: TtlUnit): number | undefined {
	const trimmed = amount.trim();
	if (!/^\d+(\.\d+)?$/.test(trimmed)) return undefined;
	const value = Number(trimmed);
	if (!Number.isFinite(value) || value <= 0) return undefined;
	const ms = Math.round(value * UNIT_MS[unit]);
	if (!Number.isSafeInteger(ms) || ms < MINUTE || ms > MAX_TTL) return undefined;
	return ms;
}

/** Validates a TTL duration in milliseconds (`null` means permanent). */
export function validTtl(ttlMs: number | null): boolean {
	return ttlMs === null || (Number.isInteger(ttlMs) && ttlMs >= MIN_TTL && ttlMs <= MAX_TTL);
}

/**
 * Compact countdown for UI display (`clock`): seconds-level `m:ss` under 1 hour, `Xh Ym` under 1 day, `Xd Yh` above.
 * Clamped to `maxMs` when provided so a slightly slow client clock doesn't show more than the TTL just saved.
 */
export function formatRemaining(ms: number, maxMs?: number | null): string {
	const clamped = Math.max(0, maxMs && maxMs > 0 ? Math.min(ms, maxMs) : ms);
	const totalSeconds = Math.ceil(clamped / 1000);
	if (totalSeconds < 3600) {
		const minutes = Math.floor(totalSeconds / 60);
		const seconds = totalSeconds % 60;
		return `${minutes}:${String(seconds).padStart(2, "0")}`;
	}
	const totalMinutes = Math.ceil(clamped / MINUTE);
	if (totalMinutes < 24 * 60) {
		const hours = Math.floor(totalMinutes / 60);
		const minutes = totalMinutes % 60;
		return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
	}
	const totalHours = Math.ceil(clamped / HOUR);
	const days = Math.floor(totalHours / 24);
	const hours = totalHours % 24;
	return hours === 0 ? `${days}d` : `${days}d ${hours}h`;
}

/** Human-readable duration for presets and agent tool output (e.g. `15 min`, `30 min`, `1 hr`, `4 hr`, `24 hr`, `7 days`). */
export function formatDuration(ms: number): string {
	if (ms < HOUR) {
		const mins = Math.max(1, Math.round(ms / MINUTE));
		return `${mins} min`;
	}
	if (ms === DAY) return "24 hr";
	if (ms < DAY) {
		const mins = Math.round(ms / MINUTE);
		const hours = Math.floor(mins / 60);
		const rem = mins % 60;
		return rem === 0 ? `${hours} hr` : `${hours} hr ${rem} min`;
	}
	const hours = Math.round(ms / HOUR);
	const days = Math.floor(hours / 24);
	const rem = hours % 24;
	if (rem === 0) return days === 1 ? "1 day" : `${days} days`;
	return `${days}d ${rem} hr`;
}
