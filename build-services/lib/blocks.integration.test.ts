import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { addBlock, listBlocks } from "./blocks.ts"
import { releaseComponentState } from "./components.ts"
import { BUILD_DEPENDENCIES, RUNTIME_DEPENDENCIES } from "./deps.ts"
import { MINIMAL_PACKAGES, designJson, writeMinimalTheme } from "./minimal.ts"
import { buildProject, installDependencies, run } from "./run.ts"
import { assertNoUndefinedIdentifiers } from "./validate.ts"

/**
 * Every block in one Minimalist site, built the way the prompt flow builds:
 * npm install, vite build, the undefined-identifier check, then tsc over the
 * copied blocks and primitives. Installs real packages, so it is opt-in:
 *
 *   RUN_INTEGRATION=1 bun test lib/blocks.integration.test.ts
 */

const enabled = process.env.RUN_INTEGRATION === "1"
let project = ""

const TSCONFIG = {
	compilerOptions: {
		jsx: "react-jsx", target: "ES2023", module: "ESNext", lib: ["ES2023", "DOM", "DOM.Iterable"], types: ["vite/client"],
		moduleResolution: "Bundler", allowImportingTsExtensions: true, allowArbitraryExtensions: true, skipLibCheck: true,
		noEmit: true, verbatimModuleSyntax: false, moduleDetection: "force", strict: true,
	},
	include: ["src"],
}

