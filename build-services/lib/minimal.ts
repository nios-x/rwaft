import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

/**
 * The Minimalist design system: every Minimalist site wears the same neutral
 * shadcn/Vercel look, and its identity comes from its content. The model
 * chooses four things, recorded in design.json at the project root:
 *
 *   mode     light | dark | system   the default; both modes always work
 *   brand    { hue: 0-360 | null, use: none | accent | primary }
 *   density  compact | comfortable   app UI or marketing spacing
 *   blocks   names from the block registry (lib/blocks.ts)
 *
 * Everything else is locked: src/index.css is written by this file, from
 * design.json, before every build, so an edit to it never survives. Fonts are
 * Geist and Geist Mono from fontsource (no Google Fonts request), colours are
 * shadcn's neutral base plus one generated --brand, and status colours.
 */

export type ThemeMode = "light" | "dark" | "system"
export type BrandUse = "none" | "accent" | "primary"
export type Density = "compact" | "comfortable"

export interface MinimalDesign {
	mode: ThemeMode
	brand: { hue: number | null; use: BrandUse }
	density: Density
	blocks: string[]
}

export const DESIGN_FILE = "design.json"
export const GLOBAL_CSS = "src/index.css"
/** shadcn's base CSS (its custom variants and keyframes), vendored like the shadcn mode does. */
export const SHADCN_BASE_CSS = "src/styles/shadcn.css"
const SHADCN_TAILWIND = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "registry", "shadcn", "tailwind.css")

const MODES: ThemeMode[] = ["light", "dark", "system"]
const USES: BrandUse[] = ["none", "accent", "primary"]
const DENSITIES: Density[] = ["compact", "comfortable"]

export const DEFAULT_DESIGN: MinimalDesign = { mode: "light", brand: { hue: null, use: "none" }, density: "comfortable", blocks: [] }

/** npm packages the locked CSS imports, at the versions the worker image caches. */
export const MINIMAL_PACKAGES: Record<string, string> = {
	"@fontsource-variable/geist": "5.3.1",
	"@fontsource-variable/geist-mono": "5.3.1",
	"tw-animate-css": "1.4.0",
	// Prose for article-layout (lib/blocks.ts).
	"@tailwindcss/typography": "0.5.20",
}

// ── design.json ─────────────────────────────────────────────────────────────

const isHue = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 360

/**
 * What is wrong with a design.json, one line per problem; empty when valid.
 * `knownBlocks` is the block registry's names; left out, names are not checked.
 */
export function designProblems(raw: unknown, knownBlocks?: readonly string[]): string[] {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return ["design.json must be a JSON object"]
	const design = raw as Record<string, unknown>
	const problems: string[] = []
	if (!MODES.includes(design.mode as ThemeMode)) problems.push(`mode must be one of ${MODES.join(", ")}`)
	const brand = design.brand as Record<string, unknown> | undefined
	if (!brand || typeof brand !== "object") problems.push("brand must be an object: { \"hue\": 0-360 or null, \"use\": \"none\" | \"accent\" | \"primary\" }")
	else {
		if (brand.hue !== null && !isHue(brand.hue)) problems.push("brand.hue must be a number from 0 to 360, or null for pure neutral")
		if (!USES.includes(brand.use as BrandUse)) problems.push(`brand.use must be one of ${USES.join(", ")}`)
	}
	if (!DENSITIES.includes(design.density as Density)) problems.push(`density must be one of ${DENSITIES.join(", ")}`)
	if (!Array.isArray(design.blocks) || design.blocks.some((block) => typeof block !== "string")) problems.push("blocks must be an array of block names")
	else if (knownBlocks) {
		const unknown = design.blocks.filter((block) => !knownBlocks.includes(block as string))
		if (unknown.length > 0) problems.push(`blocks not in the registry: ${unknown.join(", ")}`)
	}
	return problems
}

