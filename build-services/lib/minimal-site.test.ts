import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { blockNames } from "./blocks.ts"
import { releaseComponentState } from "./components.ts"
import { readDesign } from "./minimal.ts"
import { CUSTOM, coerceMinimalPlan, layoutModule, minimalPageBrief, minimalPageSystemPrompt, writeMinimalFoundation } from "./minimal-site.ts"
import { syntaxProblem } from "./pages.ts"
import { STORE_ANSWER } from "./minimal.fixture.ts"

describe("the Minimalist plan", () => {
	test("keeps what is valid and drops what the rules forbid", async () => {
		const plan = coerceMinimalPlan(STORE_ANSWER, "a pottery shop", await blockNames())
		const home = plan.pages[0]!
		expect(home.blocks!.map((block) => block.block)).toEqual(["hero-split-preview", "product-grid", "faq"])
		expect(home.sections[0]).toBe("hero-split-preview: The teapot of the week, with its price")
		// "Product Detail" is an internal name: the page leaves the navigation.
		expect(plan.pages[1]!.nav).toBeNull()
		expect(plan.pages[3]!.blocks).toEqual([{ block: CUSTOM, content: "Opening hours and a map link" }])
		expect(plan.minimal.design).toEqual({
			mode: "light",
			brand: { hue: 25, use: "accent" },
			density: "comfortable",
			blocks: ["navbar-with-cta", "footer-simple", "cart-sheet", "hero-split-preview", "product-grid", "faq", "product-detail", "checkout-form"],
		})
		expect(plan.minimal.cta).toEqual({ label: "Visit the studio", path: "/visit" })
		expect(plan.minimal.currency).toBe("GBP")
	})

	test("a game is one bare page, a multi-view tool is an app, an empty answer still plans", async () => {
		const names = await blockNames()
		const game = coerceMinimalPlan({ kind: "game", pages: [{ name: "Snake", blocks: [{ block: "canvas-stage", content: "The board" }] }] }, "snake", names)
		expect(game.layout).toBe("bare")
		expect(game.minimal.design.blocks).toEqual(["canvas-stage"])
		const tool = coerceMinimalPlan({ kind: "app", layout: "app", pages: [{ name: "Today", icon: "ListTodo" }, { name: "Settings", nav: "Settings", icon: "NotAnIcon" }] }, "tasks", names)
		expect(tool.layout).toBe("app")
		expect(tool.minimal.design.blocks).toEqual(["app-sidebar"])
		expect((tool.pages[1] as { icon?: string }).icon).toBeUndefined()
		const empty = coerceMinimalPlan(null, "a thing", names)
		expect(empty.pages).toHaveLength(1)
		expect(empty.minimal.design.brand).toEqual({ hue: null, use: "none" })
	})

	test("a cta to a page the plan does not have is dropped, and so is the cta navbar", async () => {
		const plan = coerceMinimalPlan({ ...STORE_ANSWER, cta: { label: "Book", path: "/nowhere" } }, "x", await blockNames())
		expect(plan.minimal.cta).toBeUndefined()
		expect(plan.minimal.navbar).toBe("navbar-simple")
	})
})

describe("the layouts", () => {
	test("site, app and bare layouts parse, and the store's carries the shared cart", async () => {
		const names = await blockNames()
		const store = coerceMinimalPlan(STORE_ANSWER, "x", names)
		const site = layoutModule(store)
		expect(syntaxProblem("src/components/Layout.tsx", site)).toBeNull()
		expect(site).toContain(`import { NavbarWithCta } from "./blocks/navbar-with-cta"`)
		expect(site).toContain(`checkoutHref="/checkout"`)
		expect(site).toContain("useCart()")
		const app = layoutModule(coerceMinimalPlan({ kind: "app", layout: "app", pages: [{ name: "Today", nav: "Today", icon: "ListTodo" }, { name: "Done", nav: "Done", path: "/done" }] }, "x", names))
		expect(syntaxProblem("src/components/Layout.tsx", app)).toBeNull()
		expect(app).toContain(`import { ListTodo } from "lucide-react"`)
		expect(app).toContain(`{ label: "Today", href: "/", icon: ListTodo },`)
		expect(syntaxProblem("src/components/Layout.tsx", layoutModule(coerceMinimalPlan({ kind: "game" }, "x", names)))).toBeNull()
	})
})

describe("the foundation and the page writer", () => {
	let dir = ""
	afterEach(async () => {
		if (!dir) return
		releaseComponentState(dir)
		await fs.rm(dir, { recursive: true, force: true })
		dir = ""
	})

	test("design.json, the locked theme, the layout and every planned block are in place", async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), "rwaft-minimal-site-"))
		await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "p", private: true, type: "module", dependencies: { react: "^19.1.0" } }))
		await fs.writeFile(path.join(dir, "index.html"), "<html><head></head><body></body></html>")
		const plan = coerceMinimalPlan(STORE_ANSWER, "x", await blockNames())
		const files = await writeMinimalFoundation(dir, plan)
		expect((await readDesign(dir))?.problems).toEqual([])
		for (const file of ["design.json", "src/index.css", "src/styles/shadcn.css", "src/design.ts", "src/App.tsx", "src/components/Layout.tsx", "src/lib/photos.ts", "src/lib/photo-index.ts",
			"src/components/blocks/hero-split-preview.tsx", "src/components/blocks/cart-store.tsx", "src/components/blocks/navbar-with-cta.tsx", "src/components/ui/button.tsx", "src/lib/utils.ts"]) {
			expect(files, file).toContain(file)
			await fs.access(path.join(dir, file))
		}
		const pkg = JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf-8"))
		expect(pkg.dependencies["@fontsource-variable/geist"]).toBeDefined()
		const html = await fs.readFile(path.join(dir, "index.html"), "utf-8")
		expect(html).toContain(`data-theme-default="light"`)
		expect(html).not.toContain("googleapis")
		const design = await fs.readFile(path.join(dir, "src/design.ts"), "utf-8")
		expect(design).toContain(`"photoCredit": false`)
		expect(design).toContain(`"nav": "Visit"`)
	})

	test("the brief gives each planned block's import line and props; the prompt ends on the design section", async () => {
		const plan = coerceMinimalPlan(STORE_ANSWER, "x", await blockNames())
		const brief = await minimalPageBrief(plan, plan.pages[0]!, "a pottery shop")
		expect(brief).toContain(`import { HeroSplitPreview } from "../components/blocks/hero-split-preview"`)
		expect(brief).toContain("export interface HeroSplitPreviewProps")
		expect(brief).toContain("brand hue 25, used as accent")
		expect(brief).toContain("useCart")
		const visit = await minimalPageBrief(plan, plan.pages[3]!, "x")
		expect(visit).toContain("custom section, built from the primitives: Opening hours")
		const system = minimalPageSystemPrompt()
		expect(system.trim().endsWith("Never random photos, never photo backgrounds behind text.")).toBe(true)
		expect(system.indexOf("--- TOOLS ---")).toBeLessThan(system.indexOf("# Design system (fixed"))
		expect(system).not.toContain("DESIGN QUALITY GUIDANCE")
	})
})
