import { describe, expect, test } from "bun:test"
import type { NextFunction, Request, Response } from "express"
import { rateLimit } from "./ratelimit.ts"

function call(limiter: ReturnType<typeof rateLimit>, { ip, userId, accountId }: { ip: string; userId?: string; accountId?: string }) {
	const headers: Record<string, string> = {}
	let status = 200
	const req = { ip, body: {}, header: (name: string) => (name === "x-user-id" ? userId : undefined) } as unknown as Request
	const res = {
		locals: accountId ? { accountId } : {},
		setHeader: (k: string, v: string) => { headers[k] = v },
		status(code: number) { status = code; return this },
		json() { return this }
	} as unknown as Response
	let passed = false
	limiter(req, res, (() => { passed = true }) as NextFunction)
	return { passed, status, headers }
}

describe("rateLimit", () => {
	test("an account gets exactly its limit", () => {
		const limiter = rateLimit({ name: "t-account", limit: 2, windowSeconds: 60 })
		const results = [1, 2, 3].map(() => call(limiter, { ip: "1.1.1.1", accountId: "acc_1" }).passed)
		expect(results).toEqual([true, true, false])
	})

	test("a new x-user-id on every request no longer resets the budget", () => {
		const limiter = rateLimit({ name: "t-rotate", limit: 2, windowSeconds: 60 })
		// IP cap is limit * 3 = 6.
		const results = Array.from({ length: 8 }, (_, i) => call(limiter, { ip: "2.2.2.2", userId: `u${i}` }).passed)
		expect(results).toEqual([true, true, true, true, true, true, false, false])
	})

	test("people behind one IP keep separate user budgets up to the IP cap", () => {
		const limiter = rateLimit({ name: "t-nat", limit: 2, windowSeconds: 60 })
		expect(call(limiter, { ip: "3.3.3.3", userId: "a" }).passed).toBe(true)
		expect(call(limiter, { ip: "3.3.3.3", userId: "a" }).passed).toBe(true)
		expect(call(limiter, { ip: "3.3.3.3", userId: "a" }).passed).toBe(false)
		expect(call(limiter, { ip: "3.3.3.3", userId: "b" }).passed).toBe(true)
	})

	test("a refused request does not spend the other bucket", () => {
		const limiter = rateLimit({ name: "t-nospend", limit: 1, windowSeconds: 60 })
		call(limiter, { ip: "4.4.4.4", userId: "a" })
		for (let i = 0; i < 5; i++) call(limiter, { ip: "4.4.4.4", userId: "a" })
		// IP cap is 3; only one was counted, so two more ids still fit.
		expect(call(limiter, { ip: "4.4.4.4", userId: "b" }).passed).toBe(true)
		expect(call(limiter, { ip: "4.4.4.4", userId: "c" }).passed).toBe(true)
		expect(call(limiter, { ip: "4.4.4.4", userId: "d" }).passed).toBe(false)
	})

	test("429 carries Retry-After", () => {
		const limiter = rateLimit({ name: "t-retry", limit: 1, windowSeconds: 30 })
		call(limiter, { ip: "5.5.5.5" })
		const refused = call(limiter, { ip: "5.5.5.5" })
		expect(refused.status).toBe(429)
		expect(Number(refused.headers["Retry-After"])).toBeGreaterThan(0)
	})
})