/** A usable design from whatever was given: each invalid field falls back to its default, never throws. */
export function coerceDesign(raw: unknown, knownBlocks?: readonly string[]): MinimalDesign {
	const design = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
	const brand = (design.brand && typeof design.brand === "object" ? design.brand : {}) as Record<string, unknown>
	const hue = isHue(brand.hue) ? Math.round(brand.hue) : null
	const blocks = Array.isArray(design.blocks)
		? [...new Set(design.blocks.filter((block): block is string => typeof block === "string" && (!knownBlocks || knownBlocks.includes(block))))]
		: []
	return {
		mode: MODES.includes(design.mode as ThemeMode) ? design.mode as ThemeMode : DEFAULT_DESIGN.mode,
		// No hue means no brand colour, whatever `use` says.
		brand: { hue, use: hue === null ? "none" : USES.includes(brand.use as BrandUse) ? brand.use as BrandUse : "accent" },
		density: DENSITIES.includes(design.density as Density) ? design.density as Density : DEFAULT_DESIGN.density,
		blocks,
	}
}

export const designJson = (design: MinimalDesign) => `${JSON.stringify(design, null, 2)}\n`

export async function readDesign(projectDir: string): Promise<{ design: MinimalDesign; raw: unknown; problems: string[] } | null> {
	const text = await fs.readFile(path.join(projectDir, DESIGN_FILE), "utf-8").catch(() => null)
	if (text === null) return null
	let raw: unknown
	try {
		raw = JSON.parse(text)
	} catch (error) {
		return { design: DEFAULT_DESIGN, raw: null, problems: [`design.json is not valid JSON: ${(error as Error).message}`] }
	}
	return { design: coerceDesign(raw), raw, problems: designProblems(raw) }
}

/** A Minimalist site is one with a design.json: set up by writeMinimalFoundation, kept by follow-up changes. */
export const isMinimalSite = (projectDir: string) => fs.access(path.join(projectDir, DESIGN_FILE)).then(() => true, () => false)

// ── The locked CSS ──────────────────────────────────────────────────────────

/** --brand for each mode. The hue is the only free variable; lightness and chroma are fixed so it reads on both backgrounds. */
export function brandValues(hue: number | null): { light: string; dark: string; lightForeground: string; darkForeground: string } {
	if (hue === null) return { light: "oklch(0.205 0 0)", dark: "oklch(0.922 0 0)", lightForeground: "oklch(0.985 0 0)", darkForeground: "oklch(0.205 0 0)" }
	return { light: `oklch(0.55 0.2 ${hue})`, dark: `oklch(0.7 0.17 ${hue})`, lightForeground: "oklch(0.985 0 0)", darkForeground: "oklch(0.145 0 0)" }
}

/** The declarations brand.use adds after the locked ones in a mode's block. */
function brandUse(design: MinimalDesign): string[] {
	if (design.brand.hue === null || design.brand.use === "none") return []
	// accent: links, the focus ring and one highlight per screen.
	const accent = ["--ring: var(--brand);", "--sidebar-ring: var(--brand);"]
	if (design.brand.use === "accent") return accent
	// primary: the primary button too. Never whole section backgrounds; that is a rule for the pages.
	return [...accent, "--primary: var(--brand);", "--primary-foreground: var(--brand-foreground);", "--sidebar-primary: var(--brand);", "--sidebar-primary-foreground: var(--brand-foreground);"]
}

const COLOR_TOKENS = [
	"background", "foreground", "card", "card-foreground", "popover", "popover-foreground",
	"primary", "primary-foreground", "secondary", "secondary-foreground", "muted", "muted-foreground",
	"accent", "accent-foreground", "destructive", "success", "warning", "border", "input", "ring",
	"brand", "brand-foreground",
	"chart-1", "chart-2", "chart-3", "chart-4", "chart-5",
	"sidebar", "sidebar-foreground", "sidebar-primary", "sidebar-primary-foreground",
	"sidebar-accent", "sidebar-accent-foreground", "sidebar-border", "sidebar-ring",
]

