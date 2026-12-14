import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import {
	DEFAULT_DESIGN,
	THEME_SCRIPT,
	brandValues,
	coerceDesign,
	designProblems,
	minimalIndexCss,
	readDesign,
	withThemeDefault,
	writeMinimalTheme,
} from "./minimal.ts"

const valid = { mode: "light", brand: { hue: 262, use: "accent" }, density: "comfortable", blocks: ["hero-centered", "faq"] }

describe("design.json", () => {
	test("a valid design has no problems", () => {
		expect(designProblems(valid, ["hero-centered", "faq"])).toEqual([])
		expect(designProblems({ ...valid, brand: { hue: null, use: "none" } })).toEqual([])
	})

	test("each invalid field is named", () => {
		const problems = designProblems({ mode: "sepia", brand: { hue: 400, use: "everywhere" }, density: "airy", blocks: ["hero-centered", "nope"] }, ["hero-centered"])
		expect(problems.join("\n")).toContain("mode must be one of light, dark, system")
		expect(problems.join("\n")).toContain("brand.hue must be a number from 0 to 360")
		expect(problems.join("\n")).toContain("brand.use must be one of none, accent, primary")
		expect(problems.join("\n")).toContain("density must be one of compact, comfortable")
		expect(problems.join("\n")).toContain("blocks not in the registry: nope")
		expect(designProblems([])).toEqual(["design.json must be a JSON object"])
	})

	test("coercion keeps what is valid and falls back for the rest", () => {
		expect(coerceDesign({ mode: "dark", brand: { hue: 145.6, use: "primary" }, density: "compact", blocks: ["faq", "faq", "nope", 3] }, ["faq"]))
			.toEqual({ mode: "dark", brand: { hue: 146, use: "primary" }, density: "compact", blocks: ["faq"] })
		expect(coerceDesign(null)).toEqual(DEFAULT_DESIGN)
		// No hue, no brand use.
		expect(coerceDesign({ brand: { hue: null, use: "primary" } }).brand).toEqual({ hue: null, use: "none" })
		// A hue without a valid use is an accent.
		expect(coerceDesign({ brand: { hue: 20 } }).brand).toEqual({ hue: 20, use: "accent" })
	})
})

describe("the locked CSS", () => {
	test("the brand is the only thing a design changes, besides what its use adds", () => {
		const neutral = minimalIndexCss(DEFAULT_DESIGN)
		const violet = minimalIndexCss({ ...DEFAULT_DESIGN, brand: { hue: 262, use: "accent" } })
		expect(violet).toContain("--brand: oklch(0.55 0.2 262);")
		expect(violet).toContain("--brand: oklch(0.7 0.17 262);")
		expect(violet).toContain("--ring: var(--brand);")
		expect(violet).not.toContain("--primary: var(--brand);")
		const primary = minimalIndexCss({ ...DEFAULT_DESIGN, brand: { hue: 262, use: "primary" } })
		expect(primary).toContain("--primary: var(--brand);")
		// Without a hue the brand is the neutral primary.
		expect(neutral).toContain(`--brand: ${brandValues(null).light};`)
		expect(neutral).not.toContain("--ring: var(--brand);")
	})

	test("Geist from fontsource, no Google Fonts, no other family", () => {
		const css = minimalIndexCss(DEFAULT_DESIGN)
		expect(css).toContain(`@import "@fontsource-variable/geist";`)
		expect(css).toContain(`@import "@fontsource-variable/geist-mono";`)
		expect(css).not.toContain("googleapis")
		const families = [...css.matchAll(/--font-(sans|mono):\s*([^;]+);/g)].map((match) => match[2]!)
		for (const stack of families) expect(stack).toMatch(/^"Geist/)
	})

	test("every token reaches Tailwind, light and dark define the same variables", () => {
		const css = minimalIndexCss({ ...DEFAULT_DESIGN, brand: { hue: 30, use: "primary" } })
		const block = (selector: string) => css.slice(css.indexOf(`${selector} {`), css.indexOf("}", css.indexOf(`${selector} {`)))
		const names = (text: string) => [...text.matchAll(/^\s*(--[\w-]+):/gm)].map((match) => match[1]!).sort()
		const light = names(block(":root"))
		const dark = names(block(".dark"))
		expect(dark).toEqual(light.filter((name) => name !== "--radius"))
		for (const name of light.filter((entry) => entry !== "--radius")) expect(css).toContain(`--color-${name.slice(2)}: var(${name});`)
		expect(css).toContain("@utility bg-grid")
		expect(css).toContain("@custom-variant dark")
	})
})

describe("index.html", () => {
	const html = `<!doctype html>\n<html lang="en">\n  <head>\n    <title>x</title>\n  </head>\n</html>\n`

	test("the default mode is set once and kept in step", () => {
		const once = withThemeDefault(html, "dark")
		expect(once).toContain(`<html lang="en" data-theme-default="dark">`)
		expect(once.split(THEME_SCRIPT).length - 1).toBe(1)
		const again = withThemeDefault(once, "system")
		expect(again).toContain(`data-theme-default="system"`)
		expect(again.split(THEME_SCRIPT).length - 1).toBe(1)
		expect(withThemeDefault(again, "system")).toBe(again)
	})
})

describe("writeMinimalTheme", () => {
	let dir = ""
	afterEach(async () => {
		if (dir) await fs.rm(dir, { recursive: true, force: true })
		dir = ""
	})

	test("rewrites the locked files from design.json, undoing an edit", async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), "rwaft-minimal-"))
		await fs.writeFile(path.join(dir, "design.json"), JSON.stringify({ ...valid, mode: "dark" }))
		await fs.writeFile(path.join(dir, "index.html"), html())
		await fs.mkdir(path.join(dir, "src"))
		await fs.writeFile(path.join(dir, "src/index.css"), `@import url("https://fonts.googleapis.com/css2?family=Lora");\n`)
		const design = await writeMinimalTheme(dir)
		expect(design.mode).toBe("dark")
		const css = await fs.readFile(path.join(dir, "src/index.css"), "utf-8")
		expect(css).not.toContain("Lora")
		expect(css).toContain("oklch(0.55 0.2 262)")
		expect(await fs.readFile(path.join(dir, "src/styles/shadcn.css"), "utf-8")).toContain("@custom-variant data-open")
		expect(await fs.readFile(path.join(dir, "index.html"), "utf-8")).toContain(`data-theme-default="dark"`)
		expect((await readDesign(dir))?.problems).toEqual([])
	})

	function html() {
		return `<!doctype html>\n<html lang="en">\n  <head>\n  </head>\n  <body></body>\n</html>\n`
	}
})
