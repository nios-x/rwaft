import type { NextFunction, Request, Response } from "express"

/**
 * Fixed-window rate limiter, in memory.
 *
 * /deploy and /prompt each start a container build and, for prompts, a chain of
 * paid AI calls. Leaving them unmetered on a public URL is the fastest way to
 * turn this project into someone else's free build farm. The API runs as one
 * instance, so counters live in this process: a restart only resets windows
 * early, and checking a limit costs no database or Redis request.
 */
export interface RateLimitOptions {
	/** Bucket name, so different routes get independent budgets. */
	name: string
	limit: number
	windowSeconds: number
}

/**
 * How many anonymous user ids one IP may run at full budget together. The
 * per-user-id bucket keeps people behind one NAT (a campus, an office) from
 * sharing a single budget; this cap on the IP stops one client from getting a
 * fresh budget on every request by sending a new x-user-id each time.
 */
const ANONYMOUS_IP_MULTIPLIER = Math.max(1, Number(process.env.RATE_LIMIT_IP_MULTIPLIER || 3))

/**
 * Buckets a request counts against, each with its limit. A signed-in account
 * has one (it cannot be forged). An anonymous client is counted against its
 * self-reported user id and also against its IP, since the id is free to change.
 */
function clientBuckets(req: Request, res: Response, limit: number): { key: string; limit: number }[] {
	if (typeof res.locals.accountId === "string") return [{ key: `account:${res.locals.accountId}`, limit }]
	// `trust proxy` is enabled on the app, so req.ip is the real client IP.
	const ip = { key: `ip:${req.ip || "unknown"}`, limit: limit * ANONYMOUS_IP_MULTIPLIER }
	const userId = (req.header("x-user-id") || (req.body as { userId?: string } | undefined)?.userId || "").trim()
	return userId ? [{ key: `user:${userId}`, limit }, ip] : [{ key: ip.key, limit }]
}

const windows = new Map<string, { count: number; resetAt: number }>()
let lastSweep = 0

/** Forgets finished windows now and then, so the map can't grow without bound. */
function sweep(now: number) {
	if (now - lastSweep < 60_000) return
	lastSweep = now
	for (const [key, window] of windows) if (window.resetAt <= now) windows.delete(key)
}

function windowFor(key: string, now: number, windowSeconds: number) {
	let window = windows.get(key)
	if (!window || window.resetAt <= now) {
		window = { count: 0, resetAt: now + windowSeconds * 1_000 }
		windows.set(key, window)
	}
	return window
}

export function rateLimit({ name, limit, windowSeconds }: RateLimitOptions) {
	return (req: Request, res: Response, next: NextFunction) => {
		const now = Date.now()
		sweep(now)
		const buckets = clientBuckets(req, res, limit).map((bucket) => ({
			...bucket,
			window: windowFor(`${name}:${bucket.key}`, now, windowSeconds)
		}))

		// Refuse without counting if any bucket is already spent, so a client
		// hammering a full bucket does not also drain its other one.
		const blocked = buckets.find((bucket) => bucket.window.count >= bucket.limit)
		if (!blocked) for (const bucket of buckets) bucket.window.count++

		// The headers describe the first (tightest identity) bucket, as before.
		const primary = buckets[0]!
		res.setHeader("X-RateLimit-Limit", String(primary.limit))
		res.setHeader("X-RateLimit-Remaining", String(Math.max(0, primary.limit - primary.window.count)))

		if (blocked) {
			const retryAfter = Math.max(1, Math.ceil((blocked.window.resetAt - now) / 1_000))
			res.setHeader("Retry-After", String(retryAfter))
			res.status(429).json({
				status: "failed",
				message: `Too many requests. Try again in ${retryAfter}s.`
			})
			return
		}

		next()
	}
}
