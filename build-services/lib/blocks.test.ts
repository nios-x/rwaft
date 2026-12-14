import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { BLOCK_DIR, BLOCK_VERSIONS, UI_DIR, addBlock, addPrimitive, blockToolSet, exportedTypes, listBlocks, loadBlocks } from "./blocks.ts"
import { ComponentToolError, REGISTRY_DIR, listComponents, releaseComponentState } from "./components.ts"
import { newMetrics, withMetrics } from "./metrics.ts"

const shadcnNames = async () => new Set((await fs.readdir(REGISTRY_DIR)).filter((file) => file.endsWith(".json")).map((file) => file.replace(/\.json$/, "")))

describe("the block library", () => {
	test("the starting set is there, each with a category, a description and props", async () => {
		const blocks = await listBlocks()
		const names = blocks.map((block) => block.name)
		for (const name of [
			"navbar-simple", "navbar-with-cta", "footer-simple", "footer-columns",
			"hero-centered", "hero-split-preview", "feature-grid-3", "feature-bento", "feature-with-preview", "pricing-3col", "faq", "cta-banner", "changelog-list",
			"app-sidebar", "page-header", "stats-row", "data-table", "empty-state", "settings-form", "command-menu",
			"auth-card-login", "auth-card-signup",
			"product-grid", "product-card", "product-detail", "cart-sheet", "checkout-form",
			"blog-list", "article-layout",
			"canvas-stage", "keyboard-hints",
		]) expect(names).toContain(name)
		for (const block of blocks) {
			expect(block.description.length, block.name).toBeGreaterThan(20)
			expect(block.props, block.name).toMatch(/^export (interface|type) /)
		}
		// Helpers are not offered on their own.
		expect(names).not.toContain("smart-link")
		expect(names).not.toContain("item-image")
		expect((await listBlocks("commerce")).every((block) => block.category === "commerce")).toBe(true)
	})

	test("block names never shadow a shadcn item, and every dependency exists", async () => {
		const shadcn = await shadcnNames()
		const blocks = await loadBlocks()
		for (const [name, block] of blocks) {
			expect(shadcn.has(name), name).toBe(false)
			for (const used of block.uses) expect(shadcn.has(used) || blocks.has(used), `${name} uses ${used}`).toBe(true)
		}
	})

	test("every relative import a block makes is declared in @uses, so it is copied too", async () => {
		for (const [name, block] of await loadBlocks()) {
			for (const match of block.source.matchAll(/from\s+["']\.\/([\w-]+)["']/g)) {
				expect(block.uses, `${name} imports ./${match[1]}`).toContain(match[1]!)
			}
		}
	})

	test("blocks use token classes only: no raw colours, no arbitrary colour values, no fonts", async () => {
		for (const [name, block] of await loadBlocks()) {
			expect(block.source, name).not.toMatch(/#[0-9a-fA-F]{6}\b|rgb\(|hsl\(|oklch\(/)
			expect(block.source, name).not.toMatch(/\b(bg|text|border|from|to|via|ring|fill|stroke)-\[(?!\d)/)
			expect(block.source, name).not.toMatch(/font-family|fontFamily|font-\[/)
			expect(block.source, name).not.toMatch(/shadow-(lg|xl|2xl)|bg-clip-text|drop-shadow-/)
			expect(block.source, name).not.toMatch(/picsum|unsplash/)
		}
	})

	test("the image's prefetch manifest pins exactly what a Minimalist site adds", async () => {
		const { MINIMAL_PACKAGES } = await import("./minimal.ts")
		const manifest = JSON.parse(await fs.readFile(path.join(import.meta.dir, "../registry/blocks/prefetch/package.json"), "utf-8")) as { dependencies: Record<string, string> }
		expect(manifest.dependencies).toEqual({ ...MINIMAL_PACKAGES, ...BLOCK_VERSIONS })
	})

	test("exportedTypes keeps multi-line unions whole", () => {
		const source = `import x from "y"\n\nexport type Field =\n\t| { type: "a"; name: string }\n\t| { type: "b" }\n\nexport interface Props {\n\t/** A note (with a bracket). */\n\tfields: Field[]\n}\n\nexport function F() {}\n`
		expect(exportedTypes(source)).toBe(`export type Field =\n\t| { type: "a"; name: string }\n\t| { type: "b" }\n\nexport interface Props {\n\t/** A note (with a bracket). */\n\tfields: Field[]\n}`)
	})
})

describe("add_block", () => {
	let project = ""

	beforeEach(async () => {
		project = await fs.mkdtemp(path.join(os.tmpdir(), "rwaft-blocks-"))
		await fs.writeFile(path.join(project, "package.json"), JSON.stringify({ name: "p", private: true, type: "module", dependencies: { react: "^19.1.0", "lucide-react": "^1.60.0" } }, null, 2))
	})

	afterEach(async () => {
		releaseComponentState(project)
		await fs.rm(project, { recursive: true, force: true })
	})

	const read = (file: string) => fs.readFile(path.join(project, file), "utf-8")

	test("copies the block, the blocks it uses and their primitives, at shadcn's standard paths", async () => {
		const { result, props, packages } = await addBlock(project, "cart-sheet")
		for (const file of [`${BLOCK_DIR}/cart-sheet.tsx`, `${BLOCK_DIR}/commerce.tsx`, `${BLOCK_DIR}/item-image.tsx`, `${BLOCK_DIR}/smart-link.tsx`, `${UI_DIR}/sheet.tsx`, `${UI_DIR}/button.tsx`, `${UI_DIR}/badge.tsx`, "src/lib/utils.ts"]) {
			expect(result.written).toContain(file)
		}
		expect(result.import).toBe(`import { CartSheet } from "../components/blocks/cart-sheet"`)
		expect(props).toContain("export interface CartSheetProps")
		const sheet = await read(`${BLOCK_DIR}/cart-sheet.tsx`)
		expect(sheet).toContain(`from "../ui/sheet"`)
		expect(sheet).toContain(`from "./commerce"`)
		expect(sheet).not.toContain("@/")
		expect(packages.some((entry) => entry.startsWith("radix-ui@"))).toBe(true)
	})

	test("the app shell brings the sidebar and its hook to src/hooks/", async () => {
		const { result } = await addBlock(project, "app-sidebar")
		expect(result.written).toContain(`${UI_DIR}/sidebar.tsx`)
		expect(result.written).toContain("src/hooks/use-mobile.ts")
		expect(await read(`${UI_DIR}/sidebar.tsx`)).toContain(`from "../../hooks/use-mobile"`)
	})

	test("the data table pins TanStack Table at the block library's version", async () => {
		const { packages } = await addBlock(project, "data-table")
		expect(packages).toContain(`@tanstack/react-table@${BLOCK_VERSIONS["@tanstack/react-table"]}`)
	})

	test("names: a helper or a primitive is not a block, and a block is not a primitive", async () => {
		for (const name of ["smart-link", "button", "hero"]) {
			const error = await addBlock(project, name).catch((caught: unknown) => caught)
			expect(error, name).toBeInstanceOf(ComponentToolError)
		}
		expect(((await addBlock(project, "hero").catch((caught: Error) => caught)) as Error).message).toContain("list_blocks")
		const error = await addPrimitive(project, { name: "faq" }).catch((caught: unknown) => caught)
		expect((error as Error).message).toContain("add_block")
		const { result } = await addPrimitive(project, { name: "dialog" })
		expect(result.written).toContain(`${UI_DIR}/dialog.tsx`)
		expect(await listComponents()).toEqual(await listComponents())
	})

	test("the tool set answers in JSON and records what it added", async () => {
		const written: string[] = []
		const tools = blockToolSet(project, (files) => written.push(...files))
		const metrics = newMetrics(true)
		await withMetrics(metrics, async () => {
			const blocks = JSON.parse(await tools.run("list_blocks", { category: "marketing" })) as Array<{ name: string; props: string }>
			expect(blocks.map((block) => block.name)).toContain("faq")
			const added = JSON.parse(await tools.run("add_block", { name: "faq" }))
			expect(added.props).toContain("FaqProps")
			expect(JSON.parse(await tools.run("get_component", { name: "tabs" })).import).toContain("Tabs")
			expect(JSON.parse(await tools.run("add_block", { name: "nope" })).error).toContain("Unknown component")
			expect(JSON.parse(await tools.run("rm_rf", {})).error).toContain("Unknown tool")
		})
		expect(written).toContain(`${BLOCK_DIR}/faq.tsx`)
		expect(written).toContain(`${UI_DIR}/accordion.tsx`)
		expect(metrics.components).toEqual(["faq", "tabs"])
	})
})
