import fs from "node:fs/promises"
import path from "node:path"
import { complete } from "./ai.ts"
import { addBlock, addHelper, addPrimitive, listBlocks, loadBlocks, type BlockSummary } from "./blocks.ts"
import { exportedNames } from "./components.ts"
import { appModule, escapeHtml } from "./foundation.ts"
import { jobLog } from "./joblog.ts"
import { DESIGN_FILE, MINIMAL_PACKAGES, THEME_SCRIPT, coerceDesign, designJson, writeMinimalTheme, type MinimalDesign } from "./minimal.ts"
import { coercePages, extractJson, text, type AppKind, type AppLayout, type AppPlan, type MinimalPlan, type PagePlan } from "./plan.ts"

/**
 * A Minimalist site, end to end before the page writer: the plan (pages,
 * blocks and design.json, no fonts or colours), the foundation (the locked
 * theme, the layout built from blocks, the planned blocks already copied in),
 * and the page writer's rules, which end with the fixed design section.
 */

const MAX_PAGES = Math.max(1, Number(process.env.PLAN_MAX_PAGES || 5))
/** Blocks the layout owns; a page never lists them. */
const LAYOUT_BLOCKS = new Set(["navbar-simple", "navbar-with-cta", "footer-simple", "footer-columns", "app-sidebar"])
const HEROES = new Set(["hero-centered", "hero-split-preview"])
const COMMERCE = new Set(["product-grid", "product-card", "product-detail", "cart-sheet", "checkout-form"])
/** A section no block covers: the page writes it from primitives. */
export const CUSTOM = "custom"
/** Primitives every Minimalist page may import without a tool call. */
const PRIMITIVES = ["button", "card", "badge", "input", "label", "textarea", "separator"]
const HELPERS = ["smart-link", "item-image", "section"]

/**
 * lucide icons an app sidebar may use, by name. A fixed list because the
 * layout is written without the model and a name lucide lacks fails the build.
 */
export const NAV_ICONS = [
	"LayoutDashboard", "ListTodo", "ListChecks", "Inbox", "Calendar", "CalendarDays", "Clock", "Timer", "Users", "User",
	"Settings", "Search", "Bell", "Star", "Tag", "Folder", "FileText", "BookOpen", "Package", "ShoppingCart",
	"CreditCard", "Wallet", "Receipt", "MessageSquare", "Mail", "Map", "MapPin", "Flag", "Target", "Trophy",
	"Activity", "TrendingUp", "PieChart", "Layers", "Archive", "Bookmark", "Heart", "Image", "Music", "Gamepad2",
]

// ── The plan ────────────────────────────────────────────────────────────────

const describeBlocks = (blocks: BlockSummary[]) =>
	blocks.filter((block) => !LAYOUT_BLOCKS.has(block.name)).map((block) => `- ${block.name} (${block.category}): ${block.description}`).join("\n")