/** Each block with realistic props, the way a page writer would use it. */
const SHOWCASE = `import { useState } from "react"
import { Armchair, CalendarDays, CheckCircle2, CupSoda, Inbox, Lamp, LayoutDashboard, ListTodo, Plus, Settings, Timer } from "lucide-react"
import { NavbarWithCta } from "../components/blocks/navbar-with-cta"
import { FooterColumns } from "../components/blocks/footer-columns"
import { FooterSimple } from "../components/blocks/footer-simple"
import { HeroCentered } from "../components/blocks/hero-centered"
import { HeroSplitPreview } from "../components/blocks/hero-split-preview"
import { FeatureGrid3 } from "../components/blocks/feature-grid-3"
import { FeatureBento } from "../components/blocks/feature-bento"
import { FeatureWithPreview } from "../components/blocks/feature-with-preview"
import { Pricing3Col } from "../components/blocks/pricing-3col"
import { Faq } from "../components/blocks/faq"
import { CtaBanner } from "../components/blocks/cta-banner"
import { ChangelogList } from "../components/blocks/changelog-list"
import { PageHeader } from "../components/blocks/page-header"
import { StatsRow } from "../components/blocks/stats-row"
import { DataTable } from "../components/blocks/data-table"
import { EmptyState } from "../components/blocks/empty-state"
import { SettingsForm } from "../components/blocks/settings-form"
import { CommandMenu } from "../components/blocks/command-menu"
import { AuthCardLogin } from "../components/blocks/auth-card-login"
import { AuthCardSignup } from "../components/blocks/auth-card-signup"
import { ProductGrid } from "../components/blocks/product-grid"
import { ProductDetail } from "../components/blocks/product-detail"
import { CartSheet } from "../components/blocks/cart-sheet"
import { CheckoutForm } from "../components/blocks/checkout-form"
import { BlogList } from "../components/blocks/blog-list"
import { ArticleLayout } from "../components/blocks/article-layout"
import { CanvasStage } from "../components/blocks/canvas-stage"
import { KeyboardHints } from "../components/blocks/keyboard-hints"
import { PreviewFrame } from "../components/blocks/section"
import type { CartItem, Product } from "../components/blocks/commerce"
import { Badge } from "../components/ui/badge"
import { Button } from "../components/ui/button"

interface Task {
	id: string
	title: string
	due: string
	estimate: number
	done: boolean
}

const TASKS: Task[] = [
	{ id: "T-104", title: "Send the invoice to Harbour Books", due: "2026-12-16", estimate: 20, done: false },
	{ id: "T-105", title: "Fix the checkout total rounding", due: "2026-12-17", estimate: 45, done: true },
]

const PRODUCTS: Product[] = [
	{ id: "teapot", name: "Stoneware teapot", price: 48, category: "Kitchen", icon: CupSoda, href: "/shop/teapot" },
	{ id: "lamp", name: "Linen table lamp", price: 120, category: "Lighting", icon: Lamp },
	{ id: "stool", name: "Oak stool", price: 160, category: "Furniture", icon: Armchair, badge: "New" },
]

export default function Showcase() {
	const [cart, setCart] = useState<CartItem[]>([{ id: "teapot", name: "Stoneware teapot", price: 48, quantity: 1, icon: CupSoda }])
	const add = (product: Product) => setCart((items) => [...items, { id: product.id, name: product.name, price: product.price, quantity: 1, icon: product.icon }])
	const nav = [{ label: "Shop", href: "/shop" }, { label: "Journal", href: "/journal" }]
	return (
		<>
			<NavbarWithCta brand="Kiln & Co" links={nav} cta={{ label: "Visit the studio", href: "/visit" }} actions={<CartSheet items={cart} checkoutHref="/checkout" onRemove={(id) => setCart((items) => items.filter((item) => item.id !== id))} />} />
			<HeroCentered eyebrow="Stoneware" title="Pots thrown in Leith, glazed by hand" description="Twelve pieces a week from one studio, shipped in recycled paper." actions={[{ label: "Shop the kiln", href: "/shop" }, { label: "How we fire", href: "#process" }]} backdrop="grid" preview={<PreviewFrame label="This week">3 teapots, 6 cups</PreviewFrame>} />
			<HeroSplitPreview title="Track tasks from your keyboard" description="Add, sort and finish work without touching the mouse." actions={[{ label: "Start free", href: "/signup" }]} note="Free for one workspace." preview={<PreviewFrame label="Today"><KeyboardHints hints={[{ keys: ["N"], label: "New task" }]} /></PreviewFrame>} backdrop="brand-fade" />
			<FeatureGrid3 title="What is in the box" features={[{ icon: Timer, title: "Timers", description: "Start one per task." }, { title: "Labels", description: "Group by client." }]} />
			<FeatureBento title="Built for small teams" tone="muted" items={[{ title: "Inbox", description: "Everything new in one list.", icon: Inbox, wide: true, visual: <Badge>4 new</Badge> }, { title: "Calendar", description: "Due dates on a week view.", icon: CalendarDays }]} />
			<FeatureWithPreview id="process" title="How we fire" points={[{ title: "Bisque", description: "Eight hours at 1000°C.", icon: CheckCircle2 }]} preview={<PreviewFrame>Kiln log</PreviewFrame>} reverse />
			<Pricing3Col title="Plans" featuredLabel="Recommended" plans={[{ name: "Solo", price: "Free", description: "One person.", features: ["1 workspace"], action: { label: "Start free", href: "/signup" } }, { name: "Team", price: "$8", period: "per person / month", description: "Shared lists.", features: ["Unlimited workspaces", "Roles"], action: { label: "Start a trial", href: "/signup" }, featured: true }]} note="Prices exclude VAT." />
			<Faq title="Questions" items={[{ question: "Can I return a pot?", answer: "Within 30 days, unused." }]} />
			<ChangelogList title="Changelog" entries={[{ date: "12 Dec 2026", version: "v1.4", title: "Keyboard shortcuts", changes: ["N adds a task", "E edits it"] }]} />
			<CtaBanner title="Visit the studio" description="Open Saturdays, 10 to 4." actions={[{ label: "Plan a visit", href: "/visit" }]} />
			<div className="mx-auto max-w-6xl px-6">
				<PageHeader title="Tasks" description="Everything due this week." actions={<><CommandMenu groups={[{ heading: "Pages", items: [{ label: "Dashboard", icon: LayoutDashboard, href: "/" }, { label: "Settings", icon: Settings, href: "/settings" }] }]} /><Button size="sm"><Plus />New task</Button></>} />
				<StatsRow stats={[{ label: "Open", value: TASKS.filter((task) => !task.done).length, icon: ListTodo }, { label: "Done", value: 1 }]} />
				<DataTable<Task> rows={TASKS} searchKeys={["title", "id"]} columns={[{ key: "id", header: "ID", mono: true }, { key: "title", header: "Task", sortable: true }, { key: "due", header: "Due", mono: true, sortable: true }, { key: "estimate", header: "Minutes", align: "right", mono: true, sortable: true }, { key: "done", header: "Status", render: (task) => <Badge variant={task.done ? "secondary" : "outline"}>{task.done ? "Done" : "Open"}</Badge> }]} />
				<EmptyState icon={Inbox} title="No tasks yet" description="Add one with the button above, or press N." action={{ label: "Add a task", href: "/new" }} />
				<SettingsForm sections={[{ title: "Profile", fields: [{ type: "text", name: "name", label: "Name", defaultValue: "Ines" }, { type: "switch", name: "digest", label: "Daily digest", description: "One email at 8am." }, { type: "select", name: "start", label: "Week starts on", options: [{ label: "Monday", value: "mon" }, { label: "Sunday", value: "sun" }], defaultValue: "mon" }, { type: "textarea", name: "bio", label: "About you" }] }]} />
			</div>
			<AuthCardLogin description="Use the email you signed up with." signupHref="/signup" forgotHref="/forgot" successMessage="Signed in." />
			<AuthCardSignup loginHref="/login" note="We only email about your account." />
			<ProductGrid title="Shop" products={PRODUCTS} currency="GBP" onAdd={add} />
			<ProductDetail product={{ ...PRODUCTS[0]!, description: "Holds 900 ml.", details: ["Dishwasher safe"], options: [{ name: "Glaze", values: ["Sage", "Oat"] }], images: [undefined, undefined] }} currency="GBP" onAdd={(product) => add(product)} />
			<div className="mx-auto max-w-6xl px-6">
				<CheckoutForm items={cart} currency="GBP" delivery={[{ id: "standard", label: "Standard", detail: "2–3 working days", price: 0 }, { id: "next", label: "Next day", detail: "Order by 2pm", price: 6 }]} />
			</div>
			<BlogList title="Journal" posts={[{ title: "Why we fire twice", excerpt: "Bisque first, glaze second.", date: "3 Dec 2026", href: "/journal/firing", tag: "Process", icon: CupSoda }]} />
			<ArticleLayout title="Why we fire twice" date="3 Dec 2026" author="Ines" backHref="/journal"><p>Bisque first.</p><h2>Glaze</h2><ul><li>Sage</li></ul></ArticleLayout>
			<CanvasStage title="Snake" stats={[{ label: "Score", value: 12 }, { label: "Best", value: 40 }]} toolbar={<Button size="sm" variant="ghost">Pause</Button>} controls={<KeyboardHints hints={[{ keys: ["←", "→"], label: "Turn" }]} />} status={<Button>Start game</Button>}><canvas width={320} height={320} className="mx-auto block" aria-label="Snake board" /></CanvasStage>
			<FooterColumns brand="Kiln & Co" tagline="Stoneware from Leith." columns={[{ title: "Shop", links: nav }]} note="© 2026 Kiln & Co" />
			<FooterSimple brand="Kiln & Co" links={nav} note="Leith, Edinburgh" />
		</>
	)
}
`

