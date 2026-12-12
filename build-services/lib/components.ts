import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { ChatCompletionTool } from "openai/resources/chat/completions"
import type { ToolSet } from "./ai.ts"
import { toPackageName } from "./deps.ts"
import { jobLog } from "./joblog.ts"
import { recordGetComponent, recordListComponents } from "./metrics.ts"

/**
 * Default shadcn/ui components for the page writer, as two tools:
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
 *
 * Behind ENABLE_COMPONENT_TOOLS=true. With it off, nothing in this file runs.
 */

export const componentToolsEnabled = () => process.env.ENABLE_COMPONENT_TOOLS === "true"

/** A build's own choice (the console's toggle) wins; a request that made none gets ENABLE_COMPONENT_TOOLS. */
export const resolveComponentTools = (requested: boolean | undefined) => requested ?? componentToolsEnabled()

export const REGISTRY_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "registry", "shadcn")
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

interface RegistryFile {
	path: string
	content: string
	type: string
}

interface RegistryItem {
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

const jsonCache = new Map<string, Promise<unknown>>()

function readRegistryJson<T>(file: string): Promise<T> {
	let cached = jsonCache.get(file)
	if (!cached) {
		cached = fs.readFile(path.join(REGISTRY_DIR, file), "utf-8").then((text) => JSON.parse(text) as unknown)
		cached.catch(() => jsonCache.delete(file))
		jsonCache.set(file, cached)
	}
	return cached as Promise<T>
}

export const listComponents = () => readRegistryJson<ComponentSummary[]>("index.json")

async function loadItem(name: string): Promise<RegistryItem> {
	if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new ComponentToolError(`Invalid component name "${name}"`)
	try {
		return await readRegistryJson<RegistryItem>(`${name}.json`)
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
export function validateTargetPath(input: unknown, extension: string): string {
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
		throw new ComponentToolError(`${normalized} belongs to the site's foundation. Choose another path, or omit path for ${COMPONENT_DIR}/<name>${extension}`)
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

/** Points every aliased import at where that item actually is in this project. Unknown ones are left alone. */
export function rewriteImports(source: string, fromFile: string, locate: (name: string) => string | undefined): string {
	return source.replace(ALIAS, (whole, quote: string, name: string) => {
		const target = locate(name)
		return target ? `${quote}${relativeSpecifier(fromFile, target)}${quote}` : whole
	})
}

const aliasedNames = (item: RegistryItem) =>
	(item.files ?? []).flatMap((file) => [...file.content.matchAll(ALIAS)].map((match) => match[2]!))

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
async function addPackages(root: string, specs: string[]): Promise<string[]> {
	const file = path.join(root, "package.json")
	let pkg: Record<string, any>
	try {
		pkg = JSON.parse(await fs.readFile(file, "utf-8"))
	} catch {
		jobLog("  get_component: no readable package.json, so its packages were not added", "warn")
		return []
	}
	const versions = await readRegistryJson<Record<string, string>>("npm-versions.json")
	const declared = new Set([pkg.dependencies, pkg.devDependencies, pkg.peerDependencies].flatMap((group) => Object.keys(group ?? {})))
	const added: string[] = []
	for (const name of new Set(specs.map(packageName))) {
		if (declared.has(name)) continue
		const version = versions[name]
		if (!version) {
			jobLog(`  get_component: ${name} has no pinned version; re-run scripts/sync-shadcn-registry.ts`, "warn")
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
async function ensureBaseCss(root: string): Promise<{ added: boolean; files: string[]; tokens: string[] }> {
	const globalFile = path.join(root, GLOBAL_CSS)
	const siteCss = await fs.readFile(globalFile, "utf-8").catch(() => null)
	if (siteCss === null || siteCss.includes(CSS_MARKER)) return { added: false, files: [], tokens: [] }

	const meta = await readRegistryJson<{ tailwindCss: string }>("meta.json")
	const files: string[] = []
	if (!(await exists(path.join(root, BASE_CSS_FILE)))) {
		const vendored = await fs.readFile(path.join(REGISTRY_DIR, "tailwind.css"), "utf-8")
		await fs.mkdir(path.join(root, COMPONENT_DIR), { recursive: true })
		await fs.writeFile(path.join(root, BASE_CSS_FILE), `/* ${meta.tailwindCss} (MIT, shadcn), copied as is by get_component. */\n\n${vendored}`, "utf-8")
		files.push(BASE_CSS_FILE)
	}
	const theme = await readRegistryJson<{ cssVars: Record<"light" | "dark", Record<string, string>> }>("theme-neutral.json")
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
async function closure(name: string): Promise<RegistryItem[]> {
	const ordered: RegistryItem[] = []
	const seen = new Set<string>()
	const visit = async (current: string) => {
		if (seen.has(current)) return
		seen.add(current)
		const item = await loadItem(current)
		for (const dependency of new Set([...(item.registryDependencies ?? []), ...aliasedNames(item)])) {
			if (dependency !== current) await visit(dependency)
		}
		ordered.push(item)
	}
	await visit(name)
	return ordered
}

export async function getComponent(projectDir: string, args: { name?: unknown; path?: unknown }): Promise<GetComponentOutcome> {
	const root = path.resolve(projectDir)
	return withLock(root, async () => {
		const name = typeof args.name === "string" ? args.name.trim().toLowerCase() : ""
		if (!name) throw new ComponentToolError(`name is required, e.g. "dialog"`)
		const names = (await listComponents()).map((component) => component.name)
		if (!names.includes(name)) {
			throw new ComponentToolError(`Unknown component "${name}". Closest: ${closestNames(name, names).join(", ")}. Call list_components for the full list.`)
		}

		const items = await closure(name)
		const requested = items[items.length - 1]!
		const main = requested.files?.[0]
		if (!main) throw new ComponentToolError(`${name} has no files in the registry`)
		const wanted = args.path === undefined || args.path === null || args.path === ""
			? undefined
			: validateTargetPath(args.path, path.extname(main.path))
		const placed = placementsFor(root)
		// The cn helper the spec asks every project to have, whether or not a component imports it.
		if (!items.some((item) => item.name === "utils")) items.unshift(await loadItem("utils"))

		// Where each file goes: the requested path, an earlier copy, or the default.
		const targets = new Map<RegistryFile, string>()
		const locations = new Map<string, string>()
		for (const item of items) {
			const base = item === requested && wanted ? wanted : placed.get(item.name)
			for (const [index, file] of (item.files ?? []).entries()) {
				const fileName = path.posix.basename(file.path)
				const target = base
					? (index === 0 ? base : path.posix.join(path.posix.dirname(base), fileName))
					: item.name === "utils" ? UTILS_FILE : `${COMPONENT_DIR}/${fileName}`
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
				const content = rewriteImports(file.content, target, (dependency) => locations.get(dependency))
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
			"tw-animate-css",
		])
		const css = await ensureBaseCss(root)

		const target = locations.get(name)!
		const source = await fs.readFile(insideProject(root, target), "utf-8")
		const exports = exportedNames(source, target)
		const notes = [
			"All components accept className.",
			`The import path is as seen from src/pages/; from a deeper folder add one "../" per level.`,
			css.added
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

/**
 * The two tools for one project. `onWritten` hears about every file a call
 * wrote, so the page writer can claim them like the files it writes itself.
 */
export function componentToolSet(projectDir: string, onWritten?: (files: string[]) => void): ToolSet {
	return {
		definitions: COMPONENT_TOOL_DEFINITIONS,
		async run(tool, args) {
			if (tool === "list_components") {
				recordListComponents()
				return JSON.stringify(await listComponents())
			}
			if (tool !== "get_component") return JSON.stringify({ error: `Unknown tool ${tool}. The tools are list_components and get_component.` })
			try {
				const { result, packages, cssFiles } = await getComponent(projectDir, args)
				recordGetComponent(String(args.name).trim().toLowerCase())
				onWritten?.([...result.written, ...cssFiles.filter((file) => file !== GLOBAL_CSS)])
				jobLog(`  shadcn ${String(args.name)}: ${result.written.length ? `added ${result.written.join(", ")}` : "already in the project"}${packages.length ? ` · ${packages.join(", ")}` : ""}`)
				return JSON.stringify(result)
			} catch (error) {
				recordGetComponent(undefined)
				if (!(error instanceof ComponentToolError)) throw error
				return JSON.stringify({ error: error.message })
			}
		},
	}
}
