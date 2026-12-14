import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { blockNames } from "./blocks.ts"
import { releaseComponentState } from "./components.ts"
import { BUILD_DEPENDENCIES, RUNTIME_DEPENDENCIES } from "./deps.ts"
import { STORE_ANSWER } from "./minimal.fixture.ts"
import { coerceMinimalPlan, writeMinimalFoundation } from "./minimal-site.ts"
import { buildProject, installDependencies, run } from "./run.ts"
import { assertNoUndefinedIdentifiers } from "./validate.ts"

/**
 * A Minimalist store and a Minimalist app, each from the real foundation
 * (design.json, the locked theme, the layout from blocks, the shared cart),
 * with short hand-written pages standing in for the model's. Installs real
 * packages, so it is opt-in:
 *
 *   RUN_INTEGRATION=1 bun test lib/minimal-site.integration.test.ts
 */

const enabled = process.env.RUN_INTEGRATION === "1"
const projects: string[] = []

const TSCONFIG = {
	compilerOptions: {
		jsx: "react-jsx", target: "ES2023", module: "ESNext", lib: ["ES2023", "DOM", "DOM.Iterable"], types: ["vite/client"],
		moduleResolution: "Bundler", allowImportingTsExtensions: true, allowArbitraryExtensions: true, skipLibCheck: true,
		noEmit: true, verbatimModuleSyntax: false, moduleDetection: "force", strict: true,
	},
	include: ["src"],
}

const STORE_PAGES: Record<string, string> = {
	Home: `import { CupSoda } from "lucide-react"
import { HeroSplitPreview } from "../components/blocks/hero-split-preview"
import { ProductGrid } from "../components/blocks/product-grid"
import { Faq } from "../components/blocks/faq"
import { ItemImage } from "../components/blocks/item-image"
import { useCart } from "../components/blocks/cart-store"
import { photo } from "../lib/photos"
import { site } from "../design"

const PRODUCTS = [
	{ id: "teapot", name: "Sage teapot", price: 48, category: "Teapots", image: photo("sage stoneware teapot"), icon: CupSoda, href: "/shop/teapot" },
	{ id: "cup", name: "Oat cup", price: 18, category: "Cups", image: photo("oat glazed stoneware cup"), icon: CupSoda },
]

export default function Home() {
	const cart = useCart()
	return (
		<>
			<HeroSplitPreview title="Stoneware thrown in Leith" description="Twelve pieces a week, glazed by hand, sent in recycled paper." actions={[{ label: "Shop the pots", href: "#shop" }]} preview={<ItemImage src={photo("sage stoneware teapot")} alt="Sage teapot" icon={CupSoda} eager />} />
			<ProductGrid id="shop" title="This week's kiln" products={PRODUCTS} currency={site.currency} onAdd={(product) => cart.add(product)} />
			<Faq title="Questions" items={[{ question: "Do you ship abroad?", answer: "To the UK and the EU." }]} />
		</>
	)
}
`,
	Teapot: `import { CupSoda } from "lucide-react"
import { ProductDetail } from "../components/blocks/product-detail"
import { useCart } from "../components/blocks/cart-store"
import { photo } from "../lib/photos"

export default function Teapot() {
	const cart = useCart()
	return <ProductDetail product={{ id: "teapot", name: "Sage teapot", price: 48, icon: CupSoda, image: photo("sage stoneware teapot"), options: [{ name: "Size", values: ["Small", "Large"] }] }} currency="GBP" onAdd={(product, choice, quantity) => cart.add(product, quantity, choice.Size)} />
}
`,
	Checkout: `import { CheckoutForm } from "../components/blocks/checkout-form"
import { useCart } from "../components/blocks/cart-store"

export default function Checkout() {
	const cart = useCart()
	return (
		<div className="mx-auto max-w-6xl px-6 py-12">
			<h1 className="mb-8 text-2xl font-semibold tracking-tight">Checkout</h1>
			<CheckoutForm items={cart.items} currency="GBP" delivery={[{ id: "royal-mail", label: "Royal Mail", detail: "2–3 working days", price: 4 }]} onPlaceOrder={() => cart.clear()} />
		</div>
	)
}
`,
	Visit: `import { Section, SectionHeading } from "../components/blocks/section"

export default function Visit() {
	return (
		<Section>
			<SectionHeading title="Visit the studio" description="Saturdays, 10 to 4, at the back of the old printworks." />
		</Section>
	)
}
`,
}

