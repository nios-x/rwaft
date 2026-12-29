import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { promises as fs } from "node:fs"
import os from "node:os"
import path from "node:path"
import { startPolishClock, timeForPolish } from "./polish.ts"

/** A provider that answers for Quick.tsx at once and never for any other file. */
const asked: string[] = []
let server: ReturnType<typeof Bun.serve>
let projectDir: string
const names = ["GEMINI_BASE_URL", "GEMINI_API_KEY", "GEMINI_API_KEY1", "POLISH_LIMIT_MS"]
const before = Object.fromEntries(names.map((name) => [name, process.env[name]]))

const page = (name: string, colour: string) => `export function ${name}() {\n\treturn <div ${colour}>${name}</div>\n}\n`
const RAW = 'style={{ color: "#ff0000" }}'
const TOKEN = 'className="text-foreground"'

beforeAll(async () => {
	projectDir = await fs.mkdtemp(path.join(os.tmpdir(), "polish-"))
	await fs.mkdir(path.join(projectDir, "src/components"), { recursive: true })
	server = Bun.serve({
		port: 0,
		idleTimeout: 30,
		async fetch(request) {
			const { model, messages } = await request.json() as { model: string; messages: { content: string }[] }
			const file = /The file (\S+) has a problem/.exec(messages[1]!.content)?.[1] ?? ""
			asked.push(file)
			if (!file.endsWith("Quick.tsx")) await new Promise((resolve) => request.signal.addEventListener("abort", resolve))
			const content = `<file path="${file}">\n${page("Quick", TOKEN)}</file>`
			return Response.json({ id: "1", object: "chat.completion", created: 1, model, choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }] })
		}
	})
	Object.assign(process.env, { GEMINI_BASE_URL: `http://127.0.0.1:${server.port}/`, GEMINI_API_KEY: "a", GEMINI_API_KEY1: "b", POLISH_LIMIT_MS: "400" })
})
beforeEach(() => { asked.length = 0 })
afterAll(async () => {
	server.stop(true)
	await fs.rm(projectDir, { recursive: true, force: true })
	for (const name of names) {
		if (before[name] === undefined) delete process.env[name]
		else process.env[name] = before[name]
	}
})

test("a round of design fixes ends at its limit, keeps what finished, and is the job's last", async () => {
	const { fixDesignLint } = await import("./pages.ts")
	const quick = path.join(projectDir, "src/components/Quick.tsx")
	const stuck = path.join(projectDir, "src/components/Stuck.tsx")
	await fs.writeFile(quick, page("Quick", RAW))
	await fs.writeFile(stuck, page("Stuck", RAW))

	await (async () => {
		startPolishClock()
		const started = Date.now()
		const left = await fixDesignLint(projectDir, undefined, "a page", "rules", ["src/components/Quick.tsx", "src/components/Stuck.tsx"], "brief")
		const took = Date.now() - started

		expect(took).toBeGreaterThanOrEqual(350)
		expect(took).toBeLessThan(2_000)
		expect(await fs.readFile(quick, "utf-8")).toContain("text-foreground")
		expect(await fs.readFile(stuck, "utf-8")).toBe(page("Stuck", RAW))
		expect(left).toBe(1)
		// One request each: no second key, no second model, no second round.
		expect(asked.sort()).toEqual(["src/components/Quick.tsx", "src/components/Stuck.tsx"])
		expect(timeForPolish()).toBe(false)
	})()
})

test("fixes that arrive in time don't end the job's extras", async () => {
	const { fixDesignLint } = await import("./pages.ts")
	await fs.writeFile(path.join(projectDir, "src/components/Quick.tsx"), page("Quick", RAW))
	await (async () => {
		startPolishClock()
		expect(await fixDesignLint(projectDir, undefined, "a page", "rules", ["src/components/Quick.tsx"], "brief")).toBe(0)
		expect(timeForPolish()).toBe(true)
	})()
})
