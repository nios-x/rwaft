import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

// The key is read when photos.ts loads, so it is set before the import.
process.env.PEXELS_API_KEY ||= "test-key"
const { resolvePhotos, photosEnabled } = await import("./photos.ts")

const realFetch = globalThis.fetch
let dir = ""

afterEach(async () => {
	globalThis.fetch = realFetch
	if (dir) await fs.rm(dir, { recursive: true, force: true })
	dir = ""
})

async function minimalSite(page: string) {
	dir = await fs.mkdtemp(path.join(os.tmpdir(), "rwaft-photos-"))
	await fs.mkdir(path.join(dir, "src/pages"), { recursive: true })
	await fs.writeFile(path.join(dir, "design.json"), "{}")
	await fs.writeFile(path.join(dir, "src/design.ts"), `export const site = {\n\t"photoCredit": false\n} as const\n`)
	await fs.writeFile(path.join(dir, "src/pages/Home.tsx"), page)
}

describe.skipIf(!photosEnabled)("Minimalist photos, searched by the item's name", () => {
	test("each photo() name gets its own match; a name with no match is left out for the icon", async () => {
		const asked: string[] = []
		globalThis.fetch = (async (input: string | URL | Request) => {
			const query = new URL(String(input)).searchParams.get("query")!
			asked.push(query)
			const photos = query === "stoneware teapot" ? [{ id: 1, src: { original: "https://images.pexels.com/photos/1/teapot.jpg" } }] : []
			return new Response(JSON.stringify({ photos }), { status: 200 })
		}) as typeof fetch
		await minimalSite(`const a = photo("Stoneware teapot")\nconst b = photo('linen table lamp')\nconst c = photo(\`\${x}\`)\nconst d = "https://picsum.photos/seed/x/10/10"\n`)

		expect(await resolvePhotos(dir)).toBe(1)
		expect(asked.sort()).toEqual(["linen table lamp", "stoneware teapot"])
		const index = await fs.readFile(path.join(dir, "src/lib/photo-index.ts"), "utf-8")
		expect(index).toContain(`"stoneware teapot": "https://images.pexels.com/photos/1/teapot.jpg?auto=compress&cs=tinysrgb&w=1200"`)
		expect(index).not.toContain("lamp")
		expect(await fs.readFile(path.join(dir, "src/design.ts"), "utf-8")).toContain(`"photoCredit": true`)
	})

	test("nothing matched: an empty index, and no credit", async () => {
		globalThis.fetch = (async () => new Response(JSON.stringify({ photos: [] }), { status: 200 })) as unknown as typeof fetch
		await minimalSite(`const a = photo("oak stool")\n`)
		expect(await resolvePhotos(dir)).toBe(0)
		expect(await fs.readFile(path.join(dir, "src/lib/photo-index.ts"), "utf-8")).toContain("PHOTOS: Record<string, string> = {}")
		expect(await fs.readFile(path.join(dir, "src/design.ts"), "utf-8")).toContain(`"photoCredit": false`)
	})
})