/** src/index.css for a Minimalist site. Same for every site except the brand lines and the mode's colour-scheme. */
export function minimalIndexCss(design: MinimalDesign): string {
	const brand = brandValues(design.brand.hue)
	const extra = brandUse(design)
	const indent = (lines: string[]) => lines.map((line) => `\t${line}`).join("\n")
	return `/* Locked by rwaft: the Minimalist design system (shadcn's neutral base on
   Tailwind v4, Geist and Geist Mono). This file is written again from
   design.json before every build, so changes here are lost: change design.json
   (mode, brand, density) instead, and style pages with the token classes. */
@import "tailwindcss";
@import "tw-animate-css";
@import "@fontsource-variable/geist";
@import "@fontsource-variable/geist-mono";
@import "./styles/shadcn.css";
@plugin "@tailwindcss/typography";

@custom-variant dark (&:is(.dark *));

:root {
	--radius: 0.625rem;
	--background: oklch(1 0 0);
	--foreground: oklch(0.145 0 0);
	--card: oklch(1 0 0);
	--card-foreground: oklch(0.145 0 0);
	--popover: oklch(1 0 0);
	--popover-foreground: oklch(0.145 0 0);
	--primary: oklch(0.205 0 0);
	--primary-foreground: oklch(0.985 0 0);
	--secondary: oklch(0.97 0 0);
	--secondary-foreground: oklch(0.205 0 0);
	--muted: oklch(0.97 0 0);
	--muted-foreground: oklch(0.556 0 0);
	--accent: oklch(0.97 0 0);
	--accent-foreground: oklch(0.205 0 0);
	--destructive: oklch(0.577 0.245 27.325);
	--success: oklch(0.627 0.194 149.214);
	--warning: oklch(0.666 0.179 58.318);
	--border: oklch(0.922 0 0);
	--input: oklch(0.922 0 0);
	--ring: oklch(0.708 0 0);
	--chart-1: oklch(0.646 0.222 41.116);
	--chart-2: oklch(0.6 0.118 184.704);
	--chart-3: oklch(0.398 0.07 227.392);
	--chart-4: oklch(0.828 0.189 84.429);
	--chart-5: oklch(0.769 0.188 70.08);
	--sidebar: oklch(0.985 0 0);
	--sidebar-foreground: oklch(0.145 0 0);
	--sidebar-primary: oklch(0.205 0 0);
	--sidebar-primary-foreground: oklch(0.985 0 0);
	--sidebar-accent: oklch(0.97 0 0);
	--sidebar-accent-foreground: oklch(0.205 0 0);
	--sidebar-border: oklch(0.922 0 0);
	--sidebar-ring: oklch(0.708 0 0);
	/* Brand, from design.json (hue ${design.brand.hue ?? "null"}, use ${design.brand.use}). */
	--brand: ${brand.light};
	--brand-foreground: ${brand.lightForeground};
${indent(extra)}}

.dark {
	--background: oklch(0.145 0 0);
	--foreground: oklch(0.985 0 0);
	--card: oklch(0.205 0 0);
	--card-foreground: oklch(0.985 0 0);
	--popover: oklch(0.205 0 0);
	--popover-foreground: oklch(0.985 0 0);
	--primary: oklch(0.922 0 0);
	--primary-foreground: oklch(0.205 0 0);
	--secondary: oklch(0.269 0 0);
	--secondary-foreground: oklch(0.985 0 0);
	--muted: oklch(0.269 0 0);
	--muted-foreground: oklch(0.708 0 0);
	--accent: oklch(0.269 0 0);
	--accent-foreground: oklch(0.985 0 0);
	--destructive: oklch(0.704 0.191 22.216);
	--success: oklch(0.723 0.219 149.579);
	--warning: oklch(0.828 0.189 84.429);
	--border: oklch(1 0 0 / 10%);
	--input: oklch(1 0 0 / 15%);
	--ring: oklch(0.556 0 0);
	--chart-1: oklch(0.488 0.243 264.376);
	--chart-2: oklch(0.696 0.17 162.48);
	--chart-3: oklch(0.769 0.188 70.08);
	--chart-4: oklch(0.627 0.265 303.9);
	--chart-5: oklch(0.645 0.246 16.439);
	--sidebar: oklch(0.205 0 0);
	--sidebar-foreground: oklch(0.985 0 0);
	--sidebar-primary: oklch(0.922 0 0);
	--sidebar-primary-foreground: oklch(0.205 0 0);
	--sidebar-accent: oklch(0.269 0 0);
	--sidebar-accent-foreground: oklch(0.985 0 0);
	--sidebar-border: oklch(1 0 0 / 10%);
	--sidebar-ring: oklch(0.556 0 0);
	--brand: ${brand.dark};
	--brand-foreground: ${brand.darkForeground};
${indent(extra)}}

@theme inline {
	--font-sans: "Geist Variable", "Geist", ui-sans-serif, system-ui, sans-serif;
	--font-mono: "Geist Mono Variable", "Geist Mono", ui-monospace, monospace;
	--radius-sm: calc(var(--radius) - 4px);
	--radius-md: calc(var(--radius) - 2px);
	--radius-lg: var(--radius);
	--radius-xl: calc(var(--radius) + 4px);
${COLOR_TOKENS.map((token) => `\t--color-${token}: var(--${token});`).join("\n")}
}

@layer base {
	* {
		@apply border-border outline-ring/50;
	}
	:root {
		color-scheme: light;
	}
	.dark {
		color-scheme: dark;
	}
	body {
		@apply bg-background font-sans text-foreground antialiased;
	}
	/* In-page links land below the sticky header, not under it. */
	[id] {
		scroll-margin-top: 5rem;
	}
	a, button, [role="button"], input, label, select, textarea {
		touch-action: manipulation;
	}
}

/* The two backdrops a hero may use, and nothing else. */
@utility bg-grid {
	background-image: linear-gradient(to right, var(--border) 1px, transparent 1px), linear-gradient(to bottom, var(--border) 1px, transparent 1px);
	background-size: 2.5rem 2.5rem;
	mask-image: radial-gradient(ellipse at center, black 30%, transparent 75%);
}

@utility bg-brand-fade {
	background-image: radial-gradient(ellipse 80% 60% at 50% 0%, color-mix(in oklab, var(--brand) 10%, transparent), transparent);
}

@media (prefers-reduced-motion: reduce) {
	*, *::before, *::after {
		animation-duration: 0.01ms !important;
		animation-iteration-count: 1 !important;
		transition-duration: 0.01ms !important;
		scroll-behavior: auto !important;
	}
}
`
}