const APP = `import { BrowserRouter, Route, Routes } from "react-router-dom"
import { AppSidebar } from "./components/blocks/app-sidebar"
import Showcase from "./pages/Showcase"
import { LayoutDashboard, ListTodo } from "lucide-react"

export default function App() {
	return (
		<BrowserRouter>
			<Routes>
				<Route path="/app" element={<AppSidebar brand="TaskMatrix" nav={[{ label: "Today", href: "/app", icon: LayoutDashboard, badge: 3 }, { label: "Tasks", href: "/app/tasks", icon: ListTodo }]}><p>Today</p></AppSidebar>} />
				<Route path="*" element={<Showcase />} />
			</Routes>
		</BrowserRouter>
	)
}
`

async function makeSite(): Promise<string> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rwaft-blocks-build-"))
	const pkg = {
		name: "vite-project", private: true, version: "0.0.0", type: "module",
		scripts: { build: "vite build" },
		dependencies: { ...RUNTIME_DEPENDENCIES, ...MINIMAL_PACKAGES } as Record<string, string>,
		devDependencies: { ...BUILD_DEPENDENCIES } as Record<string, string>,
	}
	await fs.writeFile(path.join(dir, "package.json"), JSON.stringify(pkg, null, 2))
	await fs.writeFile(path.join(dir, "tsconfig.json"), JSON.stringify(TSCONFIG, null, 2))
	await fs.writeFile(path.join(dir, "vite.config.ts"), `import { defineConfig } from "vite"\nimport react from "@vitejs/plugin-react"\nimport tailwindcss from "@tailwindcss/vite"\n\nexport default defineConfig({\n\tplugins: [react(), tailwindcss()]\n})\n`)
	await fs.writeFile(path.join(dir, "index.html"), `<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8" />\n    <title>Blocks</title>\n  </head>\n  <body>\n    <div id="root"></div>\n    <script type="module" src="./src/main.tsx"></script>\n  </body>\n</html>\n`)
	await fs.mkdir(path.join(dir, "src/pages"), { recursive: true })
	await fs.writeFile(path.join(dir, "src/main.tsx"), `import { StrictMode } from "react"\nimport { createRoot } from "react-dom/client"\nimport App from "./App"\nimport "./index.css"\n\ncreateRoot(document.getElementById("root")!).render(\n\t<StrictMode>\n\t\t<App />\n\t</StrictMode>\n)\n`)
	const blocks = (await listBlocks()).map((block) => block.name)
	await fs.writeFile(path.join(dir, "design.json"), designJson({ mode: "system", brand: { hue: 262, use: "primary" }, density: "comfortable", blocks }))
	await writeMinimalTheme(dir)
	for (const name of blocks) await addBlock(dir, name)
	await fs.writeFile(path.join(dir, "src/pages/Showcase.tsx"), SHOWCASE)
	await fs.writeFile(path.join(dir, "src/App.tsx"), APP)
	return dir
}

