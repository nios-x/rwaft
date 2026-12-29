import { describe, expect, test } from "bun:test"
import { handBack, holdLease, recoverDroppedJobs, type RecoveryRedis } from "./recovery.ts"

const Q = "queue", P = "processing"
const job = (id: string) => JSON.stringify({ id })

function fakeRedis() {
	const lists: Record<string, string[]> = { [Q]: [], [P]: [] }
	const keys = new Set<string>()
	const redis: RecoveryRedis = {
		lRange: async (key) => [...lists[key]!],
		lPush: async (key, value) => lists[key]!.unshift(value),
		lRem: async (key, _count, value) => {
			const index = lists[key]!.indexOf(value)
			if (index < 0) return 0
			lists[key]!.splice(index, 1)
			return 1
		},
		set: async (key) => { keys.add(key) },
		exists: async (key) => (keys.has(key) ? 1 : 0),
		del: async (key) => (keys.delete(key) ? 1 : 0)
	}
	return { redis, lists, keys }
}

describe("recovering jobs", () => {
	test("a dropped job goes back to the front of the queue", async () => {
		const { redis, lists } = fakeRedis()
		lists[P] = [job("dead")]
		lists[Q] = [job("next")]
		expect(await recoverDroppedJobs(redis, Q, P, 0)).toEqual({ recovered: 1, held: 0 })
		expect(lists).toEqual({ [Q]: [job("dead"), job("next")], [P]: [] })
	})

	test("a job another worker holds is left with it, until its lease is gone", async () => {
		const { redis, lists, keys } = fakeRedis()
		lists[P] = [job("held")]
		const lease = await holdLease(redis, job("held"))
		expect(await recoverDroppedJobs(redis, Q, P, 0)).toEqual({ recovered: 0, held: 1 })
		expect(lists[P]).toEqual([job("held")])
		keys.clear() // the worker died and the lease ran out
		expect(await recoverDroppedJobs(redis, Q, P, 0)).toEqual({ recovered: 1, held: 0 })
		await lease.release()
	})

	test("a job claimed a moment ago, its lease still on the way, isn't taken", async () => {
		const { redis, lists } = fakeRedis()
		lists[P] = [job("fresh")]
		const pass = recoverDroppedJobs(redis, Q, P, 20)
		await Bun.sleep(5)
		const lease = await holdLease(redis, job("fresh"))
		expect(await pass).toEqual({ recovered: 0, held: 1 })
		expect(lists[Q]).toEqual([])
		await lease.release()
	})

	test("a stopping worker hands its job back once, and not one that just finished", async () => {
		const { redis, lists, keys } = fakeRedis()
		lists[P] = [job("mine")]
		const lease = await holdLease(redis, job("mine"))
		expect(await handBack(redis, { raw: job("mine"), queue: Q, processing: P })).toBe(true)
		expect(lists).toEqual({ [Q]: [job("mine")], [P]: [] })
		expect(keys.size).toBe(0)
		expect(await handBack(redis, { raw: job("mine"), queue: Q, processing: P })).toBe(false)
		expect(lists[Q]).toHaveLength(1)
		await lease.release()
	})
})