// ── index.html ──────────────────────────────────────────────────────────────

/**
 * Sets the .dark class before the first paint: the visitor's own choice (the
 * navbar's theme toggle stores it), otherwise the site's default from
 * design.json, which sits on <html data-theme-default>.
 */
export const THEME_SCRIPT = `<script>(function(){var d=document.documentElement,t=null;try{t=localStorage.getItem("theme")}catch(e){}t=t||d.getAttribute("data-theme-default")||"light";d.classList.toggle("dark",t==="dark"||(t==="system"&&matchMedia("(prefers-color-scheme: dark)").matches))})()</script>`

/** index.html's <html> tag carries the default mode; this keeps it in step with design.json. */
export function withThemeDefault(html: string, mode: ThemeMode): string {
	const tag = /<html\b[^>]*>/i.exec(html)
	if (!tag) return html
	const updated = /\sdata-theme-default=["'][^"']*["']/.test(tag[0])
		? tag[0].replace(/\sdata-theme-default=["'][^"']*["']/, ` data-theme-default="${mode}"`)
		: tag[0].replace(/>$/, ` data-theme-default="${mode}">`)
	let result = html.replace(tag[0], updated)
	if (!result.includes(`getAttribute("data-theme-default")`)) result = result.replace(/<head>/i, (head) => `${head}\n    ${THEME_SCRIPT}`)
	return result
}

/**
 * The locked files, from design.json: src/index.css, shadcn's base CSS and the
 * default mode on index.html. Runs when the site is set up and again before
 * every build. Returns the design it applied.
 */
export async function writeMinimalTheme(projectDir: string, design?: MinimalDesign): Promise<MinimalDesign> {
	const applied = design ?? (await readDesign(projectDir))?.design ?? DEFAULT_DESIGN
	const write = async (file: string, content: string) => {
		await fs.mkdir(path.dirname(path.join(projectDir, file)), { recursive: true })
		await fs.writeFile(path.join(projectDir, file), content, "utf-8")
	}
	await write(GLOBAL_CSS, minimalIndexCss(applied))
	await write(SHADCN_BASE_CSS, `/* shadcn's tailwind.css (MIT), copied as is by rwaft. Locked. */\n\n${await fs.readFile(SHADCN_TAILWIND, "utf-8")}`)
	const htmlFile = path.join(projectDir, "index.html")
	const html = await fs.readFile(htmlFile, "utf-8").catch(() => null)
	if (html !== null) {
		const updated = withThemeDefault(html, applied.mode)
		if (updated !== html) await fs.writeFile(htmlFile, updated, "utf-8")
	}
	return applied
}