export function minimalPlannerPrompt(blocks: BlockSummary[]): string {
	return `You are the product designer behind an app builder. Turn the user's request into a build plan. You write no code and you choose no fonts or colours: every site uses the same neutral design system (shadcn/ui on Geist). A site's identity comes from its content. You choose the pages, the blocks each page is built from, and four design settings.

Return ONLY one JSON object, no prose, in exactly this shape:
{
  "name": "short product name",
  "tagline": "one plain line about what it does",
  "kind": "website" | "app" | "game" | "tool",
  "layout": "site" | "app" | "bare",
  "navbar": "navbar-simple" | "navbar-with-cta",
  "cta": { "label": "Book a table", "path": "/book" },
  "currency": "USD",
  "pages": [
    { "name": "Shop", "nav": "Shop", "icon": "ShoppingCart", "path": "/shop", "purpose": "what this page is for",
      "blocks": [ { "block": "product-grid", "content": "the real content it holds, concretely" } ] }
  ],
  "design": { "mode": "light" | "dark" | "system", "brand": { "hue": 0-360 or null, "use": "none" | "accent" | "primary" }, "density": "compact" | "comfortable" },
  "notes": "the shared data, state and rules, precisely, in one paragraph"
}

Layout:
- "site": a navbar and a footer around every page: marketing sites, stores, portfolios, blogs. navbar-with-cta adds one button at the right (give "cta"); navbar-simple has none (leave "cta" out).
- "app": a sidebar shell around every page: tools with several views, such as a task manager, a tracker or a dashboard. It opens on the main view, never on a landing page. Give each page an "icon" from: ${NAV_ICONS.join(", ")}.
- "bare": one page that owns the screen: a game, or a single tool. A game's page is built on canvas-stage and opens on the board.

Structure:
- A tool or game opens directly on the tool. A product site opens on a hero that shows the product.
- Pages: as few as the request needs, at most ${MAX_PAGES}. The first page is "/".
- "nav": the label a visitor clicks to get there ("Shop", "Journal", "Visit"), or null for a page reached from inside another (one product, checkout, one article). Never internal names such as "Product Detail", "Checkout Page" or "Home Page"; the first page is usually "Home" or null.
- "blocks": each page's sections in order, by the names below, each with the content it will hold for THIS product. Marketing pages use 4 to 7 blocks; app pages 2 to 4 (the shell is the layout's); a game or a tool page usually one. At most one hero per page. Never the same block twice in a row. Use "${CUSTOM}" for a section no block covers (a booking calendar, a game board, a calculator), described just as concretely. Navbars, footers and app-sidebar belong to the layout: never list them.
- Two sites of the same kind must not come out alike: choose and order the blocks from what this subject has, not from a template.
- "currency": the ISO code for a site that sells things; leave it out otherwise.

Design settings (everything else is fixed):
- mode: light for most sites; dark only for a reason (a game, a developer tool, nightlife); system for apps people use all day. Both modes always work; this is only the default.
- brand.hue: one hue that suits the subject (about 145 for a plant shop, 25 for a bakery, 262 for a calendar app), or null for pure neutral, often right for tools. brand.use: "accent" colours links, the focus ring and one highlight per screen; "primary" also colours the primary buttons; "none" keeps it neutral.
- density: "compact" for dashboards, tools and games; "comfortable" for marketing pages.

Content: plain and specific. Headlines say what it does in at most 8 words. Buttons are verbs. No invented testimonials, logos, ratings, customer counts or metrics: leave that section out. Sample data inside an app (tasks, products, posts) is welcome and should look real.

Blocks:
${describeBlocks(blocks)}`
}

const coerceIcon = (value: unknown) => (typeof value === "string" && NAV_ICONS.includes(value) ? value : undefined)

/** Nav labels that are names of a page's job, not destinations. */
const INTERNAL_LABEL = /\b(page|detail|details|view|screen|confirmation|success)\b/i

