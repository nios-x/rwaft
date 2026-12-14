import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { stripBannedFonts, withoutBannedFonts } from "./fonts.ts"
import { FONTS } from "./plan.ts"

describe("Instrument Serif never reaches a build", () => {
	test("the planner cannot pick it", () => {
		expect(Object.keys(FONTS)).not.toContain("Instrument Serif")
	})

	test("it leaves the other families of a Google Fonts request", () => {
		const css = `@import url("https://fonts.googleapis.com/css2?family=Inter:wght@400;700&family=Instrument+Serif:ital@0;1&display=swap");`
		expect(withoutBannedFonts(css)).toBe(`@import url("https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap");`)
		const first = `<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif&family=Lora:wght@400;700&display=swap" rel="stylesheet" />`
		expect(withoutBannedFonts(first)).toBe(`<link href="https://fonts.googleapis.com/css2?family=Lora:wght@400;700&display=swap" rel="stylesheet" />`)
		const last = `@import url("https://fonts.googleapis.com/css2?family=Lora&family=Instrument+Serif");`
		expect(withoutBannedFonts(last)).toBe(`@import url("https://fonts.googleapis.com/css2?family=Lora");`)
	})

	test("a request left with no family goes entirely", () => {
		const css = `@import url("https://fonts.googleapis.com/css2?family=Instrument+Serif:wght@400&display=swap");\n@import "tailwindcss";\n`
		expect(withoutBannedFonts(css)).toBe(`@import "tailwindcss";\n`)
		const html = `  <head>\n    <link href="https://fonts.googleapis.com/css2?family=Instrument+Serif&display=swap" rel="stylesheet" />\n    <title>x</title>\n`
		expect(withoutBannedFonts(html)).toBe(`  <head>\n    <title>x</title>\n`)
	})

	test("stacks, inline styles and Tailwind values name a system serif instead, without breaking the syntax", () => {
		expect(withoutBannedFonts(`--font-heading: "Instrument Serif", ui-serif, Georgia, serif;`)).toBe(`--font-heading: "Georgia", ui-serif, Georgia, serif;`)
		expect(withoutBannedFonts(`<h1 style={{ fontFamily: "Instrument Serif" }}>`)).toBe(`<h1 style={{ fontFamily: "Georgia" }}>`)
		expect(withoutBannedFonts(`className="font-['Instrument_Serif'] text-5xl"`)).toBe(`className="font-['Georgia'] text-5xl"`)
		expect(withoutBannedFonts(`import "@fontsource/instrument-serif/400.css"\nimport App from "./App"\n`)).toBe(`import App from "./App"\n`)
	})

	test("a file without it is returned as it was", () => {
		const css = `@import url("https://fonts.googleapis.com/css2?family=Fraunces:wght@400;600;700&family=Inter:wght@400;500;600;700&display=swap");\n`
		expect(withoutBannedFonts(css)).toBe(css)
	})

	let dir = ""
	afterEach(async () => {
		if (dir) await fs.rm(dir, { recursive: true, force: true })
		dir = ""
	})

	test("stripBannedFonts cleans index.html and src/, and nothing else", async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), "rwaft-fonts-"))
		await fs.mkdir(path.join(dir, "src/pages"), { recursive: true })
		await fs.writeFile(path.join(dir, "index.html"), `<title>x</title>\n`)
		await fs.writeFile(path.join(dir, "src/index.css"), `@import url("https://fonts.googleapis.com/css2?family=Lora&family=Instrument+Serif&display=swap");\n`)
		await fs.writeFile(path.join(dir, "src/pages/Home.tsx"), `export default function Home() { return <p style={{ fontFamily: "'Instrument Serif', serif" }} /> }\n`)
		await fs.writeFile(path.join(dir, "notes.md"), `Instrument Serif\n`)
		expect((await stripBannedFonts(dir)).sort()).toEqual(["src/index.css", "src/pages/Home.tsx"])
		expect(await fs.readFile(path.join(dir, "src/index.css"), "utf-8")).toBe(`@import url("https://fonts.googleapis.com/css2?family=Lora&display=swap");\n`)
		expect(await fs.readFile(path.join(dir, "src/pages/Home.tsx"), "utf-8")).toContain(`fontFamily: "'Georgia', serif"`)
		expect(await fs.readFile(path.join(dir, "notes.md"), "utf-8")).toBe(`Instrument Serif\n`)
	})
})
