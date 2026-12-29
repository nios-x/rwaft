import { afterAll, beforeAll, expect, test } from "bun:test"

/** A provider whose first model never answers and whose others do at once. */
const asked: string[] = []
let server: ReturnType<typeof Bun.serve>
const before = { ...process.env }

beforeAll(() => {
	server = Bun.serve({
		port: 0,
		idleTimeout: 30,
		async fetch(request) {
			const { model } = await request.json() as { model: string }
			asked.push(model)
			if (model === "slow-model") await new Promise((resolve) => request.signal.addEventListener("abort", resolve))
			return Response.json({ id: "1", object: "chat.completion", created: 1, model, choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: `from ${model}` } }] })
		}
	})
	Object.assign(process.env, { GEMINI_BASE_URL: `http://127.0.0.1:${server.port}/`, AI_MODEL: "slow-model", GEMINI_API_KEY: "a", GEMINI_API_KEY1: "b", GEMINI_API_KEY2: "c" })
})
afterAll(() => {
	server.stop(true)
	for (const name of ["GEMINI_BASE_URL", "AI_MODEL", "GEMINI_API_KEY", "GEMINI_API_KEY1", "GEMINI_API_KEY2"]) {
		if (before[name] === undefined) delete process.env[name]
		else process.env[name] = before[name]
	}
})

test("a model that doesn't answer costs one timeout, and later calls don't pay it again", async () => {
	const { complete } = await import("./ai.ts")
	const ask = () => complete({ system: "s", user: "u", label: "test", timeoutMs: 150 })
	expect(await ask()).not.toContain("slow-model")
	expect(asked.filter((model) => model === "slow-model")).toHaveLength(1)
	await ask()
	await ask()
	expect(asked.filter((model) => model === "slow-model")).toHaveLength(1)
	expect(asked).toHaveLength(4)
})
