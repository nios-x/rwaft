/**
 * What may run at the same time.
 *
 * A build spends most of its life waiting for the AI, which costs this
 * container next to nothing. The expensive part is `npm install` and the
 * bundler, the two hungriest things this service ever does, and two of those
 * at once is what turns a tight build into an OOM kill. So there are two limits:
 *
 * - JOB_CONCURRENCY: how many people's jobs are being worked on at once.
 * - BUILD_CONCURRENCY: how many installs or bundlers run at once, across all
 *   of them (lib/run.ts takes this slot for every npm command). Raise it only
 *   on an instance with memory to match.
 *
 * A pasted repository's scripts are somebody else's code, running as the same
 * user as every other build here, so such a job takes every job slot: nothing
 * of anyone else's is on disk half-built while it runs.
 */

import { jobLog } from "./joblog.ts"

/** A first-come, first-served limit. A task may take several slots; it waits its turn like any other. */
export function createLimiter(limit: number) {
	let active = 0
	const waiting: Array<{ size: number; start: () => void }> = []

	const admit = () => {
		// In order: a large task at the front is never overtaken by small ones behind it.
		while (waiting.length > 0 && active + waiting[0]!.size <= limit) {
			const next = waiting.shift()!
			active += next.size
			next.start()
		}
	}

	/** Runs `task` once there is room. Always releases, even on throw. */
	const run = async <T>(task: () => Promise<T>, { size = 1, onWait }: { size?: number; onWait?: () => void } = {}): Promise<T> => {
		const slots = Math.min(Math.max(1, size), limit)
		const turn = new Promise<void>((start) => waiting.push({ size: slots, start }))
		const queued = waiting.length
		admit()
		if (waiting.length === queued) onWait?.()
		await turn
		try {
			return await task()
		} finally {
			active -= slots
			admit()
		}
	}
	return { run, stats: () => ({ active, queued: waiting.length, limit }) }
}

const count = (value: string | undefined, fallback: number) => Math.max(1, Math.floor(Number(value)) || fallback)

export const JOB_CONCURRENCY = count(process.env.JOB_CONCURRENCY, 3)
const jobs = createLimiter(JOB_CONCURRENCY)
const builds = createLimiter(count(process.env.BUILD_CONCURRENCY, 1))

/** Runs a whole job once a job slot is free; `alone` waits for every slot. */
export const withJobSlot = <T>(task: () => Promise<T>, { alone = false } = {}): Promise<T> =>
	jobs.run(task, {
		size: alone ? JOB_CONCURRENCY : 1,
		// The console reads this line; keep it in sync with frontend/lib/stages.ts.
		onWait: () => jobLog("Another build is in progress - waiting for a free slot…")
	})

/** Runs one install or bundler once the machine has room for it. */
export const withBuildSlot = <T>(task: () => Promise<T>): Promise<T> =>
	builds.run(task, { onWait: () => jobLog("Waiting a moment for another app's install or build to finish…") })

/** Exposed for the health probe, so saturation is visible in production. */
export const buildSlotStats = () => ({ ...jobs.stats(), installs: builds.stats() })