export function coerceMinimalPlan(raw: unknown, prompt: string, knownBlocks: readonly string[]): AppPlan & { minimal: MinimalPlan } {
	const source = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
	const kinds: AppKind[] = ["website", "app", "game", "tool"]
	const kind = kinds.includes(source.kind as AppKind) ? (source.kind as AppKind) : "website"
	const rawPages = Array.isArray(source.pages) ? source.pages : []
	let layout: AppLayout = (["site", "app", "bare"] as const).includes(source.layout as "site") ? (source.layout as AppLayout) : kind === "game" || kind === "tool" ? "bare" : kind === "app" ? "app" : "site"
	if (layout === "bare" && rawPages.length > 1) layout = kind === "website" ? "site" : "app"

	const pages: PagePlan[] = coercePages(rawPages, layout).map((page, index) => {
		const item = (rawPages[index] && typeof rawPages[index] === "object" ? rawPages[index] : {}) as Record<string, unknown>
		const navRaw = typeof item.nav === "string" ? text(item.nav, "", 24) : null
		const nav = navRaw && !INTERNAL_LABEL.test(navRaw) ? navRaw : index === 0 && layout !== "bare" ? (navRaw ? "Home" : null) : null
		const blocks: Array<{ block: string; content: string }> = []
		let heroes = 0
		for (const entry of Array.isArray(item.blocks) ? item.blocks : []) {
			const block = entry && typeof entry === "object" ? entry as Record<string, unknown> : {}
			const name = typeof block.block === "string" ? block.block.trim().toLowerCase() : ""
			const content = text(block.content, "", 400)
			const valid = name === CUSTOM || (knownBlocks.includes(name) && !LAYOUT_BLOCKS.has(name))
			if (!valid || !content) continue
			if (HEROES.has(name) && ++heroes > 1) continue
			if (blocks.at(-1)?.block === name && name !== CUSTOM) continue
			blocks.push({ block: name, content })
			if (blocks.length >= 8) break
		}
		const icon = coerceIcon(item.icon)
		return {
			...page,
			nav,
			blocks,
			// The older code paths read sections; they get the blocks with their content.
			sections: blocks.length ? blocks.map((block) => `${block.block}: ${block.content}`) : page.sections,
			...(icon ? { icon } : {}),
		}
	})

	const used = [...new Set(pages.flatMap((page) => (page.blocks ?? []).map((block) => block.block)).filter((block) => block !== CUSTOM))]
	const navbar = source.navbar === "navbar-with-cta" ? "navbar-with-cta" : "navbar-simple"
	const ctaRaw = source.cta && typeof source.cta === "object" ? source.cta as Record<string, unknown> : null
	const ctaPath = typeof ctaRaw?.path === "string" && pages.some((page) => page.path === ctaRaw.path) ? ctaRaw.path : undefined
	const cta = navbar === "navbar-with-cta" && ctaRaw && ctaPath ? { label: text(ctaRaw.label, "Get started", 28), path: ctaPath } : undefined
	// A store with a checkout gets the cart in its navbar (layoutModule), so the cart sheet is the layout's too.
	const cart = layout === "site" && used.some((block) => COMMERCE.has(block)) && used.includes("checkout-form")
	const chrome = layout === "site" ? [cta ? "navbar-with-cta" : "navbar-simple", "footer-simple", ...(cart ? ["cart-sheet"] : [])] : layout === "app" ? ["app-sidebar"] : []
	const design: MinimalDesign = { ...coerceDesign(source.design, knownBlocks), blocks: [...new Set([...chrome, ...used])] }
	const currency = typeof source.currency === "string" && /^[A-Z]{3}$/.test(source.currency) ? source.currency : undefined

	return {
		name: text(source.name, prompt.split(/\s+/).slice(0, 3).join(" ") || "My app", 40),
		tagline: text(source.tagline, "", 140),
		kind,
		layout,
		pages,
		// What the older code paths read; a Minimalist site's real look is the locked theme.
		design: {
			mood: "neutral",
			mode: design.mode === "dark" ? "dark" : "light",
			palette: {
				background: "#ffffff", foreground: "#0a0a0a", card: "#ffffff", cardForeground: "#0a0a0a",
				primary: "#171717", primaryForeground: "#fafafa", secondary: "#f5f5f5", secondaryForeground: "#171717",
				muted: "#f5f5f5", mutedForeground: "#737373", accent: "#f5f5f5", accentForeground: "#171717",
				border: "#e5e5e5", ring: "#a1a1a1",
			},
			fonts: { heading: "Geist", body: "Geist" },
			radius: "md",
		},
		notes: text(source.notes, "", 1_200),
		minimal: { design, navbar: cta ? "navbar-with-cta" : "navbar-simple", footer: "footer-simple", ...(cta ? { cta } : {}), ...(currency ? { currency } : {}) },
	}
}

/** Turns a request into a Minimalist plan. Never throws: an unusable answer still gives a one-page plan. */
export async function planMinimalApp(prompt: string): Promise<AppPlan & { minimal: MinimalPlan }> {
	const blocks = await listBlocks()
	const names = blocks.map((block) => block.name)
	const system = minimalPlannerPrompt(blocks)
	for (let attempt = 1; attempt <= 2; attempt++) {
		try {
			const answer = await complete({ system, user: prompt, label: "plan", timeoutMs: 150_000 })
			return coerceMinimalPlan(extractJson(answer), prompt, names)
		} catch (error) {
			jobLog(`  [ai] Plan attempt ${attempt} unusable: ${(error as Error).message.slice(0, 160)}`, "warn")
		}
	}
	jobLog("Planning failed twice; continuing with a single-page default plan", "warn")
	return coerceMinimalPlan({}, prompt, names)
}

// ── The foundation ──────────────────────────────────────────────────────────

const usesCommerce = (plan: AppPlan) => plan.pages.some((page) => (page.blocks ?? []).some((block) => COMMERCE.has(block.block)))
const checkoutPage = (plan: AppPlan) => plan.pages.find((page) => (page.blocks ?? []).some((block) => block.block === "checkout-form"))

function designModule(plan: AppPlan & { minimal: MinimalPlan }): string {
	const schema = {
		name: plan.name,
		tagline: plan.tagline,
		kind: plan.kind,
		layout: plan.layout,
		pages: plan.pages.map((page) => ({ name: page.name, path: page.path, nav: page.nav ?? null })),
		density: plan.minimal.design.density,
		...(plan.minimal.currency ? { currency: plan.minimal.currency } : {}),
		// Set to true by lib/photos.ts when the site uses Pexels photos; the layout then shows the credit Pexels asks for.
		photoCredit: false,
	}
	return `/**
 * This site's content schema, written by rwaft from the build plan. The look is
 * fixed (src/index.css, from design.json); pages take their names and routes
 * from here, and the navigation shows each page's \`nav\` label.
 */
export const site = ${JSON.stringify(schema, null, "\t")} as const
`
}

