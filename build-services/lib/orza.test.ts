import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { GLOBAL_CSS, ORZA, ORZA_CSS_FILE, ORZA_CSS_MARKER, componentToolSet, getComponent, namespaceOrza, orzaCss, orzaTokens, releaseComponentState } from "./components.ts"
import { writeFoundation } from "./foundation.ts"
import { testPlan } from "./plan.fixture.ts"

let project = ""
const read = (file: string) => fs.readFile(path.join(project, file), "utf-8")

beforeEach(async () => {
	project = await fs.mkdtemp(path.join(os.tmpdir(), "rwaft-orza-"))
	await fs.writeFile(path.join(project, "package.json"), JSON.stringify({ name: "p", private: true, type: "module", dependencies: { react: "^19.1.0", "lucide-react": "^1.60.0" } }, null, 2))
	await writeFoundation(project, testPlan())
})

afterEach(async () => {
	releaseComponentState(project)
	await fs.rm(project, { recursive: true, force: true })
})

describe("orza's names never meet the site's", () => {
	test("theme variables and colour classes move to orza-*, nothing else does", async () => {
		const tokens = await orzaTokens()
		const source = `cn("bg-primary text-on-primary hover:text-primary border-border-strong ring-border md:aria-[current=page]:after:bg-sail bg-info/12 outline-flare", "text-label-md shadow-raised rounded-md")
const ink = getComputedStyle(el).getPropertyValue("--primary")
style={{ boxShadow: "0 1px 0 var(--border)" }}
<Beacon status="success" />`
		expect(namespaceOrza(source, tokens)).toBe(`cn("bg-orza-primary text-orza-on-primary hover:text-orza-primary border-orza-border-strong ring-orza-border md:aria-[current=page]:after:bg-orza-sail bg-orza-info/12 outline-orza-flare", "text-label-md shadow-raised rounded-md")
const ink = getComputedStyle(el).getPropertyValue("--orza-primary")
style={{ boxShadow: "0 1px 0 var(--orza-border)" }}
<Beacon status="success" />`)
	})

	test("orza.css draws orza's colours from the site's palette and keeps the site's radius and fonts", async () => {
		const css = await orzaCss("light")
		expect(css).toContain("--orza-primary: var(--color-foreground, #09090b);")
		expect(css).toContain("--orza-sail: var(--color-primary, #ff5417);")
		expect(css).toContain("--orza-secondary: var(--color-muted-foreground, #52525b);")
		expect(css).toContain("--color-orza-primary: var(--orza-primary);")
		expect(css).toContain("--shadow-hairline: 0 0 0 1px var(--orza-border);")
		expect(css).toContain("@keyframes orza-enter")
		expect(css).toContain("--font-display: var(--font-heading")
		expect(css).not.toMatch(/--radius-|Instrument Serif|Geist|--font-sans/)
		// Nothing outside orza's own names: the site's tokens are only read, never defined.
		expect(css).not.toMatch(/^\s*--color-(primary|background|border|secondary)\s*:/m)
		// A dark site's own colours fill .dark too.
		expect(await orzaCss("dark")).toContain(".dark {\n\t--orza-background: var(--color-background, #050505);")
	})

	test("get_component copies orza's files renamed, adds the theme once, and keeps the site's CSS lines", async () => {
		const original = await read(GLOBAL_CSS)
		const { result, cssFiles } = await getComponent(project, { name: "button" }, { registry: ORZA })
		expect(result.written).toContain("src/components/orza/button.tsx")
		expect(result.written).toContain("src/lib/orza-utils.ts")
		expect(result.written).toContain("src/components/orza/quicksilver.tsx")
		expect(result.import).toBe(`import { Button, Spinner, buttonVariants } from "../components/orza/button"`)
		expect(result.variants.Button?.variant).toEqual(["primary", "secondary", "ghost", "flare", "danger"])
		expect(result.notes).toContain("orza's theme was added")
		const button = await read("src/components/orza/button.tsx")
		expect(button).toContain("bg-orza-primary text-orza-on-primary")
		expect(button).not.toMatch(/(?<![\w-])(bg|text)-primary\b/)
		expect(button).toContain(`from "../../lib/orza-utils"`)
		expect(cssFiles).toEqual([ORZA_CSS_FILE, GLOBAL_CSS])

		await getComponent(project, { name: "dialog" }, { registry: ORZA })
		const css = await read(GLOBAL_CSS)
		expect(css.split(ORZA_CSS_MARKER).length - 1).toBe(1)
		expect(css.replace(`${ORZA_CSS_MARKER}\n@import "./components/orza/orza.css";\n`, "")).toBe(original)
		expect(await read(ORZA_CSS_FILE)).toContain("--orza-primary: var(--color-foreground")
		// The shaders read the renamed tokens at runtime too.
		expect(await read("src/lib/orza-gl.ts")).not.toContain(`"--primary"`)
	})

	test("the tool set offers orza's list, not shadcn's", async () => {
		const tools = componentToolSet(project, undefined, ORZA)
		const names = (JSON.parse(await tools.run("list_components", {})) as Array<{ name: string }>).map((item) => item.name)
		expect(names).toContain("segmented")
		expect(names).not.toContain("navbar")
		expect(names).not.toContain("calendar")
		expect(JSON.parse(await tools.run("get_component", { name: "tabs" })).import).toContain(`"../components/orza/tabs"`)
	})
})
