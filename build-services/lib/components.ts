import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { ChatCompletionTool } from "openai/resources/chat/completions"
import type { ToolSet } from "./ai.ts"
import { toPackageName } from "./deps.ts"
import { jobLog } from "./joblog.ts"
import { recordGetComponent, recordListComponents } from "./metrics.ts"

/**
 * Ready-made components for the page writer, as two tools, from one of two
 * pinned registries: shadcn/ui (the console's "shadcn" choice) or orza
 * (lib/orza.ts, the "orza" choice):
 *
 *   list_components()           names and one-line descriptions
 *   get_component({ name, path? })
 *                               copies the component, and every component it
 *                               depends on, into the project
 *
 * The model gets a primitive (dialog, select, calendar, ...) that is known to
 * work without spending output tokens writing it. Files come from the pinned
 * copy of the registry in registry/shadcn/ (scripts/sync-shadcn-registry.ts),
 * so nothing is fetched while a site is generated, and they are written as the
 * registry has them: only `@/...` imports are rewritten so they resolve here.
 * orza's pinned copy is registry/orza/ (scripts/sync-orza-registry.ts); every
 * difference between the two is in its Registry below.
 *
 * Off unless the build asks (the console's choice) or ENABLE_COMPONENT_TOOLS
 * says so. Off, nothing in this file runs.
 */

export const componentToolsEnabled = () => process.env.ENABLE_COMPONENT_TOOLS === "true"

/** A build's own choice (the console's toggle) wins; a request that made none gets ENABLE_COMPONENT_TOOLS. */
export const resolveComponentTools = (requested: boolean | undefined) => requested ?? componentToolsEnabled()

/**
 * The console's choice for a new app: Minimalist (the default: the locked
 * neutral design system and its blocks, lib/minimal-site.ts), shadcn/ui's
 * components on the planner's own design, or orza's (the whole site). "off",
 * the planner's design with no components, is what older clients asked for
 * with componentTools: false.
 */
export type ComponentMode = "minimalist" | "shadcn" | "orza" | "off"
export const COMPONENT_MODES: readonly ComponentMode[] = ["minimalist", "shadcn", "orza", "off"]
export const isComponentMode = (value: unknown): value is ComponentMode => COMPONENT_MODES.includes(value as ComponentMode)

/**
 * A build's mode: its own choice wins, `true`/`false` being the older boolean
 * form (shadcn or off). A request that made none gets COMPONENT_MODE, then the
 * older ENABLE_COMPONENT_TOOLS=true (shadcn), then Minimalist.
 */
export function resolveComponentMode(requested: ComponentMode | boolean | undefined): ComponentMode {
	if (requested === true) return "shadcn"
	if (requested === false) return "off"
	if (requested) return requested
	const configured = process.env.COMPONENT_MODE?.trim()
	if (isComponentMode(configured)) return configured
	return componentToolsEnabled() ? "shadcn" : "minimalist"
}

const REGISTRY_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "registry")
export const REGISTRY_DIR = path.join(REGISTRY_ROOT, "shadcn")
export const ORZA_REGISTRY_DIR = path.join(REGISTRY_ROOT, "orza")
/** Default home of orza's ui items; its blocks go in blocks/ under it and its libs in src/lib/. */
export const ORZA_DIR = "src/components/orza"
/** Default home of every component. Not src/components/ui/: that is the site's own kit (lib/foundation.ts). */
export const COMPONENT_DIR = "src/components/shadcn"
export const UTILS_FILE = "src/lib/utils.ts"
export const GLOBAL_CSS = "src/index.css"
export const BASE_CSS_FILE = `${COMPONENT_DIR}/shadcn.css`
export const THEME_CSS_FILE = `${COMPONENT_DIR}/theme.css`
export const CSS_MARKER = "/* shadcn base vars (added by get_component) */"
/** The returned import line is as seen from a page, like the kit reference pages already get. */
const IMPORTER = "src/pages/Page.tsx"
/** Foundation files and the site's own kit: a component never lands on them. */
const RESERVED = new Set(["src/main.tsx", "src/App.tsx", "src/design.ts", "src/components/Layout.tsx", UTILS_FILE])
const RESERVED_DIR = "src/components/ui/"

/** A problem the model can fix by calling again differently. Returned to it, never thrown out of the tool. */
export class ComponentToolError extends Error {}

// ── Registry ────────────────────────────────────────────────────────────────

export interface RegistryFile {
	path: string
	content: string
	type: string
}

export interface RegistryItem {
	name: string
	type: string
	dependencies?: string[]
	registryDependencies?: string[]
	files?: RegistryFile[]
}

export interface ComponentSummary {
	name: string
	description: string
}

/** CSS a get_component call set up for its registry, once per project. */
interface CssOutcome {
	added: boolean
	files: string[]
	tokens: string[]
}

/** Everything that differs between the shadcn and orza copies. */
export interface Registry {
	name: "shadcn" | "orza" | "minimalist"
	/** The pinned copy: <name>.json per item, index.json, npm-versions.json. */
	dir: string
	/** Default home of a component, as the path validator's hint shows it. */
	componentDir: string
	/** Aliased imports in this registry's source; capture 2 is the imported file's base name. */
	alias: RegExp
	/** The item an aliased base name belongs to. */
	itemFor(base: string): string
	/** A registryDependencies entry as an item name; null for one with nothing to copy (orza's theme). */
	dependency(spec: string): string | null
	/** Where a file goes when neither the model nor an earlier call chose. */
	defaultTarget(item: RegistryItem, file: RegistryFile, fileName: string): string
	/** Packages every call makes sure of, beyond what the files import. */
	basePackages: string[]
	/** What to re-run when a package has no pinned version. */
	syncScript: string
	/** The registry's base CSS, set up once per project. */
	ensureCss(root: string): Promise<CssOutcome>
	/** Rewrites a file's source as it is copied, after its imports (orza's token names). */
	transform?(source: string): Promise<string>
	tools: ChatCompletionTool[]
	/** Items this registry has beyond its JSON copy (the Minimalist blocks); null for a name it does not have. */
	load?(name: string): Promise<RegistryItem | null>
	/** Pinned versions for packages only those extra items use. */
	extraVersions?: Record<string, string>
}