const SKIP_LINK = `<a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:text-primary-foreground">Skip to content</a>`
const CREDIT = `{site.photoCredit ? <> · Photos from <a href="https://www.pexels.com" target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-foreground">Pexels</a></> : null}`

export function layoutModule(plan: AppPlan & { minimal: MinimalPlan }): string {
	if (plan.layout === "bare") {
		return `import type { ReactNode } from "react"
import { site } from "../design"

/** No chrome: the page owns the whole screen. */
export default function Layout({ children }: { children: ReactNode }) {
	return (
		<main id="main" className="min-h-dvh">
			{children}
			{site.photoCredit ? (
				<p className="pointer-events-none fixed right-3 bottom-2 text-xs text-muted-foreground">
					Photos from <a href="https://www.pexels.com" target="_blank" rel="noreferrer" className="pointer-events-auto underline underline-offset-4">Pexels</a>
				</p>
			) : null}
		</main>
	)
}
`
	}
	if (plan.layout === "app") {
		const icons = [...new Set(plan.pages.map((page) => (page as PagePlan & { icon?: string }).icon).filter((icon): icon is string => Boolean(icon)))]
		const nav = plan.pages
			.filter((page) => page.nav)
			.map((page) => {
				const icon = (page as PagePlan & { icon?: string }).icon
				return `\t{ label: ${JSON.stringify(page.nav)}, href: ${JSON.stringify(page.path)}${icon ? `, icon: ${icon}` : ""} },`
			})
		return `import type { ReactNode } from "react"
${icons.length ? `import { ${icons.join(", ")} } from "lucide-react"\n` : ""}import { site } from "../design"
import { AppSidebar, type AppNavItem } from "./blocks/app-sidebar"

const nav: AppNavItem[] = [
${nav.join("\n")}
]

export default function Layout({ children }: { children: ReactNode }) {
	return (
		<AppSidebar brand={site.name} nav={nav}>
			${SKIP_LINK.replace('href="#main"', 'href="#main"')}
			<div id="main">{children}</div>
		</AppSidebar>
	)
}
`
	}
	const commerce = usesCommerce(plan)
	const checkout = checkoutPage(plan)
	const navbar = plan.minimal.cta ? { name: "NavbarWithCta", file: "navbar-with-cta" } : { name: "NavbarSimple", file: "navbar-simple" }
	const cart = commerce && checkout
		? ` actions={<CartSheet items={cart.items} currency={CURRENCY} onQuantityChange={cart.setQuantity} onRemove={cart.remove} checkoutHref=${JSON.stringify(checkout.path)} />}`
		: ""
	return `import type { ReactNode } from "react"
import { site } from "../design"
import { ${navbar.name} } from "./blocks/${navbar.file}"
import { FooterSimple } from "./blocks/footer-simple"
${cart ? `import { CartSheet } from "./blocks/cart-sheet"\nimport { useCart } from "./blocks/cart-store"\n` : ""}
/** The navigation: every page that has a nav label, under that label. */
const links = site.pages.filter((page) => page.nav).map((page) => ({ label: page.nav as string, href: page.path }))
${cart ? `const CURRENCY = ${JSON.stringify(plan.minimal.currency ?? "USD")}\n` : ""}
export default function Layout({ children }: { children: ReactNode }) {
${cart ? "\tconst cart = useCart()\n" : ""}	return (
		<div className="flex min-h-dvh flex-col">
			${SKIP_LINK}
			<${navbar.name} brand={site.name} links={links}${plan.minimal.cta ? ` cta={{ label: ${JSON.stringify(plan.minimal.cta.label)}, href: ${JSON.stringify(plan.minimal.cta.path)} }}` : ""}${cart} />
			<main id="main" className="flex-1">
				{children}
			</main>
			<FooterSimple brand={site.name} links={links} note={<>{site.tagline || \`© \${new Date().getFullYear()}\`}${CREDIT}</>} />
		</div>
	)
}
`
}

function indexHtml(plan: AppPlan & { minimal: MinimalPlan }): string {
	return `<!doctype html>
<html lang="en" data-theme-default="${plan.minimal.design.mode}">
  <head>
    ${THEME_SCRIPT}
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)" />
    <meta name="theme-color" content="#0a0a0a" media="(prefers-color-scheme: dark)" />
    <meta name="description" content="${escapeHtml(plan.tagline || plan.name)}" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <title>${escapeHtml(plan.name)}</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="./src/main.tsx"></script>
  </body>
</html>
`
}