async function makeSite(answer: unknown, pages: Record<string, string>): Promise<string> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rwaft-minimal-site-build-"))
	await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({
		name: "vite-project", private: true, version: "0.0.0", type: "module", scripts: { build: "vite build" },
		dependencies: { ...RUNTIME_DEPENDENCIES }, devDependencies: { ...BUILD_DEPENDENCIES },
	}, null, 2))
	await fs.writeFile(path.join(dir, "tsconfig.json"), JSON.stringify(TSCONFIG, null, 2))
	await fs.writeFile(path.join(dir, "vite.config.ts"), `import { defineConfig } from "vite"\nimport react from "@vitejs/plugin-react"\nimport tailwindcss from "@tailwindcss/vite"\n\nexport default defineConfig({\n\tplugins: [react(), tailwindcss()]\n})\n`)
	await fs.mkdir(path.join(dir, "src/pages"), { recursive: true })
	await fs.writeFile(path.join(dir, "src/main.tsx"), `import { StrictMode } from "react"\nimport { createRoot } from "react-dom/client"\nimport App from "./App"\nimport "./index.css"\n\ncreateRoot(document.getElementById("root")!).render(\n\t<StrictMode>\n\t\t<App />\n\t</StrictMode>\n)\n`)
	const plan = coerceMinimalPlan(answer, "x", await blockNames())
	await writeMinimalFoundation(dir, plan)
	for (const page of plan.pages) {
		await fs.writeFile(path.join(dir, `src/pages/${page.component}.tsx`), pages[page.component] ?? `export default function ${page.component}() {\n\treturn <h1 className="text-2xl font-semibold tracking-tight">${page.name}</h1>\n}\n`)
	}
	return dir
}

describe.skipIf(!enabled)("Minimalist sites from the foundation", () => {
	beforeAll(async () => {
		projects.push(await makeSite(STORE_ANSWER, STORE_PAGES))
		projects.push(await makeSite({ name: "TaskMatrix", kind: "app", layout: "app", pages: [{ name: "Today", nav: "Today", icon: "ListTodo" }, { name: "Done", nav: "Done", path: "/done", icon: "Archive" }], design: { mode: "system", brand: { hue: 262, use: "primary" }, density: "compact" } }, {}))
		projects.push(await makeSite({ name: "Snake", kind: "game", pages: [{ name: "Snake", blocks: [{ block: "canvas-stage", content: "The board" }] }], design: { mode: "dark", brand: { hue: 145, use: "accent" }, density: "compact" } }, {}))
		for (const project of projects) await installDependencies(project, "--legacy-peer-deps")
	}, 1_500_000)

	afterAll(async () => {
		for (const project of projects) {
			releaseComponentState(project)
			if (process.env.KEEP_INTEGRATION_PROJECT === "1") console.log(`Kept ${project}`)
			else await fs.rm(project, { recursive: true, force: true })
		}
	}, 300_000)

	test("the store, the app and the game build, with no undefined identifiers", async () => {
		for (const project of projects) {
			await buildProject(project)
			await assertNoUndefinedIdentifiers(project)
		}
	}, 900_000)

	test("their layouts and pages typecheck under strict", async () => {
		for (const project of projects) {
			const output = await run("npx --no-install tsc --noEmit", { cwd: project, timeoutMs: 300_000 }).then((result) => result.output, (error: Error) => error.message)
			expect(output.split("\n").filter((line) => /error TS/.test(line)), project).toEqual([])
		}
	}, 900_000)

	test("no Google Fonts anywhere in the output, and the default mode is on <html>", async () => {
		const [store, app, game] = projects as [string, string, string]
		for (const project of projects) {
			const html = await fs.readFile(path.join(project, "dist/index.html"), "utf-8")
			expect(html).not.toContain("googleapis")
			expect(html).toContain(`getAttribute("data-theme-default")`)
		}
		expect(await fs.readFile(path.join(store, "dist/index.html"), "utf-8")).toContain(`data-theme-default="light"`)
		expect(await fs.readFile(path.join(app, "dist/index.html"), "utf-8")).toContain(`data-theme-default="system"`)
		expect(await fs.readFile(path.join(game, "dist/index.html"), "utf-8")).toContain(`data-theme-default="dark"`)
	})
})
