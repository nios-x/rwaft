import { describe, expect, test } from "bun:test"
import { mkdtemp, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { childEnv } from "./childenv.ts"
import { run } from "./run.ts"

const SECRETS = {
	DATABASE_URL: "postgres://u:hunter2@db/x", REDIS_URL: "redis://:hunter2@r", CLOUDINARY_API_SECRET: "hunter2", CLOUDINARY_URL: "cloudinary://hunter2",
	GEMINI_API_KEY: "hunter2", GEMINI_API_KEY1: "hunter2", AI_FALLBACK_API_KEY: "hunter2", PEXELS_API_KEY: "hunter2",
	GITHUB_CLIENT_SECRET: "hunter2", GITHUB_TOKEN_KEY: "hunter2", ADMIN_PASSWORD: "hunter2", "npm_config_//registry.npmjs.org/:_authToken": "hunter2"
}

describe("what a build can see", () => {
	test("ordinary variables pass, everything else stays behind", () => {
		const env = childEnv({ npm_config_include: "dev" }, { ...SECRETS, PATH: "/bin", HOME: "/home/bun", LC_ALL: "C", npm_config_cache: "/c", SOMETHING_NEW: "x", Path: "C:\\bin", SystemRoot: "C:\\Windows" })
		expect(env).toEqual({ PATH: "/bin", HOME: "/home/bun", LC_ALL: "C", npm_config_cache: "/c", npm_config_include: "dev", Path: "C:\\bin", SystemRoot: "C:\\Windows" })
	})

	test("a build script that prints its environment prints no secret", async () => {
		const before = { ...process.env }
		Object.assign(process.env, SECRETS)
		try {
			const dir = await mkdtemp(path.join(os.tmpdir(), "rwaft-env-"))
			await writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "x", version: "1.0.0", scripts: { build: "node -e \"console.log(JSON.stringify(process.env))\"" } }))
			const { output } = await run("npm run build", { cwd: dir })
			expect(output).toContain("npm_lifecycle_event")
			expect(output).not.toContain("hunter2")
			for (const name of Object.keys(SECRETS)) expect(output).not.toContain(name)
		} finally {
			for (const name of Object.keys(SECRETS)) if (!(name in before)) delete process.env[name]
			Object.assign(process.env, before)
		}
	})
})