describe.skipIf(!enabled)("a Minimalist site with every block", () => {
	beforeAll(async () => {
		project = await makeSite()
		await installDependencies(project, "--legacy-peer-deps")
	}, 900_000)

	afterAll(async () => {
		if (!project) return
		releaseComponentState(project)
		if (process.env.KEEP_INTEGRATION_PROJECT === "1") console.log(`Kept ${project}`)
		else await fs.rm(project, { recursive: true, force: true })
	}, 300_000)

	test("vite build passes, and so does the undefined-identifier check", async () => {
		await buildProject(project)
		await assertNoUndefinedIdentifiers(project)
	}, 600_000)

	test("every block, every primitive and the showcase typecheck under strict", async () => {
		const output = await run("npx --no-install tsc --noEmit", { cwd: project, timeoutMs: 300_000 })
			.then((result) => result.output, (error: Error) => error.message)
		const errors = output.split("\n").filter((line) => /error TS/.test(line))
		expect(errors).toEqual([])
	}, 600_000)

	test("the built CSS has Geist, the brand and the dark tokens, and no Google Fonts", async () => {
		const assets = path.join(project, "dist/assets")
		const files = await fs.readdir(assets)
		const css = await fs.readFile(path.join(assets, files.find((file) => file.endsWith(".css"))!), "utf-8")
		expect(css).toContain("Geist Variable")
		// Minified: oklch(0.55 0.2 262) is written oklch(55% .2 262).
		expect(css).toContain("--brand:oklch(55% .2 262)")
		expect(css).toContain(".dark{--background:oklch(14.5% 0 0)")
		expect(css).toContain(".prose")
		expect(css).not.toContain("fonts.googleapis")
		expect(files.some((file) => file.endsWith(".woff2"))).toBe(true)
	})
})
