import { AsyncLocalStorage } from "node:async_hooks"

/**
 * Time for extras.
 *
 * After the AI has written a site, more AI calls tidy it: usability findings,
 * design-lint fixes. They make a good site better, but the site already works
 * without them, and a job has a hard time limit. When the AI is slow, those
 * extras used to run a finished change into that limit and lose all of it.
 *
 * So a job notes when it started, and an extra only begins while there is
 * plenty of time left. Repairs a build needs to succeed are not extras.
 */
const POLISH_WINDOW_MS = Number(process.env.POLISH_WINDOW_MS || 5 * 60_000)

const clock = new AsyncLocalStorage<{ startedAt: number }>()

/** Starts the clock for the job this runs in. */
export const startPolishClock = (now = Date.now()) => clock.enterWith({ startedAt: now })

/** Whether an optional AI pass may still begin. Always, outside a job. */
export function timeForPolish(now = Date.now()): boolean {
	const job = clock.getStore()
	return !job || now - job.startedAt < POLISH_WINDOW_MS
}