const jsonCache = new Map<string, Promise<unknown>>()

function readRegistryJson<T>(registry: Registry, file: string): Promise<T> {
	const key = path.join(registry.dir, file)
	let cached = jsonCache.get(key)
	if (!cached) {
		cached = fs.readFile(key, "utf-8").then((text) => JSON.parse(text) as unknown)
		cached.catch(() => jsonCache.delete(key))
		jsonCache.set(key, cached)
	}
	return cached as Promise<T>
}

export const listComponents = (registry: Registry = SHADCN) => readRegistryJson<ComponentSummary[]>(registry, "index.json")

export async function loadItem(name: string, registry: Registry = SHADCN): Promise<RegistryItem> {
	if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new ComponentToolError(`Invalid component name "${name}"`)
	const extra = await registry.load?.(name)
	if (extra) return extra
	try {
		return await readRegistryJson<RegistryItem>(registry, `${name}.json`)
	} catch {
		throw new ComponentToolError(`The registry has no item "${name}"`)
	}
}

/** "react-day-picker@latest" -> "react-day-picker"; "@base-ui/react" stays as it is. */
export const packageName = (spec: string) => {
	const at = spec.indexOf("@", 1)
	return at === -1 ? spec : spec.slice(0, at)
}

/**
 * npm packages a file imports. An item's `dependencies` are not the whole list:
 * shadcn's CLI installs a style's base packages (class-variance-authority,
 * lucide-react, ...) once at init, so button.tsx imports cva without declaring
 * it. The imports themselves are the only complete list.
 */
export function importedPackages(source: string): string[] {
	const names = new Set<string>()
	for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"']+)["']/g)) {
		const name = toPackageName(match[1]!)
		if (name) names.add(name)
	}
	return [...names]
}

// ── Names ───────────────────────────────────────────────────────────────────

function editDistance(a: string, b: string): number {
	const row = Array.from({ length: b.length + 1 }, (_, index) => index)
	for (let i = 1; i <= a.length; i++) {
		let diagonal = row[0]!
		row[0] = i
		for (let j = 1; j <= b.length; j++) {
			const above = row[j]!
			row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1))
			diagonal = above
		}
	}
	return row[b.length]!
}

/** The likeliest intended names: names containing the query (or contained by it) first, e.g. "menu" -> "dropdown-menu", then by spelling. */
export function closestNames(query: string, names: string[], limit = 5): string[] {
	const score = (name: string) => (name.includes(query) || query.includes(name) ? 0 : 1) * 100 + editDistance(query, name)
	return [...names].sort((a, b) => score(a) - score(b) || a.localeCompare(b)).slice(0, limit)
}

// ── Paths ───────────────────────────────────────────────────────────────────

/**
 * A path the model asked for, normalised, or a ComponentToolError saying why
 * not. Inside src/ because that is what the app's tsconfig covers and where
 * the page writer works; never on a foundation file or in the site's own kit.
 */
export function validateTargetPath(input: unknown, extension: string, registry: Registry = SHADCN): string {
	if (typeof input !== "string" || !input.trim()) throw new ComponentToolError("path must be a non-empty string")
	const value = input.trim()
	if (value.includes("\\") || value.includes("\0")) throw new ComponentToolError(`path "${value}" must use forward slashes`)
	if (value.startsWith("/") || value.startsWith("~") || /^[a-zA-Z]:/.test(value)) {
		throw new ComponentToolError(`path "${value}" must be relative to the project root, e.g. "src/components/Booking/dialog.tsx"`)
	}
	if (value.includes("..")) throw new ComponentToolError(`path "${value}" must not contain ".."`)
	const normalized = path.posix.normalize(value.replace(/^(\.\/)+/, ""))
	if (!/\.tsx?$/.test(normalized)) throw new ComponentToolError(`path "${value}" must end in .tsx or .ts`)
	if (!normalized.endsWith(extension)) throw new ComponentToolError(`This component is a ${extension} file: end the path in ${extension}`)
	if (!normalized.startsWith("src/")) throw new ComponentToolError(`path "${value}" must be inside src/, e.g. "src/components/Booking/dialog.tsx"`)
	if (RESERVED.has(normalized) || normalized.startsWith(RESERVED_DIR)) {
		throw new ComponentToolError(`${normalized} belongs to the site's foundation. Choose another path, or omit path for ${registry.componentDir}/<name>${extension}`)
	}
	return normalized
}

/** Absolute path for a project-relative one, refusing anything that escapes the project. */
function insideProject(root: string, relative: string): string {
	const resolved = path.resolve(root, relative)
	if (!resolved.startsWith(`${root}${path.sep}`)) throw new ComponentToolError(`path "${relative}" is outside the project`)
	return resolved
}

/** "./x" or "../x/y" from one project file to another, without a .ts/.tsx extension (others are kept). */
export function relativeSpecifier(fromFile: string, target: string): string {
	const relative = path.posix.relative(path.posix.dirname(fromFile), target).replace(/\.tsx?$/, "")
	return relative.startsWith(".") ? relative : `./${relative}`
}

// ── Source ──────────────────────────────────────────────────────────────────