/** The name's initial on a near-black tile, white in dark browser chrome. */
function favicon(plan: AppPlan): string {
	const initial = escapeHtml((plan.name.match(/[A-Za-z0-9]/)?.[0] ?? "R").toUpperCase())
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><style>rect{fill:#171717}text{fill:#fafafa}@media (prefers-color-scheme:dark){rect{fill:#fafafa}text{fill:#171717}}</style><rect width="64" height="64" rx="14"/><text x="32" y="43" text-anchor="middle" font-family="ui-sans-serif, system-ui, sans-serif" font-size="34" font-weight="600">${initial}</text></svg>
`
}

/** photo(): what the page writer calls for a product, article or person picture. lib/photos.ts fills PHOTOS before the build. */
export const PHOTO_MODULE = `/**
 * Pictures for products, articles and people, written by rwaft. photo("the
 * item's own name") is a photo of that item, found before the build, or
 * undefined when none matched; ItemImage then shows the muted icon box.
 */
import { PHOTOS } from "./photo-index"

export function photo(query: string): string | undefined {
	return PHOTOS[query.trim().toLowerCase()]
}
`

export const PHOTO_INDEX = "src/lib/photo-index.ts"
export const photoIndexModule = (photos: Record<string, string>) =>
	`// Written by rwaft before each build from the photo("...") calls in src/. Do not edit.\nexport const PHOTOS: Record<string, string> = ${JSON.stringify(photos, null, "\t")}\n`

async function addPackages(projectDir: string): Promise<void> {
	const file = path.join(projectDir, "package.json")
	const pkg = JSON.parse(await fs.readFile(file, "utf-8")) as { dependencies?: Record<string, string> }
	pkg.dependencies = { ...pkg.dependencies }
	for (const [name, version] of Object.entries(MINIMAL_PACKAGES)) pkg.dependencies[name] ??= version
	await fs.writeFile(file, `${JSON.stringify(pkg, null, 2)}\n`, "utf-8")
}

/**
 * Writes a Minimalist site's foundation and copies in every block the plan
 * uses, with the primitives a page may import without a tool call. Returns
 * the files it wrote.
 */
export async function writeMinimalFoundation(projectDir: string, plan: AppPlan & { minimal: MinimalPlan }): Promise<string[]> {
	const files: Record<string, string> = {
		[DESIGN_FILE]: designJson(plan.minimal.design),
		"src/design.ts": designModule(plan),
		"src/App.tsx": appModule(plan),
		"src/components/Layout.tsx": layoutModule(plan),
		"index.html": indexHtml(plan),
		"public/favicon.svg": favicon(plan),
		"src/lib/photos.ts": PHOTO_MODULE,
		[PHOTO_INDEX]: photoIndexModule({}),
	}
	for (const [file, content] of Object.entries(files)) {
		await fs.mkdir(path.dirname(path.join(projectDir, file)), { recursive: true })
		await fs.writeFile(path.join(projectDir, file), content, "utf-8")
	}
	await addPackages(projectDir)
	await writeMinimalTheme(projectDir, plan.minimal.design)

	const copied = new Set<string>()
	const note = (written: string[]) => written.forEach((file) => copied.add(file))
	for (const name of HELPERS) note((await addHelper(projectDir, name)).result.written)
	if (usesCommerce(plan)) note((await addHelper(projectDir, "cart-store")).result.written)
	for (const name of PRIMITIVES) note((await addPrimitive(projectDir, { name })).result.written)
	for (const name of plan.minimal.design.blocks) note((await addBlock(projectDir, name)).result.written)
	jobLog(`Added ${plan.minimal.design.blocks.length} blocks and ${PRIMITIVES.length} primitives: ${plan.minimal.design.blocks.join(", ")}`)
	return [...Object.keys(files), "src/index.css", "src/styles/shadcn.css", ...copied]
}

// ── The page writer ─────────────────────────────────────────────────────────

export const MINIMAL_KIT_REFERENCE = `import { site } from "../design"  // site.name, site.tagline, site.pages[{ name, path, nav }], site.currency
import { Button } from "../components/ui/button"
  // <Button variant="default|outline|secondary|ghost|link|destructive" size="default|sm|lg|icon">; asChild wraps a <Link>
import { Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent, CardFooter } from "../components/ui/card"
import { Badge } from "../components/ui/badge"  // variant="default|secondary|outline|destructive"
import { Input } from "../components/ui/input"
import { Label } from "../components/ui/label"
import { Textarea } from "../components/ui/textarea"
import { Separator } from "../components/ui/separator"
import { cn } from "../lib/utils"  // cn("a", cond && "b")
import { photo } from "../lib/photos"  // photo("stoneware teapot"): a photo of exactly that item, or undefined
import { ItemImage } from "../components/blocks/item-image"
  // <ItemImage src={photo("stoneware teapot")} alt="Stoneware teapot" icon={CupSoda} ratio="square|4/3|video" />: a muted box with the icon when there is no photo
import { Section, SectionHeading, PreviewFrame } from "../components/blocks/section"
  // <Section tone="default|muted"> a marketing band in the 6xl container · <SectionHeading eyebrow? title description? align="start|center" /> · <PreviewFrame label?> a quiet frame for a product preview
import { SmartLink, Actions, type Action } from "../components/blocks/smart-link"
  // <SmartLink href="/shop"> routes inside the site, anything else is an <a> · <Actions actions={[{ label, href }]} />
import { Link } from "react-router-dom"  // <Link to="/about">
import { CupSoda } from "lucide-react"  // any lucide icon: size-4 in UI, size-5 in feature lists`

const MINIMAL_PAGE_RULES = `You write one page of a React 19 + TypeScript + Tailwind CSS v4 site built on shadcn/ui. The project, its design system, its layout and the blocks planned for this page already exist; you return only the files for this page.

OUTPUT: complete files, each wrapped exactly like this, and nothing else (no prose, no markdown fences):
<file path="src/pages/Example.tsx">
...the whole file...
</file>
The page file is required and must be at exactly the path given below. You may add up to 4 helper files (components, hooks, sample data, types) as new files under src/components/<PageComponent>/, src/hooks/ or src/data/. Never write src/App.tsx, src/main.tsx, src/index.css, src/styles/, src/design.ts, src/lib/, src/components/Layout.tsx, src/components/ui/ or src/components/blocks/: they are locked, and only the tools add to the last two.

ALREADY BUILT, import these instead of recreating them (paths are from src/pages/; from src/components/<PageComponent>/ prefix one more "../"):
${MINIMAL_KIT_REFERENCE}
The layout already renders the navigation and the footer (or the app's sidebar) around every page: never add another navbar, sidebar or footer.

BLOCKS: the blocks planned for this page are already in src/components/blocks/, and the brief gives each one's import line and props. Build the page from them in the planned order, passing this product's real content through their props. You may wrap or reorder them; never restyle their internals or copy their code into the page. A "custom" section is yours to build from the primitives.

STATE: games and tools keep their state in React and show numbers from it. Validate input: no empty or junk entries in lists.

CANVAS: a <canvas> can't read classes or CSS variables; ctx.fillStyle = "var(--card)" is ignored and draws black. Read the value first, getComputedStyle(document.documentElement).getPropertyValue("--card").trim(), and draw with that. Paint the background before anything else, and make sure the default pen or player colour stands out against it.

USABILITY: semantic HTML; <button> for actions and <Link> for navigation; a visible <Label> for every field and its error as text under it; alt text that says what an image shows; everything works with the keyboard; responsive from 360px with sm:, md:, lg:; no horizontal scroll (min-w-0 on flex children, overflow-x-auto around wide tables).

CODE: export default function <PageComponent>(). Import every hook you use from "react". TypeScript with no any. Packages available: react, react-router-dom, lucide-react, and what the blocks and primitives already use; nothing else. Type timers as ReturnType<typeof setInterval>. Clean up effects. Keep each file under about 250 lines and split the rest into src/components/<PageComponent>/ files. Write complete code: never truncate, never "...", never placeholders.`

export const MINIMAL_TOOLS_PROMPT = `--- TOOLS ---

You have list_blocks, add_block, list_components and get_component. The planned blocks and the common primitives are already in the project. Call add_block only for a block the page needs beyond the plan, and get_component for a shadcn/ui primitive a section needs (dialog, select, tabs, table, tooltip, dropdown-menu, sheet, ...) instead of writing it yourself. The files are written for you: never output their code. Import them with the returned import line.`

/** The design section, word for word from the design overhaul spec except where this pipeline already made the decision for the page. Kept last. */
export const MINIMAL_DESIGN_SECTION = `# Design system (fixed — do not override)

The project already contains src/index.css with shadcn neutral tokens and the Geist fonts.
You do not choose fonts, colours, radius or shadows. You choose content and composition; design.json is already written.

## Your design decisions
design.json holds this site's mode, brand.hue, brand.use, density and blocks; the brief repeats them. Follow them.
Use list_blocks / add_block for page sections and shadcn primitives for everything inside them.

## Styling rules
- Colour only through token classes: bg-background, bg-card, bg-muted, text-foreground,
  text-muted-foreground, border, bg-primary, bg-brand, text-brand, text-destructive (and text-success, text-warning for state).
- No hex, rgb, hsl or oklch values in components. No arbitrary values like text-[#..] or bg-[..].
- No font-family declarations, no Google Fonts links, no serif or display fonts.
- Headings: font-semibold tracking-tight. Use the type scale classes only:
  display (marketing hero only) text-4xl sm:text-5xl md:text-6xl font-semibold tracking-tighter text-balance;
  section heading text-2xl sm:text-3xl font-semibold tracking-tight text-balance;
  card title text-base font-medium (app) or text-lg font-medium tracking-tight (marketing);
  body text-sm (app) or text-base (marketing), text-muted-foreground for secondary text;
  lead text-lg text-muted-foreground text-pretty max-w-2xl;
  eyebrow font-mono text-xs uppercase tracking-wide text-muted-foreground (at most one per section);
  numbers, code, shortcuts font-mono tabular-nums.
- Layout: container mx-auto max-w-6xl px-6; marketing sections py-20 md:py-28; app pages gap-6, cards p-6 (p-4 when compact).
  Radius only rounded-md, rounded-lg, rounded-xl, and rounded-full for avatars and pills.
- Icons: lucide-react, size-4 in UI, size-5 in feature lists. No emoji.
- Surfaces: border + bg-card. shadow-sm at most. No gradients on text, no glow, no blur cards.
  The only backdrops: bg-grid or bg-brand-fade, once, behind a hero.

## Theme through content, not style
If the prompt names a mood (retro, luxury, hacker, cosy), express it in the copy, the sample data,
the icons and the layout of the main tool. Never by changing fonts or the palette.

## Structure
- A tool or game opens directly on the tool. A product site opens on a hero that shows the product.
- Nav labels are destinations for visitors, never internal page names.
- No two consecutive sections use the same block. One hero per page.

## Copy
Plain and specific. Headlines are at most 8 words and say what it does. Buttons are verbs.
Never use: curated, crafted, intentional, deliberate, seamless, elevate, unleash, frictionless,
tactical, effortless, next-gen, supercharge. No fake testimonials, logos or metrics.

## Images
Only for products, articles or people, searched by the item's name. Otherwise a bg-muted box
with a lucide icon. Never random photos, never photo backgrounds behind text.`

/** The Minimalist page writer's system prompt: the rules, the tools, then the design section, last. */
export function minimalPageSystemPrompt(): string {
	return [MINIMAL_PAGE_RULES, MINIMAL_TOOLS_PROMPT, MINIMAL_DESIGN_SECTION].join("\n\n")
}

const layoutLine = (plan: AppPlan) =>
	plan.layout === "bare" ? "full screen, no navigation" : plan.layout === "app" ? "an app in a sidebar shell" : "a site with a navbar and a footer"

/** One page's brief: the plan as it concerns this page, and each planned block's import line and props. */
export async function minimalPageBrief(plan: AppPlan & { minimal?: MinimalPlan }, page: PagePlan, prompt: string): Promise<string> {
	const blocks = await loadBlocks()
	const design = plan.minimal?.design
	const lines = [
		`The user asked for: ${prompt}`,
		"",
		`Product: ${plan.name}${plan.tagline ? ` · ${plan.tagline}` : ""} (a ${plan.kind}: ${layoutLine(plan)})`,
		design ? `design.json: default mode ${design.mode} (both modes must work) · brand ${design.brand.hue === null ? "none (pure neutral)" : `hue ${design.brand.hue}, used as ${design.brand.use}`} · density ${design.density}` : "",
		`Pages (link to them with <Link to>): ${plan.pages.map((item) => `${item.name} → ${item.path}${item.nav ? ` (nav "${item.nav}")` : ""}`).join(", ")}`,
		plan.notes ? `Shared data and behaviour: ${plan.notes}` : "",
		plan.minimal?.currency ? `Prices are in ${plan.minimal.currency}.` : "",
		usesCommerce(plan) ? `The cart is shared by every page: import { useCart } from "../components/blocks/cart-store"; const cart = useCart(); cart.add(product, quantity?, variant?), cart.items, cart.setQuantity(id, n), cart.remove(id), cart.clear(). The navbar already shows it.` : "",
		"",
		`Write the page "${page.name}" at ${page.path}. Component name: ${page.component}. File: src/pages/${page.component}.tsx.`,
		`Purpose: ${page.purpose}`,
	]
	const planned = page.blocks ?? []
	if (planned.length > 0) {
		lines.push("Blocks, in order (the files are already in the project):")
		for (const [index, entry] of planned.entries()) {
			const block = blocks.get(entry.block)
			if (!block) {
				lines.push(`${index + 1}. custom section, built from the primitives: ${entry.content}`)
				continue
			}
			const component = exportedNames(block.source, `${block.name}.tsx`).find((name) => /^[A-Z]/.test(name) && block.source.includes(`export function ${name}`))
			lines.push(`${index + 1}. ${block.name}: ${entry.content}`, `   import { ${component} } from "../components/blocks/${block.name}"`, block.props.split("\n").map((line) => `   ${line}`).join("\n"))
		}
	} else if (page.sections.length) {
		lines.push(`Sections, in order:\n${page.sections.map((section, index) => `${index + 1}. ${section}`).join("\n")}`)
	}
	return lines.filter((line) => line !== "").join("\n")
}

// ── Follow-up changes ───────────────────────────────────────────────────────

/** Every block with its import line and props, for a change: it has no tools, and any block it imports is copied in. */
export async function blockLibraryReference(): Promise<string> {
	const lines: string[] = []
	for (const block of (await loadBlocks()).values()) {
		if (block.internal || LAYOUT_BLOCKS.has(block.name)) continue
		const component = exportedNames(block.source, `${block.name}.tsx`).find((name) => /^[A-Z]/.test(name) && block.source.includes(`export function ${name}`))
		lines.push(`${block.name}: ${block.description}\nimport { ${component} } from "../components/blocks/${block.name}"\n${block.props}`)
	}
	return lines.join("\n\n")
}

const MINIMAL_EDIT_RULES = `You change an existing React 19 + TypeScript + Tailwind CSS v4 site built on shadcn/ui, in rwaft's Minimalist design system. You get the site's source files and one change the user wants. Make that change completely, and leave everything else as it is.

OUTPUT: only the files you change or add, each complete and wrapped exactly like this, and nothing else (no prose, no markdown fences):
<file path="src/pages/Example.tsx">
...the whole file...
</file>
To delete a file: <delete path="src/components/Old.tsx" />
Never return a file you did not change. Never return part of a file, a diff, "..." or "rest unchanged": a returned file replaces the old one entirely.

HOW THIS SITE IS BUILT:
- src/App.tsx is the router: one <Route> per page; each page is src/pages/<Component>.tsx with \`export default function <Component>()\`. src/design.ts exports \`site\` (name, tagline, pages[{ name, path, nav }]); the navigation shows every page whose nav is a label. To add a page: write src/pages/<Component>.tsx, add its <Route> in src/App.tsx, and add { name, path, nav } to site.pages (nav: the label a visitor clicks, or null for a page reached from inside another).
- design.json holds the only design choices: mode (light, dark or system: the default; both modes always work), brand { hue: 0-360 or null, use: none, accent or primary }, density (compact or comfortable) and blocks. To change the colour, the default mode or the density, edit design.json and nothing else: rwaft writes src/index.css from it. Never return src/index.css or src/styles/.
- Locked, shown only by their exports: src/components/ui/ (shadcn's primitives), src/components/blocks/ (the block library), src/lib/ (cn, photo()). Never return them; use them. Any block from the library and any shadcn primitive can be imported by its path ("../components/blocks/<name>", "../components/ui/<name>" as seen from src/pages/): one not in the project yet is copied in for you.
- Kit (import paths as seen from src/pages/):
${MINIMAL_KIT_REFERENCE}

RULES:
- Change only what the request needs. Keep existing copy, layout, behaviour and design unless the request is about them.
- Pages are built from blocks: pass content through their props; never restyle a block's internals or paste its code into a page.
- Content: real, specific copy that fits the product. Never lorem ipsum or TODO. Never invent testimonials, reviews, ratings, customer logos or metrics. Sample emails use the .example domain. Pictures only for products, articles and people, through <ItemImage src={photo("the item's own name")} icon={...} />.
- Usability: <button> for actions, <Link> for navigation, a visible <Label> for every field, alt text that says what an image shows, responsive from 360px.
- Code: TypeScript with no any. Import every hook you use from "react". Packages: react, react-router-dom, lucide-react and what the blocks and primitives use; nothing else. Keep each file under about 250 lines; put new pieces in new files under src/components/ or src/hooks/.
- Paths: only files under src/, index.html and design.json. Never change src/main.tsx.`

/** The Minimalist change's system prompt: the rules, then the design section, last. */
export const minimalEditSystemPrompt = () => [MINIMAL_EDIT_RULES, MINIMAL_DESIGN_SECTION].join("\n\n")
