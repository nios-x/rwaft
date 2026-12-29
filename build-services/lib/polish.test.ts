import { describe, expect, test } from "bun:test"
import { startPolishClock, timeForPolish } from "./polish.ts"

describe("time for optional AI passes", () => {
	test("they start early in a job, not late, and each job has its own clock", async () => {
		expect(timeForPolish()).toBe(true)
		const job = async (startedAgo: number) => {
			startPolishClock(Date.now() - startedAgo)
			await Bun.sleep(5)
			return timeForPolish()
		}
		expect(await Promise.all([job(0), job(4 * 60_000), job(6 * 60_000)])).toEqual([true, true, false])
	})
})