/** Aliased imports in registry source: @/registry/<style>/ui/button, @/components/ui/button, @/hooks/use-mobile, @/lib/utils. */
const ALIAS = /(["'])@\/(?:registry\/[\w-]+\/)?(?:ui|components\/ui|hooks|lib)\/([\w-]+)\1/g

/** Aliased imports in orza's source: @/lib/orza-utils (the utils item), @/registry/orza/ui/button, @/registry/orza/components/blocks/deck-section. */
const ORZA_ALIAS = /(["'])@\/(?:lib|registry\/orza\/(?:ui|components\/blocks))\/([\w-]+)\1/g

/** Points every aliased import at where that item actually is in this project. Unknown ones are left alone. */
export function rewriteImports(source: string, fromFile: string, locate: (name: string) => string | undefined, registry: Registry = SHADCN): string {
	return source.replace(registry.alias, (whole, quote: string, base: string) => {
		const target = locate(registry.itemFor(base))
		return target ? `${quote}${relativeSpecifier(fromFile, target)}${quote}` : whole
	})
}

const aliasedNames = (item: RegistryItem, registry: Registry) =>
	(item.files ?? []).flatMap((file) => [...file.content.matchAll(registry.alias)].map((match) => registry.itemFor(match[2]!)))

/** Runtime exports, read by Bun's parser (type-only exports are not importable values, so they are left out). */
export function exportedNames(source: string, file: string): string[] {
	return new Bun.Transpiler({ loader: file.endsWith(".tsx") ? "tsx" : "ts" }).scan(source).exports.filter((name) => name !== "default")
}

/**
 * When a string or comment starts at `index`, the index of its last character;
 * otherwise -1. Brackets inside either are not code.
 */
function skippable(source: string, index: number): number {
	const char = source[index]
	if (char === "\"" || char === "'" || char === "`") {
		for (let end = index + 1; end < source.length; end++) {
			if (source[end] === "\\") end++
			else if (source[end] === char) return end
		}
		return source.length
	}
	if (char === "/" && source[index + 1] === "/") {
		const end = source.indexOf("\n", index)
		return end === -1 ? source.length : end
	}
	if (char === "/" && source[index + 1] === "*") {
		const end = source.indexOf("*/", index + 2)
		return end === -1 ? source.length : end + 1
	}
	return -1
}

/** Index of the bracket closing the one at `open`, skipping strings and comments; -1 if it never closes. */
function closingIndex(source: string, open: number): number {
	const closers: Record<string, string> = { "(": ")", "[": "]", "{": "}" }
	const stack: string[] = []
	for (let index = open; index < source.length; index++) {
		const char = source[index]!
		const skipTo = skippable(source, index)
		if (skipTo !== -1) index = skipTo
		else if (closers[char]) stack.push(closers[char]!)
		else if (char === ")" || char === "]" || char === "}") {
			if (stack.pop() !== char) return -1
			if (stack.length === 0) return index
		}
	}
	return -1
}

/** The comma-separated parts directly inside the bracket at `open`. */
function topLevelParts(source: string, open: number): string[] {
	const close = closingIndex(source, open)
	if (close === -1) return []
	const parts: string[] = []
	let start = open + 1
	for (let index = open + 1; index < close; index++) {
		const char = source[index]!
		const skipTo = skippable(source, index)
		if (skipTo !== -1) index = skipTo
		else if (char === "(" || char === "[" || char === "{") index = closingIndex(source, index)
		else if (char === ",") {
			parts.push(source.slice(start, index))
			start = index + 1
		}
		if (index === -1) return []
	}
	parts.push(source.slice(start, close))
	return parts.map((part) => part.trim()).filter(Boolean)
}

const LEADING_COMMENTS = /^(?:\s*(?:\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/))*\s*/

/** [key, value source] for each property of an object literal's source. */
function objectEntries(objectSource: string): Array<[string, string]> {
	const entries: Array<[string, string]> = []
	for (const part of topLevelParts(objectSource, 0)) {
		const match = /^(?:"([^"]*)"|'([^']*)'|([\w$]+))\s*:\s*([\s\S]*)$/.exec(part.replace(LEADING_COMMENTS, ""))
		if (match) entries.push([match[1] ?? match[2] ?? match[3]!, match[4]!.trim()])
	}
	return entries
}

/**
 * The options of every cva() variant, keyed by the exported component that
 * uses it: { Button: { variant: ["default", ...], size: [...] } }. Read from
 * the source, so it is always the file as written, never a hand-kept list.
 */
export function extractVariants(source: string, exported: string[]): Record<string, Record<string, string[]>> {
	const declarations = [...source.matchAll(/^(?:export\s+)?function\s+([\w$]+)/gm)]
	const users = (cvaName: string) => declarations
		.map((match, index) => ({ name: match[1]!, body: source.slice(match.index!, declarations[index + 1]?.index ?? source.length) }))
		.filter(({ name, body }) => exported.includes(name) && body.includes(`${cvaName}(`))
		.map(({ name }) => name)

	const found: Record<string, Record<string, string[]>> = {}
	for (const match of source.matchAll(/\b(?:const|let|var)\s+([\w$]+)\s*=\s*cva\s*\(/g)) {
		const config = topLevelParts(source, match.index! + match[0].length - 1)[1]
		const variantsSource = config?.startsWith("{") ? objectEntries(config).find(([key]) => key === "variants")?.[1] : undefined
		if (!variantsSource?.startsWith("{")) continue
		const variants: Record<string, string[]> = {}
		for (const [key, value] of objectEntries(variantsSource)) {
			if (value.startsWith("{")) variants[key] = objectEntries(value).map(([option]) => option)
		}
		if (Object.keys(variants).length === 0) continue
		const owners = users(match[1]!)
		for (const owner of owners.length > 0 ? owners : [match[1]!]) found[owner] = variants
	}
	return found
}

// ── Project state ───────────────────────────────────────────────────────────

/** Per project: where each registry item was put, so a later component imports the copy that exists. */
const placements = new Map<string, Map<string, string>>()
/** get_component calls for one project run one at a time: pages are written in parallel. */
const locks = new Map<string, Promise<unknown>>()

const placementsFor = (root: string) => {
	let map = placements.get(root)
	if (!map) placements.set(root, (map = new Map()))
	return map
}

async function withLock<T>(key: string, task: () => Promise<T>): Promise<T> {
	const run = (locks.get(key) ?? Promise.resolve()).catch(() => undefined).then(task)
	locks.set(key, run)
	try {
		return await run
	} finally {
		if (locks.get(key) === run) locks.delete(key)
	}
}

/** Call when a job's project directory is done with. */
export function releaseComponentState(projectDir: string): void {
	placements.delete(path.resolve(projectDir))
}

const exists = (file: string) => fs.access(file).then(() => true, () => false)

// ── package.json ────────────────────────────────────────────────────────────

/** Adds the packages the project lacks, at the versions the registry sync pinned. Returns the ones added. */
export async function addPackages(root: string, specs: string[], registry: Registry = SHADCN): Promise<string[]> {
	const file = path.join(root, "package.json")
	let pkg: Record<string, any>
	try {
		pkg = JSON.parse(await fs.readFile(file, "utf-8"))
	} catch {
		jobLog("  get_component: no readable package.json, so its packages were not added", "warn")
		return []
	}
	const versions = { ...await readRegistryJson<Record<string, string>>(registry, "npm-versions.json"), ...registry.extraVersions }
	const declared = new Set([pkg.dependencies, pkg.devDependencies, pkg.peerDependencies].flatMap((group) => Object.keys(group ?? {})))
	const added: string[] = []
	for (const name of new Set(specs.map(packageName))) {
		if (declared.has(name)) continue
		const version = versions[name]
		if (!version) {
			jobLog(`  get_component: ${name} has no pinned version; re-run ${registry.syncScript}`, "warn")
			continue
		}
		pkg.dependencies = { ...pkg.dependencies, [name]: version }
		added.push(`${name}@${version}`)
	}
	if (added.length > 0) await fs.writeFile(file, `${JSON.stringify(pkg, null, 2)}\n`, "utf-8")
	return added
}

// ── CSS ─────────────────────────────────────────────────────────────────────

/** The site's colour tokens (lib/plan.ts Palette), as Tailwind names. */
const SITE_TOKENS = ["background", "foreground", "card", "card-foreground", "primary", "primary-foreground", "secondary", "secondary-foreground", "muted", "muted-foreground", "accent", "accent-foreground", "border", "ring"]
/** Tokens shadcn uses that the site has no name for, mapped onto the site's own. */
const ALIASES: Record<string, string> = {
	"popover": "card",
	"popover-foreground": "card-foreground",
	"input": "border",
	"sidebar": "card",
	"sidebar-foreground": "card-foreground",
	"sidebar-primary": "primary",
	"sidebar-primary-foreground": "primary-foreground",
	"sidebar-accent": "accent",
	"sidebar-accent-foreground": "accent-foreground",
	"sidebar-border": "border",
	"sidebar-ring": "ring",
}
/** Tokens with no counterpart in the site's palette: shadcn's stock value for the site's mode. */
const STOCK = ["destructive", "chart-1", "chart-2", "chart-3", "chart-4", "chart-5"]

const definesColor = (css: string, token: string) => new RegExp(`--color-${token}\\s*:`).test(css)
const definesVar = (css: string, name: string) => new RegExp(`(^|[\\s;{])--${name}\\s*:`).test(css)

async function siteMode(root: string, css: string): Promise<"light" | "dark"> {
	const design = await fs.readFile(path.join(root, "src/design.ts"), "utf-8").catch(() => "")
	const mode = /"mode"\s*:\s*"(light|dark)"/.exec(design)?.[1] ?? /color-scheme\s*:\s*(light|dark)/.exec(css)?.[1]
	return mode === "dark" ? "dark" : "light"
}

/**
 * The tokens shadcn components need that src/index.css does not define, and
 * nothing else. Values live in :root under shadcn's own names (some components
 * read var(--popover) directly) and reach Tailwind through `@theme inline`, the
 * way shadcn sets itself up. Nothing the site defines is redefined.
 */
export function themeCss(siteCss: string, mode: "light" | "dark", stock: Record<string, string>): { css: string; added: string[] } {
	// A site token the site does not define (not a foundation site) falls back to shadcn's stock value.
	const valueOf = (token: string) =>
		definesColor(siteCss, token) ? `var(--color-${token})`
			: ALIASES[token] ? `var(--${ALIASES[token]})`
			: stock[token]
	const all = [...SITE_TOKENS, ...Object.keys(ALIASES), ...STOCK]
	const added = all.filter((token) => !definesColor(siteCss, token) && valueOf(token))
	const rootVars = all
		.filter((token) => !definesVar(siteCss, token) && valueOf(token))
		.map((token) => `\t--${token}: ${valueOf(token)};`)
	if (!definesVar(siteCss, "sidebar-background")) rootVars.push("\t--sidebar-background: var(--sidebar);")
	if (!definesVar(siteCss, "radius")) rootVars.push(`\t--radius: ${definesVar(siteCss, "radius-ui") ? "var(--radius-ui)" : "0.625rem"};`)
	const css = `/* Colour tokens shadcn components use that the site's palette in
   src/index.css does not define, added by get_component. Aliases follow the
   site's own tokens; destructive and chart-* are shadcn's stock values for a
   ${mode} site. Change any value here to restyle every shadcn component. */
:root {
${rootVars.join("\n")}
}

@theme inline {
${added.map((token) => `\t--color-${token}: var(--${token});`).join("\n")}
}
`
	return { css, added }
}

/** The marked block, inserted after the Tailwind import: the only change ever made to the site's own CSS. */
export function insertCssBlock(siteCss: string): string {
	const block = [
		CSS_MARKER,
		`@import "tw-animate-css";`,
		`@import "${relativeSpecifier(GLOBAL_CSS, BASE_CSS_FILE)}";`,
		`@import "${relativeSpecifier(GLOBAL_CSS, THEME_CSS_FILE)}";`,
	].join("\n")
	const lines = siteCss.split("\n")
	// @import has to precede every other rule, so the block sits with the imports.
	let after = lines.findIndex((line) => /^\s*@import\s+["']tailwindcss["']/.test(line))
	if (after === -1) after = lines.reduce((last, line, index) => (/^\s*@import\b/.test(line) ? index : last), -1)
	lines.splice(after + 1, 0, block)
	return lines.join("\n")
}

/**
 * shadcn's base CSS, once per project: tw-animate-css (open/close animations),
 * shadcn's tailwind.css (its custom variants and accordion keyframes) and the
 * missing tokens. Their own files, pulled in by one marked block in
 * src/index.css; no existing line of that file changes.
 */
async function ensureBaseCss(root: string): Promise<CssOutcome> {
	const globalFile = path.join(root, GLOBAL_CSS)
	const siteCss = await fs.readFile(globalFile, "utf-8").catch(() => null)
	if (siteCss === null || siteCss.includes(CSS_MARKER)) return { added: false, files: [], tokens: [] }

	const meta = await readRegistryJson<{ tailwindCss: string }>(SHADCN, "meta.json")
	const files: string[] = []
	if (!(await exists(path.join(root, BASE_CSS_FILE)))) {
		const vendored = await fs.readFile(path.join(REGISTRY_DIR, "tailwind.css"), "utf-8")
		await fs.mkdir(path.join(root, COMPONENT_DIR), { recursive: true })
		await fs.writeFile(path.join(root, BASE_CSS_FILE), `/* ${meta.tailwindCss} (MIT, shadcn), copied as is by get_component. */\n\n${vendored}`, "utf-8")
		files.push(BASE_CSS_FILE)
	}
	const theme = await readRegistryJson<{ cssVars: Record<"light" | "dark", Record<string, string>> }>(SHADCN, "theme-neutral.json")
	const mode = await siteMode(root, siteCss)
	const { css, added } = themeCss(siteCss, mode, theme.cssVars[mode])
	if (!(await exists(path.join(root, THEME_CSS_FILE)))) {
		await fs.writeFile(path.join(root, THEME_CSS_FILE), css, "utf-8")
		files.push(THEME_CSS_FILE)
	}
	await fs.writeFile(globalFile, insertCssBlock(siteCss), "utf-8")
	files.push(GLOBAL_CSS)
	return { added: true, files, tokens: added }
}

// ── get_component ───────────────────────────────────────────────────────────

export interface GetComponentResult {
	written: string[]
	skipped_existing: string[]
	import: string
	exports: string[]
	variants: Record<string, Record<string, string[]>>
	notes: string
}

export interface GetComponentOutcome {
	result: GetComponentResult
	/** npm packages added to package.json, as name@version. */
	packages: string[]
	/** CSS files written or changed by this call. */
	cssFiles: string[]
}

/** The item and everything it needs, dependencies before the things that import them. */
async function closure(name: string, registry: Registry): Promise<RegistryItem[]> {
	const ordered: RegistryItem[] = []
	const seen = new Set<string>()
	const visit = async (current: string) => {
		if (seen.has(current)) return
		seen.add(current)
		const item = await loadItem(current, registry)
		const declared = (item.registryDependencies ?? []).map(registry.dependency).filter((dependency): dependency is string => dependency !== null)
		for (const dependency of new Set([...declared, ...aliasedNames(item, registry)])) {
			if (dependency !== current) await visit(dependency)
		}
		ordered.push(item)
	}
	await visit(name)
	return ordered
}

export interface GetComponentOptions {
	registry?: Registry
	/** Lets the site's own setup copy an item list_components leaves out (orza's navbar and footer). Never set for the model. */
	unlisted?: boolean
	/** The names this call may add, instead of list_components' (add_block passes the blocks). */
	names?: readonly string[]
	/** The tool that lists those names, for the unknown-name error. */
	listTool?: string
}

export async function getComponent(projectDir: string, args: { name?: unknown; path?: unknown }, options: GetComponentOptions = {}): Promise<GetComponentOutcome> {
	const registry = options.registry ?? SHADCN
	const root = path.resolve(projectDir)
	return withLock(root, async () => {
		const name = typeof args.name === "string" ? args.name.trim().toLowerCase() : ""
		if (!name) throw new ComponentToolError(`name is required, e.g. "dialog"`)
		const names = options.names ? [...options.names] : (await listComponents(registry)).map((component) => component.name)
		if (!names.includes(name) && !(options.unlisted && /^[a-z0-9][a-z0-9-]*$/.test(name))) {
			throw new ComponentToolError(`Unknown component "${name}". Closest: ${closestNames(name, names).join(", ")}. Call ${options.listTool ?? "list_components"} for the full list.`)
		}

		const items = await closure(name, registry)
		const requested = items[items.length - 1]!
		const main = requested.files?.[0]
		if (!main) throw new ComponentToolError(`${name} has no files in the registry`)
		const wanted = args.path === undefined || args.path === null || args.path === ""
			? undefined
			: validateTargetPath(args.path, path.extname(main.path), registry)
		const placed = placementsFor(root)
		// The cn helper the spec asks every project to have, whether or not a component imports it.
		if (!items.some((item) => item.name === "utils")) items.unshift(await loadItem("utils", registry))

		// Where each file goes: the requested path, an earlier copy, or the default.
		const targets = new Map<RegistryFile, string>()
		const locations = new Map<string, string>()
		for (const item of items) {
			const base = item === requested && wanted ? wanted : placed.get(item.name)
			for (const [index, file] of (item.files ?? []).entries()) {
				const fileName = path.posix.basename(file.path)
				const target = base
					? (index === 0 ? base : path.posix.join(path.posix.dirname(base), fileName))
					: registry.defaultTarget(item, file, fileName)
				targets.set(file, target)
				if (index === 0) locations.set(item.name, target)
			}
		}

		const written: string[] = []
		const skipped: string[] = []
		for (const item of items) {
			for (const file of item.files ?? []) {
				const target = targets.get(file)!
				const absolute = insideProject(root, target)
				const imported = rewriteImports(file.content, target, (dependency) => locations.get(dependency), registry)
				const content = registry.transform ? await registry.transform(imported) : imported
				if (await exists(absolute)) {
					// A file at a path the model picked that is not a copy of this
					// component is the model's own: importing it under this name would lie.
					const ours = placed.get(item.name) === target || (await fs.readFile(absolute, "utf-8")) === content
					if (item === requested && wanted && !ours) {
						throw new ComponentToolError(`${target} already exists and is not the ${name} component. Choose another path, or omit path.`)
					}
					if (item.name !== "utils") skipped.push(target)
				} else {
					await fs.mkdir(path.dirname(absolute), { recursive: true })
					await fs.writeFile(absolute, content, "utf-8")
					written.push(target)
				}
				if (!placed.has(item.name)) placed.set(item.name, locations.get(item.name)!)
			}
		}

		const packages = await addPackages(root, [
			...items.flatMap((item) => [...(item.dependencies ?? []), ...(item.files ?? []).flatMap((file) => importedPackages(file.content))]),
			...registry.basePackages,
		], registry)
		const css = await registry.ensureCss(root)

		const target = locations.get(name)!
		const source = await fs.readFile(insideProject(root, target), "utf-8")
		const exports = exportedNames(source, target)
		const notes = [
			"All components accept className.",
			`The import path is as seen from src/pages/; from a deeper folder add one "../" per level.`,
			css.added && registry.name === "orza"
				? `orza's theme was added once to ${GLOBAL_CSS} in a marked block. Its colours are the site's palette under orza's names (${ORZA_CSS_FILE}); orza components use bg-orza-*, text-orza-* classes, so they never clash with the site's own tokens.`
				: css.added
				? `shadcn's base CSS was added once to ${GLOBAL_CSS} in a marked block. Colour tokens the site lacked (${css.tokens.join(", ")}) are in ${THEME_CSS_FILE}, as aliases of the site palette where it has a match; change the values there to match your design.`
				: "",
			skipped.includes(target) ? `${target} was already in the project and was left as it is.` : "",
		].filter(Boolean).join(" ")

		return {
			result: {
				written,
				skipped_existing: skipped,
				import: `import { ${exports.join(", ")} } from "${relativeSpecifier(IMPORTER, target)}"`,
				exports,
				variants: extractVariants(source, exports),
				notes,
			},
			packages,
			cssFiles: css.files,
		}
	})
}

// ── Tools ───────────────────────────────────────────────────────────────────

export const COMPONENT_TOOL_DEFINITIONS: ChatCompletionTool[] = [
	{
		type: "function",
		function: {
			name: "list_components",
			description: "List the default shadcn/ui components get_component can add: [{ name, description }].",
		},
	},
	{
		type: "function",
		function: {
			name: "get_component",
			description: "Add a default shadcn/ui component, and any component it depends on, to the project. The files are written for you: never output their code. Returns the import line, the exports and the variants.",
			parameters: {
				type: "object",
				properties: {
					name: { type: "string", description: "Component name from list_components, e.g. \"dialog\"." },
					path: { type: "string", description: `Optional file path inside src/, e.g. "src/components/Booking/dialog.tsx". Default: ${COMPONENT_DIR}/<name>.tsx.` },
				},
				required: ["name"],
			},
		},
	},
]

/**
 * The appended system-prompt section, sent only with the tools (the console's
 * "Use shadcn" toggle). Its last sentence asks the model to use the tools for
 * standard primitives: when they were only optional, it browsed the list and
 * wrote its own dialogs anyway.
 */
export const COMPONENT_TOOLS_PROMPT = `--- COMPONENT TOOLS ---

You have access to \`list_components\` and \`get_component\`. These give you default shadcn/ui components. When you need a standard UI primitive (button, dialog, dropdown, tabs, accordion, input, select, etc.), you may call get_component instead of writing it yourself. The file is added to the project automatically; don't output its code. Import it using the returned import line and style it with className as you normally would. When the page needs a standard UI primitive that get_component offers (dialog, select, tabs, accordion, dropdown, calendar, etc.), use get_component instead of writing it yourself, and style it with className to match the design.`

export const ORZA_TOOL_DEFINITIONS: ChatCompletionTool[] = [
	{
		type: "function",
		function: {
			name: "list_components",
			description: "List the orza components get_component can add: [{ name, description }].",
		},
	},
	{
		type: "function",
		function: {
			name: "get_component",
			description: "Add an orza component, and any component it depends on, to the project. The files are written for you: never output their code. Returns the import line, the exports and the variants.",
			parameters: {
				type: "object",
				properties: {
					name: { type: "string", description: "Component name from list_components, e.g. \"dialog\"." },
					path: { type: "string", description: `Optional file path inside src/, e.g. "src/components/Booking/dialog.tsx". Default: ${ORZA_DIR}/<name>.tsx.` },
				},
				required: ["name"],
			},
		},
	},
]

/**
 * The appended system-prompt section for the orza design mode: the shadcn
 * mode's, with orza's components, and stronger. "Only orza components" means
 * orza's button, badge and inputs too, not the site kit's.
 */
export const ORZA_TOOLS_PROMPT = `--- ORZA COMPONENT TOOLS ---

You have access to \`list_components\` and \`get_component\`. They give you orza's components, and this site uses orza's components only: for every UI component orza offers (button, badge, input, textarea, field, select, checkbox, switch, slider, radio group, segmented control, tabs, accordion, dialog, sheet, popover, dropdown menu, tooltip, table, toast, avatar, progress, alert, empty state, marquee, reveal, number ticker, bento grid, spotlight card, a shader backdrop such as aurora or silk, ...), call get_component and use orza's instead of the kit's Button, Badge or Input, and instead of writing your own. The file is added to the project automatically: never output its code and never change it. Import it with the returned import line and adjust it with its props and className. orza components style themselves from the site's palette; around them, keep using the site's design tokens. Blocks (horizon-hero, deck-section, features, pricing) come with sample copy for a different product: always pass this site's own content through their props (title, description, features, plans, eyebrow).`

/**
 * The two tools for one project, from one registry. `onWritten` hears about
 * every file a call wrote, so the page writer can claim them like the files
 * it writes itself.
 */
export function componentToolSet(projectDir: string, onWritten?: (files: string[]) => void, registry: Registry = SHADCN): ToolSet {
	return {
		definitions: registry.tools,
		async run(tool, args) {
			if (tool === "list_components") {
				recordListComponents()
				return JSON.stringify(await listComponents(registry))
			}
			if (tool !== "get_component") return JSON.stringify({ error: `Unknown tool ${tool}. The tools are list_components and get_component.` })
			try {
				const { result, packages, cssFiles } = await getComponent(projectDir, args, { registry })
				recordGetComponent(String(args.name).trim().toLowerCase())
				onWritten?.([...result.written, ...cssFiles.filter((file) => file !== GLOBAL_CSS)])
				jobLog(`  ${registry.name} ${String(args.name)}: ${result.written.length ? `added ${result.written.join(", ")}` : "already in the project"}${packages.length ? ` · ${packages.join(", ")}` : ""}`)
				return JSON.stringify(result)
			} catch (error) {
				recordGetComponent(undefined)
				if (!(error instanceof ComponentToolError)) throw error
				return JSON.stringify({ error: error.message })
			}
		},
	}
}

// ── Registries ──────────────────────────────────────────────────────────────

export const SHADCN: Registry = {
	name: "shadcn",
	dir: REGISTRY_DIR,
	componentDir: COMPONENT_DIR,
	alias: ALIAS,
	itemFor: (base) => base,
	dependency: (spec) => spec,
	defaultTarget: (item, _file, fileName) => (item.name === "utils" ? UTILS_FILE : `${COMPONENT_DIR}/${fileName}`),
	basePackages: ["tw-animate-css"],
	syncScript: "scripts/sync-shadcn-registry.ts",
	ensureCss: ensureBaseCss,
	tools: COMPONENT_TOOL_DEFINITIONS,
}

// ── orza's theme ────────────────────────────────────────────────────────────

/**
 * orza's theme reuses names a site already defines with other meanings: its
 * `primary` is the main text colour, `secondary` grey text, and it has its own
 * `background` and `border`. So every copied orza file has its theme
 * variables renamed --orza-<name> and its colour classes bg-orza-<name>,
 * text-orza-<name>, ..., and src/components/orza/orza.css defines them from
 * the site's palette: orza components wear the site's colours and fonts and
 * never restyle the site's own pages. Status colours, shaders, the type
 * scale, shadows and motion stay orza's.
 */
export const ORZA_CSS_FILE = `${ORZA_DIR}/orza.css`
export const ORZA_CSS_MARKER = "/* orza theme (added by get_component) */"

interface OrzaTheme {
	cssVars: { theme: Record<string, string> }
	css: Record<string, Record<string, unknown>>
}

const orzaTheme = () => readRegistryJson<OrzaTheme>(ORZA, "theme.json")

/** The theme's variable and colour names, longest first so primary-hover is matched before primary. */
export async function orzaTokens(): Promise<{ vars: string[]; colors: string[] }> {
	const theme = await orzaTheme()
	const longest = (list: string[]) => [...new Set(list)].sort((a, b) => b.length - a.length)
	return {
		vars: longest(Object.keys({ ...theme.css[":root"], ...theme.css[".dark"] }).filter((key) => key.startsWith("--")).map((key) => key.slice(2))),
		colors: longest(Object.keys(theme.cssVars.theme).filter((key) => key.startsWith("color-")).map((key) => key.slice(6))),
	}
}

/** Utilities that take a colour, as orza's components use them. */
const COLOR_UTILITIES = "ring-offset|bg|text|border|outline|ring|fill|stroke|decoration|from|via|to|divide|placeholder|caret|accent|shadow"

/** One file with orza's theme names moved to --orza-* and *-orza-*. Nothing else changes. */
export function namespaceOrza(source: string, tokens: { vars: string[]; colors: string[] }): string {
	const vars = new RegExp(`--(${tokens.vars.join("|")})(?![\\w-])`, "g")
	const utilities = new RegExp(`(?<![\\w-])(${COLOR_UTILITIES})-(${tokens.colors.join("|")})(?![\\w-])`, "g")
	return source.replace(vars, "--orza-$1").replace(utilities, "$1-orza-$2")
}

function cssBlock(selector: string, body: Record<string, unknown>, indent = ""): string {
	const lines = Object.entries(body).map(([key, value]) =>
		value && typeof value === "object" ? cssBlock(key, value as Record<string, unknown>, `${indent}\t`) : `${indent}\t${key}: ${value};`)
	return `${indent}${selector} {\n${lines.join("\n")}\n${indent}}`
}

/** orza.css for a site in `mode`: the theme under orza-* names, its colours drawn from the site's palette. */
export async function orzaCss(mode: "light" | "dark"): Promise<string> {
	const theme = await orzaTheme()
	const tokens = await orzaTokens()
	const ns = (value: string) => namespaceOrza(value, tokens)
	const lightStock = theme.css[":root"] as Record<string, string>
	const darkStock = { ...lightStock, ...(theme.css[".dark"] as Record<string, string>) }
	const stock = mode === "dark" ? darkStock : lightStock
	const site = (token: string, fallback: string) => `var(--color-${token}, ${stock[`--${fallback}`]})`
	const mix = (a: string, share: number, b: string) => `color-mix(in srgb, ${a} ${share}%, ${b})`
	const fg = site("foreground", "primary")
	// orza's role ← the site's palette. Its primary is ink (the foreground), its sail the one accent hue (the site's primary), its flare the focus ring.
	const fromSite: Record<string, string> = {
		"background": site("background", "background"),
		"surface": site("card", "surface"),
		"surface-raised": site("muted", "surface-raised"),
		"surface-overlay": site("card", "surface-overlay"),
		"border": site("border", "border"),
		"border-strong": mix(site("border", "border"), 70, fg),
		"primary": fg,
		"primary-hover": mix(fg, 85, site("background", "background")),
		"on-primary": site("background", "on-primary"),
		"secondary": site("muted-foreground", "secondary"),
		"tertiary": site("muted-foreground", "tertiary"),
		"flare": site("ring", "flare"),
		"flare-hover": mix(site("ring", "flare"), 85, fg),
		"flare-muted": mix(site("ring", "flare"), 8, "transparent"),
		"on-flare": site("primary-foreground", "on-flare"),
		"sail": site("primary", "sail"),
		"on-sail": site("primary-foreground", "on-sail"),
		"sail-text": mix(site("primary", "sail"), 75, fg),
		"sail-muted": mix(site("primary", "sail"), mode === "dark" ? 20 : 12, "transparent"),
		"sail-inverse": site("primary", "sail-inverse"),
	}
	const vars = (values: Record<string, string>, overrides: Record<string, string>) => Object.fromEntries(
		Object.entries(values).filter(([key]) => key.startsWith("--")).map(([key, value]) => [ns(key), overrides[key.slice(2)] ?? ns(value)])
	)
	// orza's own dark islands (class="dark" inside a component): orza's ink, the site's accent; on a dark site, the site itself.
	const accent = { sail: fromSite.sail!, "on-sail": fromSite["on-sail"]!, "sail-inverse": fromSite["sail-inverse"]! }
	const themeEntries = Object.entries(theme.cssVars.theme).flatMap(([key, value]): Array<[string, string]> => {
		if (key.startsWith("color-")) return [[`--color-orza-${key.slice(6)}`, `var(--orza-${key.slice(6)})`]]
		// The site's radius scale and fonts stay the site's; Geist and Instrument Serif never arrive.
		if (key.startsWith("radius-") || key.startsWith("font-")) return []
		return [[`--${key}`, ns(value)]]
	})
	const keyframes = Object.entries(theme.css).filter(([selector]) => selector.startsWith("@keyframes"))
		.map(([selector, body]) => cssBlock(selector, JSON.parse(ns(JSON.stringify(body))) as Record<string, unknown>))
	return [
		`/* orza's theme for the orza components, added by get_component. Colours are
   the site's palette in src/index.css under orza's names (orza's primary is
   ink, its sail the accent hue, its flare the focus ring); status colours,
   shaders, the type scale, shadows and motion are orza's. Change a value here
   to restyle every orza component; the site's own pages never read these. */`,
		cssBlock(":root", vars(stock, fromSite)),
		cssBlock(".dark", { ...vars(darkStock, mode === "dark" ? fromSite : accent), "color-scheme": "dark" }),
		cssBlock("@theme inline", { ...Object.fromEntries(themeEntries), "--font-display": "var(--font-heading, ui-sans-serif, system-ui, sans-serif)" }),
		...keyframes,
	].join("\n\n") + "\n"
}

/** orza's theme, once per project: its own file, pulled in by one marked block after the Tailwind import. */
async function ensureOrzaCss(root: string): Promise<CssOutcome> {
	const globalFile = path.join(root, GLOBAL_CSS)
	const siteCss = await fs.readFile(globalFile, "utf-8").catch(() => null)
	if (siteCss === null || siteCss.includes(ORZA_CSS_MARKER)) return { added: false, files: [], tokens: [] }
	const files: string[] = []
	if (!(await exists(path.join(root, ORZA_CSS_FILE)))) {
		await fs.mkdir(path.join(root, ORZA_DIR), { recursive: true })
		await fs.writeFile(path.join(root, ORZA_CSS_FILE), await orzaCss(await siteMode(root, siteCss)), "utf-8")
		files.push(ORZA_CSS_FILE)
	}
	const lines = siteCss.split("\n")
	let after = lines.findIndex((line) => /^\s*@import\s+["']tailwindcss["']/.test(line))
	if (after === -1) after = lines.reduce((last, line, index) => (/^\s*@import\b/.test(line) ? index : last), -1)
	lines.splice(after + 1, 0, `${ORZA_CSS_MARKER}\n@import "${relativeSpecifier(GLOBAL_CSS, ORZA_CSS_FILE)}";`)
	await fs.writeFile(globalFile, lines.join("\n"), "utf-8")
	files.push(GLOBAL_CSS)
	return { added: true, files, tokens: [] }
}

export const ORZA: Registry = {
	name: "orza",
	dir: ORZA_REGISTRY_DIR,
	componentDir: ORZA_DIR,
	alias: ORZA_ALIAS,
	// @/lib/orza-utils is the "utils" item; ui items and blocks are named after their file.
	itemFor: (base) => base.replace(/^orza-/, ""),
	// Every item lists @orza/theme. The theme is CSS, which ensureOrzaCss
	// writes once (src/components/orza/orza.css), so it has nothing to copy.
	dependency: (spec) => {
		const name = spec.replace(/^@orza\//, "")
		return name === "theme" ? null : name
	},
	defaultTarget: (_item, file, fileName) =>
		file.type === "registry:lib" ? `src/lib/${fileName}`
			: file.path.includes("/components/blocks/") ? `${ORZA_DIR}/blocks/${fileName}`
			: `${ORZA_DIR}/${fileName}`,
	basePackages: [],
	syncScript: "scripts/sync-orza-registry.ts",
	ensureCss: ensureOrzaCss,
	tools: ORZA_TOOL_DEFINITIONS,
	transform: async (source) => namespaceOrza(source, await orzaTokens()),
}
