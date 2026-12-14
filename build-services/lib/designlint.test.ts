import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { blankComments, lintProject, lintSource, navFindings } from "./designlint.ts"

const rules = (file: string, source: string) => lintSource(file, source).map((finding) => finding.rule)

describe("the design lint", () => {
	test("each rule in the spec's table fires on what it names", () => {
		expect(rules("src/pages/A.tsx", `<div className="bg-[#0d1117] text-[#00ffcc]" />`)).toEqual(["raw-colour", "raw-colour", "arbitrary-value", "arbitrary-value"])
		expect(rules("src/pages/A.tsx", `const s = { color: "rgb(0, 255, 204)", background: "oklch(0.5 0.2 20)" }`)).toEqual(["raw-colour", "raw-colour"])
		expect(rules("src/pages/A.tsx", `<h1 className="text-[64px]">x</h1>`)).toEqual(["arbitrary-font-size"])
		expect(rules("src/pages/A.tsx", `<p style={{ fontFamily: "Inter" }} className="font-['Lora']">x</p>`)).toEqual(["font-override", "font-override"])
		expect(rules("src/index2.css", `@import url("https://fonts.googleapis.com/css2?family=Space+Grotesk");`)).toEqual(["font-override", "banned-font"])
		expect(rules("src/pages/A.tsx", `<h1 className="bg-clip-text drop-shadow-lg shadow-2xl">x</h1>`)).toEqual(["gradient-glow", "gradient-glow", "gradient-glow"])
		expect(rules("src/pages/A.tsx", `<div className="rounded-xl backdrop-blur bg-card/40" />`)).toEqual(["gradient-glow"])
		expect(rules("src/pages/A.tsx", `<img src="https://picsum.photos/seed/cup/800/600" alt="" />`)).toEqual(["random-image"])
		expect(rules("src/pages/A.tsx", `<h2>Fresh bread 🥖</h2>`)).toEqual(["emoji"])
		expect(rules("src/pages/A.tsx", `const features = [{ title: "Seamless sync", body: "Crafted for teams" }]`)).toEqual(["banned-copy", "banned-copy"])
	})

	test("what the rules do not mean stays quiet", () => {
		const fine = `import { Link } from "react-router-dom"
// A comment with #fff and rgb( in it.
export default function A() {
	return (
		<header className="sticky top-0 backdrop-blur bg-background/95">
			<a href="#add">Add</a>
			<Link to="#faded">Faded</Link>
			<p>Order #1042 · Table #12 · Room #101</p>
			<div className="aspect-[4/3] min-h-[70dvh] grid-cols-[1fr_2fr] shadow-sm" />
			<p className="text-muted-foreground">Fonts are a delight</p>
		</header>
	)
}
`
		expect(lintSource("src/pages/A.tsx", fine)).toEqual([])
	})

	test("locked files are never checked, and a line can opt out", () => {
		expect(lintSource("src/index.css", `:root { --background: oklch(1 0 0); }`)).toEqual([])
		expect(lintSource("src/components/ui/button.tsx", `"#fff"`)).toEqual([])
		expect(lintSource("src/components/blocks/hero-centered.tsx", `"#fff"`)).toEqual([])
		const canvas = `// design-lint-ignore raw-colour\nctx.fillStyle = "#22c55e"\nctx.strokeStyle = "#fff" // design-lint-ignore raw-colour\nctx.fillStyle = "#000"\n`
		expect(lintSource("src/components/Game/board.ts", canvas).map((finding) => finding.line)).toEqual([4])
	})

	test("findings carry the line, the match and a suggestion", () => {
		const [finding] = lintSource("src/pages/A.tsx", `export default function A() {\n\treturn <p className="text-[#ff0055]">x</p>\n}\n`)
		expect(finding).toMatchObject({ file: "src/pages/A.tsx", line: 2, rule: "raw-colour", level: "error", match: "#ff0055" })
		expect(finding!.suggestion).toContain("token class")
	})

	test("comments are blanked with positions kept", () => {
		const source = `a // b #fff\n/* c\n#000 */ d "http://x"`
		const blanked = blankComments(source)
		expect(blanked.length).toBe(source.length)
		expect(blanked).not.toContain("#fff")
		expect(blanked).not.toContain("#000")
		expect(blanked).toContain(`"http://x"`)
	})

	test("navigation labels that are internal page names are a warning", () => {
		const design = `export const site = {\n\t"pages": [\n\t\t{ "name": "Home", "path": "/", "nav": "Home" },\n\t\t{ "name": "Product Detail", "path": "/p", "nav": "Product Detail" },\n\t\t{ "name": "Checkout", "path": "/c", "nav": "Checkout" }\n\t]\n} as const`
		expect(navFindings(design.replace(/\{ "name"/g, `{"name"`).replace(/", "/g, `", "`)).map((finding) => finding.match)).toEqual(["Product Detail", "Checkout"])
	})

	let dir = ""
	afterEach(async () => {
		if (dir) await fs.rm(dir, { recursive: true, force: true })
		dir = ""
	})

	test("lintProject reads src/, design.json and the navigation, and counts errors and warnings", async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), "rwaft-lint-"))
		await fs.mkdir(path.join(dir, "src/pages"), { recursive: true })
		await fs.mkdir(path.join(dir, "src/components/blocks"), { recursive: true })
		await fs.writeFile(path.join(dir, "design.json"), JSON.stringify({ mode: "light", brand: { hue: 400, use: "accent" }, density: "comfortable", blocks: ["hero-centered", "nope"] }))
		await fs.writeFile(path.join(dir, "src/pages/Home.tsx"), `export default function Home() {\n\treturn <h1 className="text-[#111]">Seamless</h1>\n}\n`)
		await fs.writeFile(path.join(dir, "src/components/blocks/faq.tsx"), `"#fff"`)
		await fs.writeFile(path.join(dir, "src/design.ts"), `export const site = { "pages": [{ "name": "Checkout", "path": "/c", "nav": "Checkout" }] } as const`)
		const report = await lintProject(dir)
		expect(report.findings.map((finding) => `${finding.file}:${finding.rule}`).sort()).toEqual([
			"design.json:design-json", "design.json:design-json",
			"src/design.ts:nav-page-name",
			"src/pages/Home.tsx:arbitrary-value", "src/pages/Home.tsx:banned-copy", "src/pages/Home.tsx:raw-colour",
		])
		expect(report.errors).toBe(4)
		expect(report.warnings).toBe(2)
	})
})
