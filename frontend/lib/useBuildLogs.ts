"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { BACKEND_URL, isBackendConfigured } from "./config"

export type LogLevel = "info" | "warn" | "error" | "success" | "debug"
export type DeploymentStatus = "queued" | "building" | "ready" | "failed"

export interface LogLine {
	key: string
	jobId: string
	level: LogLevel
	message: string
	ts: number
}

interface StreamLogEvent {
	type: "log"
	jobId: string
	level: LogLevel
	message: string
	seq: number
	ts: number
}

interface StreamStatusEvent {
	type: "status"
	jobId: string
	status: DeploymentStatus
	url?: string
	error?: string
	seq: number
	ts: number
}

/** Connection-level frames the backend emits alongside job events. */
interface StreamReadyEvent { type: "ready" }
interface StreamErrorEvent { type: "error"; message?: string }

// Each member needs a single literal `type` for TypeScript to narrow the union
// on it — a member whose discriminant is itself a union never gets excluded.
type StreamEvent = StreamLogEvent | StreamStatusEvent | StreamReadyEvent | StreamErrorEvent

/** Cap retained lines so a long build cannot grow the DOM without bound. */
const MAX_LINES = 1_000

export interface BuildLogs {
	lines: LogLine[]
	connected: boolean
	status: DeploymentStatus | null
	statusJobId: string | null
	deployedUrl: string | null
	failure: string | null
	clear: () => void
}

/**
 * Subscribes to this user's build log stream.
 *
 * Uses EventSource (Server-Sent Events): the traffic is one-way, it reconnects
 * on its own, and it needs no extra client library. The backend replays recent
 * history on every connect so a reconnect is seamless — which means duplicates
 * are expected, and are filtered here on the server-assigned `jobId:seq`.
 */
export function useBuildLogs(userId: string | null, sessionToken: string | null = null): BuildLogs {
	const [lines, setLines] = useState<LogLine[]>([])
	const [connected, setConnected] = useState(false)
	const [status, setStatus] = useState<DeploymentStatus | null>(null)
	const [statusJobId, setStatusJobId] = useState<string | null>(null)
	const [deployedUrl, setDeployedUrl] = useState<string | null>(null)
	const [failure, setFailure] = useState<string | null>(null)

	const seenRef = useRef<Set<string>>(new Set())

	const clear = useCallback(() => {
		seenRef.current = new Set()
		setLines([])
		setStatus(null)
		setStatusJobId(null)
		setDeployedUrl(null)
		setFailure(null)

		if (userId && isBackendConfigured) {
			// Also drop the server-side history, otherwise the next reconnect
			// replays everything we just cleared.
			void fetch(`${BACKEND_URL}/logs/${userId}`, {
				method: "DELETE",
				headers: sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}
			}).catch(() => { })
		}
	}, [userId, sessionToken])

	useEffect(() => {
		if (!userId || !isBackendConfigured) return

		// EventSource cannot send headers, so an account's stream authenticates in the URL.
		const query = sessionToken ? `?access_token=${encodeURIComponent(sessionToken)}` : ""
		const url = `${BACKEND_URL}/logs/${userId}${query}`

		let source: EventSource
		let retryTimer: ReturnType<typeof setTimeout> | undefined
		let attempt = 0
		let disposed = false

		const onMessage = (event: MessageEvent<string>) => handle(event)

		const connect = () => {
			source = new EventSource(url)
			source.onopen = () => {
				attempt = 0
				setConnected(true)
			}
			source.onerror = () => {
				setConnected(false)
				// EventSource retries a dropped connection by itself, but gives up for
				// good when a reconnect gets an error status, e.g. a 502 while the API
				// redeploys. The console then said "Reconnecting…" forever. Reopen it
				// ourselves with backoff: 2s, 4s, 8s, ... up to 30s.
				if (source.readyState !== EventSource.CLOSED || disposed) return
				const delay = Math.min(2_000 * 2 ** attempt, 30_000)
				attempt++
				retryTimer = setTimeout(() => {
					if (!disposed) connect()
				}, delay)
			}
			source.onmessage = onMessage
		}

		const handle = (event: MessageEvent<string>) => {
			let parsed: StreamEvent
			try {
				parsed = JSON.parse(event.data) as StreamEvent
			} catch {
				return
			}

			if (parsed.type === "ready") {
				setConnected(true)
				return
			}
			if (parsed.type === "error") {
				setFailure(parsed.message || "Log stream unavailable")
				return
			}

			const key = `${parsed.jobId}:${parsed.seq}`
			if (seenRef.current.has(key)) return
			seenRef.current.add(key)
			// The lines are capped at MAX_LINES but their de-dupe keys were not, so a
			// console left open across many builds grew this set forever. Only the
			// last SSE_HISTORY_LIMIT (300) events are ever replayed, so keeping
			// MAX_LINES keys is plenty. Sets iterate oldest first.
			if (seenRef.current.size > MAX_LINES * 2) {
				for (const old of seenRef.current) {
					if (seenRef.current.size <= MAX_LINES) break
					seenRef.current.delete(old)
				}
			}

			if (parsed.type === "log") {
				setLines((current) => {
					const next = [...current, {
						key,
						jobId: parsed.jobId,
						level: parsed.level,
						message: parsed.message,
						ts: parsed.ts
					}]
					return next.length > MAX_LINES ? next.slice(-MAX_LINES) : next
				})
				return
			}

			setStatus(parsed.status)
			setStatusJobId(parsed.jobId)
			if (parsed.status === "ready") {
				setDeployedUrl(parsed.url ?? null)
				setFailure(null)
			}
			if (parsed.status === "failed") {
				setFailure(parsed.error || "Build failed")
			}
		}

		connect()

		return () => {
			disposed = true
			if (retryTimer) clearTimeout(retryTimer)
			source.close()
			setConnected(false)
		}
	}, [userId, sessionToken])

	return { lines, connected, status, statusJobId, deployedUrl, failure, clear }
}
