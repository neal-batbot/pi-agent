export interface RateLimitRule {
	/** Burst size: how many requests a quiet user may fire at once. */
	readonly capacity: number;
	/** Steady-state refill, in tokens per second. */
	readonly refillPerSecond: number;
}

interface Bucket {
	readonly tokens: number;
	readonly updatedAt: number;
}

/** Keeps the bucket map from growing without bound under many one-off users. */
const MAX_TRACKED_KEYS = 10_000;

/**
 * A per-key token bucket.
 *
 * In-memory on purpose: the admission decision it protects (starting a model
 * turn) is also process-local in Phase 1, so a distributed limiter would guard
 * a gate that does not exist yet. Keys are user ids.
 */
export class RateLimiter {
	private readonly buckets = new Map<string, Bucket>();

	constructor(
		private readonly rule: RateLimitRule,
		private readonly now: () => number = Date.now,
	) {}

	/** Takes one token if available. False means the caller should refuse with 429. */
	tryRemove(key: string): boolean {
		const at = this.now();
		const bucket = this.buckets.get(key) ?? { tokens: this.rule.capacity, updatedAt: at };
		const elapsedSeconds = Math.max(0, at - bucket.updatedAt) / 1000;
		const tokens = Math.min(this.rule.capacity, bucket.tokens + elapsedSeconds * this.rule.refillPerSecond);

		if (this.buckets.size >= MAX_TRACKED_KEYS && !this.buckets.has(key)) {
			this.evictFullBuckets(at);
		}

		if (tokens < 1) {
			this.buckets.set(key, { tokens, updatedAt: at });
			return false;
		}
		this.buckets.set(key, { tokens: tokens - 1, updatedAt: at });
		return true;
	}

	/** Drops keys whose buckets have refilled completely — they carry no state worth keeping. */
	private evictFullBuckets(at: number): void {
		const fullAfterMs = (this.rule.capacity / this.rule.refillPerSecond) * 1000;
		for (const [key, bucket] of this.buckets) {
			if (at - bucket.updatedAt >= fullAfterMs) {
				this.buckets.delete(key);
			}
		}
	}
}

/**
 * The platform's write-path limits.
 *
 * Messages are the expensive path — each one starts a model turn — so the
 * bucket is small with a slow refill. Session creation is cheap but unbounded
 * creation is how a single user monopolises the navigator and the database.
 */
export function createDefaultRateLimits(now?: () => number): {
	messages: RateLimiter;
	sessions: RateLimiter;
} {
	return {
		messages: new RateLimiter({ capacity: 6, refillPerSecond: 0.2 }, now),
		sessions: new RateLimiter({ capacity: 10, refillPerSecond: 0.1 }, now),
	};
}
