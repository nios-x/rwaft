/**
 * Whose job is it?
 *
 * A job being worked on sits in its queue's processing list, so a crash can't
 * lose it. That list alone can't tell a job somebody dropped from one somebody
 * holds, and two workers do overlap: a deploy starts the new one before it
 * stops the old one. So a worker also holds a lease on each of its jobs, which
 * it renews while it works and which runs out by itself if it dies.
 *
 * - A job in the list without a lease was dropped: it goes back in the queue.
 * - One with a lease is somebody's. It is looked at again until it is gone or
 *   its lease has run out.
 * - A worker told to stop gives its unfinished jobs back itself.
 */

/** The Redis commands used here, so tests can stand in for the server. */
export interface RecoveryRedis {
	lRange(key: string, start: number, stop: number): Promise<string[]>
	lPush(key: string, value: string): Promise<number>
	lRem(key: string, count: number, value: string): Promise<number>
	set(key: string, value: string, options: { EX: number }): Promise<unknown>
	exists(key: string): Promise<number>
	del(key: string): Promise<number>
}

export const LEASE_SECONDS = 45
const RENEW_MS = 15_000
/** How long a job that has just been handed over may go without its lease. */
const HANDOVER_MS = 1_000
/** How often a job someone else holds is looked at again. */
export const RECHECK_MS = 20_000

const leaseKey = (raw: string): string => {
	let id: unknown
	try { id = (JSON.parse(raw) as { id?: unknown }).id } catch { /* malformed: discarded by whoever claims it */ }
	return `rwaft:job-lease:${typeof id === "string" ? id : "unknown"}`
}

/** Marks a claimed job as this worker's until `release`. */
export async function holdLease(redis: RecoveryRedis, raw: string): Promise<{ release: () => Promise<void> }> {
	const key = leaseKey(raw)
	const renew = () => redis.set(key, "held", { EX: LEASE_SECONDS }).then(() => { }, () => { /* a missed beat; the next one is in time */ })
	await renew()
	const timer = setInterval(renew, RENEW_MS)
	return {
		release: async () => {
			clearInterval(timer)
			await redis.del(key).catch(() => 0)
		}
	}
}

/** Puts dropped jobs back at the front of their queue. `held` is how many belong to a worker that still has them. */
export async function recoverDroppedJobs(redis: RecoveryRedis, queue: string, processing: string, handoverMs = HANDOVER_MS): Promise<{ recovered: number; held: number }> {
	const withoutLease = async (jobs: string[]) => {
		const leased = await Promise.all(jobs.map((raw) => redis.exists(leaseKey(raw))))
		return jobs.filter((_raw, index) => leased[index] === 0)
	}
	const listed = await redis.lRange(processing, 0, -1)
	if (listed.length === 0) return { recovered: 0, held: 0 }
	let dropped = await withoutLease(listed)
	if (dropped.length > 0) {
		// Claimed this instant, perhaps, with its lease still on the way.
		await new Promise((resolve) => setTimeout(resolve, handoverMs))
		const still = new Set(await redis.lRange(processing, 0, -1))
		dropped = await withoutLease(dropped.filter((raw) => still.has(raw)))
	}
	let recovered = 0
	for (const raw of dropped) {
		// Whoever takes it off the list is the one that requeues it.
		if (await redis.lRem(processing, 1, raw) === 0) continue
		await redis.lPush(queue, raw)
		recovered++
	}
	return { recovered, held: listed.length - dropped.length }
}

/** Gives an unfinished job back. False when it finished in the meantime. */
export async function handBack(redis: RecoveryRedis, job: { raw: string; queue: string; processing: string }): Promise<boolean> {
	if (await redis.lRem(job.processing, 1, job.raw) === 0) return false
	await redis.lPush(job.queue, job.raw)
	await redis.del(leaseKey(job.raw))
	return true
}
