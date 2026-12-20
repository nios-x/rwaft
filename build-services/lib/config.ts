import { createClient } from "redis"
import { v2 as cloudinary } from "cloudinary"

import "./env.ts"

// Queue names and key helpers live in keys.ts (no side effects); re-exported so
// existing imports from config.ts keep working.
export * from "./keys.ts"

const redisUrl = process.env.REDIS_URL

export const cloudinaryConfig = {
	cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
	api_key: process.env.CLOUDINARY_API_KEY,
	api_secret: process.env.CLOUDINARY_API_SECRET,
	upload_preset: process.env.CLOUDINARY_UPLOAD_PRESET
}

const missing: string[] = []
if (!redisUrl) missing.push("REDIS_URL")
if (!cloudinaryConfig.cloud_name) missing.push("CLOUDINARY_CLOUD_NAME")
if (!cloudinaryConfig.api_key && !cloudinaryConfig.upload_preset) {
	missing.push("CLOUDINARY_API_KEY (or CLOUDINARY_UPLOAD_PRESET)")
}
if (missing.length > 0) {
	// Fail fast and loudly at boot rather than halfway through a user's build.
	throw new Error(
		`[config] Missing required environment variables: ${missing.join(", ")}. ` +
		`See .env.example for the full list.`
	)
}

cloudinary.config({
	cloud_name: cloudinaryConfig.cloud_name,
	api_key: cloudinaryConfig.api_key,
	api_secret: cloudinaryConfig.api_secret,
	secure: true
})

export const getRawAssetUrl = (publicId: string): string => cloudinary.url(publicId, {
	type: "upload",
	resource_type: "raw",
	secure: true
})

export { cloudinary }

/**
 * How often an otherwise idle connection sends PING. Managed Redis bills every
 * command, PINGs included, so this is minutes rather than seconds; TCP
 * keepalive (below, free) is what keeps the socket alive between them.
 */
const PING_INTERVAL_MS = Math.max(0, Number(process.env.REDIS_PING_MS ?? 240_000))

/**
 * `ping: false` for a connection that spends its life inside a blocking
 * command (the job pumps): it is never idle, so a PING would only cost.
 */
export function createRedisClient({ ping = true }: { ping?: boolean } = {}) {
	const client = createClient({
		url: redisUrl,
		socket: {
			reconnectStrategy(retries) {
				// Exponential backoff: 500ms, 1s, 2s, 4s, ... capped at 30s.
				const delay = Math.min(500 * Math.pow(2, retries), 30_000)
				console.log(`[redis] Reconnecting in ${delay}ms (attempt ${retries})`)
				return delay
			},
			connectTimeout: 10_000,
			// Managed Redis providers drop idle connections. TCP keepalive probes
			// keep long-lived sockets from being reaped and cost no commands.
			keepAlive: true,
			keepAliveInitialDelay: 30_000,
			...(redisUrl?.startsWith("rediss://") ? { tls: true } : {})
		},
		...(ping && PING_INTERVAL_MS > 0 ? { pingInterval: PING_INTERVAL_MS } : {})
	})
	client.on("error", (error) => {
		// Log but don't crash — reconnectStrategy handles recovery.
		console.error("[redis] Connection error:", error.message)
	})
	return client
}
