import { describe, expect, test } from "bun:test"
import { createLimiter } from "./jobslot.ts"
import { isHeavyCommand } from "./run.ts"

/** A task that runs until told to stop, recording when it starts. */
const held = (log: string[], name: string) => {
	let finish = () => { }
	const done = new Promise<void>((resolve) => { finish = resolve })
	return { task: async () => { log.push(name); await done }, finish }
}
const settle = () => Bun.sleep(1)

describe("job and build slots", () => {
	test("runs up to the limit, in order, and hands each slot on", async () => {
		const { run, stats } = createLimiter(2)
		const log: string[] = []
		const [a, b, c, d] = ["a", "b", "c", "d"].map((name) => held(log, name)) as [ReturnType<typeof held>, ReturnType<typeof held>, ReturnType<typeof held>, ReturnType<typeof held>]
		const waited: string[] = []
		const all = [a, b, c, d].map((item, index) => run(item.task, { onWait: () => waited.push("abcd"[index]!) }))
		await settle()
		expect(log).toEqual(["a", "b"])
		expect(waited).toEqual(["c", "d"])
		expect(stats()).toEqual({ active: 2, queued: 2, limit: 2 })
		b.finish()
		await settle()
		expect(log).toEqual(["a", "b", "c"])
		a.finish(); c.finish(); d.finish()
		await Promise.all(all)
		expect(stats()).toEqual({ active: 0, queued: 0, limit: 2 })
	})

	test("a newcomer can't slip in while a slot is being handed on", async () => {
		const { run, stats } = createLimiter(1)
		const log: string[] = []
		const [a, b, c] = [held(log, "a"), held(log, "b"), held(log, "c")]
		const first = run(a.task)
		const second = run(b.task)
		a.finish()
		await first
		const third = run(c.task)
		expect(stats().active).toBe(1)
		await settle()
		expect(log).toEqual(["a", "b"])
		b.finish(); c.finish()
		await Promise.all([second, third])
		expect(log).toEqual(["a", "b", "c"])
	})

	test("a job that must run alone waits for everyone, and everyone waits for it", async () => {
		const { run } = createLimiter(3)
		const log: string[] = []
		const [a, b, repo, d] = [held(log, "a"), held(log, "b"), held(log, "repo"), held(log, "d")]
		const all = [run(a.task), run(b.task), run(repo.task, { size: 3 }), run(d.task)]
		await settle()
		expect(log).toEqual(["a", "b"])
		a.finish()
		await settle()
		expect(log).toEqual(["a", "b"])
		b.finish()
		await settle()
		expect(log).toEqual(["a", "b", "repo"])
		repo.finish()
		await settle()
		expect(log).toEqual(["a", "b", "repo", "d"])
		d.finish()
		await Promise.all(all)
	})

	test("a failure frees its slot", async () => {
		const { run, stats } = createLimiter(1)
		await expect(run(async () => { throw new Error("no") })).rejects.toThrow("no")
		expect(await run(async () => "next")).toBe("next")
		expect(stats().active).toBe(0)
	})

	test("installs and bundlers take a turn; cloning and reading don't", () => {
		for (const command of ["npm install --x", "npm run build -- --base=/", "npx --no-install tsc --noEmit", "cd app && npm ci", "vite build"]) expect(isHeavyCommand(command)).toBe(true)
		for (const command of ["git clone --depth 1 https://github.com/nios-x/vite-template \"/tmp/x\"", "ls src", "cat npm-notes.md", "node -e 1"]) expect(isHeavyCommand(command)).toBe(false)
	})
})
