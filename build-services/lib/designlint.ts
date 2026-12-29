import fs from "node:fs/promises"
import path from "node:path"
import { blockNames } from "./blocks.ts"
import { DESIGN_FILE, designProblems } from "./minimal.ts"

/**
 * The Minimalist design lint: a cheap static check of a generated site's
 * src/ against the design system, before the build. Errors go back to the
 * model as one fix-up turn per file (at most two turns, lib/pages.ts);
 * warnings ride along with them and are otherwise only logged.
 *
 * The locked files are not checked: src/index.css and src/styles/ (the
 * theme), src/components/ui/ (shadcn's primitives), src/components/blocks/
 * (the block registry's copies) and src/lib/ (rwaft's helpers).
 *
 * A line can opt out of a rule for a legitimate reason, such as a game that
 * draws on a canvas with colours read from CSS variables:
 *   // design-lint-ignore raw-colour
 * on the line itself or the line above.
 */

export type LintLevel = "error" | "warn"

export interface LintFinding {
	file: string
	line: number
	rule: string
	level: LintLevel
	/** The text that matched. */
	match: string
	message: string
	suggestion: string
}

export interface LintReport {
	findings: LintFinding[]
	errors: number
	warnings: number
}

const LOCKED = /^src\/(index\.css$|styles\/|components\/(ui|blocks)\/|lib\/)/
const SCANNED = /\.(tsx|ts|jsx|js|css)$/

export const BANNED_WORDS = ["curated", "crafted", "intentional", "deliberate", "seamless", "elevate", "unleash", "frictionless", "tactical", "effortless", "next-gen", "supercharge", "revolutionary"]
export const BANNED_FONTS = ["Instrument Serif", "Cormorant", "Playfair", "Press Start", "Space Grotesk", "Plus Jakarta", "JetBrains Mono"]

interface Rule {
	id: string
	level: LintLevel
	pattern: RegExp
	message: string
	suggestion: string
	/** Where it applies: the code with comments blanked, string literals' contents, or JSX text. */
	in: "code" | "copy" | "jsx-text"
	/** Drops a match that is not what the rule means (an anchor link "#add", an order number "#1042"). */
	keep?: (match: RegExpMatchArray, source: string) => boolean
}

const hexIsColour = (match: RegExpMatchArray, source: string) => {
	const index = match.index!
	const before = source.slice(Math.max(0, index - 16), index)
	if (/(href|to|id)\s*=\s*[{"'`]*\s*$/.test(before) || /["'`]\s*$/.test(before) && /\bhref|\bto\b/.test(before)) return false
	const hex = match[0].slice(1)
	if (/^\d+$/.test(hex)) {
		// Digits only: a colour only in a colour's place (after ":" or "[" or as a whole string), never "Order #1042".
		if (hex.length !== 3 && hex.length !== 6) return false
		const after = source[index + match[0].length] ?? ""
		return /[:[(,]\s*["'`]?$/.test(before) || (/["'`]$/.test(before) && /["'`]/.test(after))
	}
	return true
}

const RULES: Rule[] = [
	{ id: "raw-colour", level: "error", pattern: /(?<![&\w])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g, in: "code", keep: hexIsColour,
		message: "A raw hex colour.", suggestion: "Use a token class: bg-background, bg-card, bg-muted, text-foreground, text-muted-foreground, border, bg-primary, bg-brand, text-brand, text-destructive." },
	{ id: "raw-colour", level: "error", pattern: /\b(?:rgba?|hsla?|oklch|oklab|hwb)\(/g, in: "code",
		message: "A raw colour function.", suggestion: "Use a token class (bg-muted, text-muted-foreground, bg-brand, ...); for a canvas, which can't read var(--…), use the token's value from getComputedStyle(document.documentElement).getPropertyValue(\"--foreground\").trim(), and add // design-lint-ignore raw-colour only where a raw colour is unavoidable." },
	{ id: "arbitrary-font-size", level: "error", pattern: /\btext-\[\d[^\]]*\]/g, in: "code",
		message: "An arbitrary font size.", suggestion: "Use the type scale: text-xs, text-sm, text-base, text-lg, text-2xl sm:text-3xl, text-4xl sm:text-5xl md:text-6xl." },
	{ id: "arbitrary-value", level: "error", pattern: /\b(?:bg|text|border|from|to|via|shadow|ring|fill|stroke)-\[(?!\d)[^\]]*\]/g, in: "code",
		message: "An arbitrary colour or effect value.", suggestion: "Use a token class: bg-muted, text-muted-foreground, border, ring-ring, bg-brand." },
	{ id: "font-override", level: "error", pattern: /font-family|fontFamily|fonts\.googleapis|\bfont-\[[^\]]*\]/g, in: "code",
		message: "A font override.", suggestion: "Remove it: every page is Geist (font-sans) and Geist Mono (font-mono) only." },
	{ id: "banned-font", level: "error", pattern: new RegExp(`\\b(?:${BANNED_FONTS.map((name) => name.replace(/ /g, "[ _+]")).join("|")})`, "gi"), in: "code",
		message: "A font outside the design system.", suggestion: "Remove it: use font-sans (Geist) or font-mono (Geist Mono)." },
	{ id: "gradient-glow", level: "error", pattern: /\bbg-clip-text\b|\bdrop-shadow-[\w-]+|\bshadow-(?:lg|xl|2xl)\b/g, in: "code",
		message: "Gradient text, glow or a heavy shadow.", suggestion: "Flat surfaces: border + bg-card, shadow-sm at most, solid text colour." },
	{ id: "gradient-glow", level: "error", pattern: /["'`][^"'`]*\bbackdrop-blur(?:-[\w]+)?\b[^"'`]*["'`]/g, in: "code",
		keep: (match) => !/\b(sticky|fixed)\b/.test(match[0]),
		message: "A blurred glass card.", suggestion: "Use border + bg-card; backdrop-blur belongs only on a sticky header." },
	{ id: "random-image", level: "error", pattern: /picsum\.photos|source\.unsplash\.com\/random|loremflickr|\?random\b/gi, in: "code",
		message: "A random image source.", suggestion: "Use <ItemImage src={photo(\"the item's own name\")} icon={...} />, or no image." },
	{ id: "emoji", level: "warn", pattern: /(?![©®™])\p{Extended_Pictographic}/gu, in: "jsx-text",
		message: "Emoji in the interface.", suggestion: "Remove it, or use a lucide icon at size-4." },
	{ id: "banned-copy", level: "warn", pattern: new RegExp(`\\b(?:${BANNED_WORDS.join("|")})\\b|quiet permanence`, "gi"), in: "copy",
		message: "A word the copy rules ban.", suggestion: "Say plainly what it does, with a concrete noun or number." },
]

/** Comments replaced by spaces, newlines kept, so positions and line numbers still match. */
export function blankComments(source: string): string {
	return source.replace(/\/\*[\s\S]*?\*\/|(^|[^:"'`\\])\/\/[^\n]*/g, (whole, lead: string | undefined) => {
		const keep = lead ?? ""
		return keep + whole.slice(keep.length).replace(/[^\n]/g, " ")
	})
}

/** String literals' contents (not className values or import paths) and JSX text, other characters blanked. */
function copyOnly(source: string, jsxTextOnly: boolean): string {
	const out = source.replace(/[^\n]/g, " ").split("")
	const keep = (start: number, end: number) => {
		for (let index = start; index < end; index++) out[index] = source[index]!
	}
	for (const match of source.matchAll(/>([^<>{}]+)</g)) keep(match.index! + 1, match.index! + 1 + match[1]!.length)
	if (!jsxTextOnly) {
		for (const match of source.matchAll(/(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) {
			const before = source.slice(Math.max(0, match.index! - 12), match.index!)
			if (/className\s*=\s*\{?\s*$|from\s*$|import\s*$|cn\(\s*$/.test(before)) continue
			keep(match.index! + 1, match.index! + 1 + match[2]!.length)
		}
	}
	return out.join("")
}

const lineOf = (source: string, index: number) => source.slice(0, index).split("\n").length

/** Rules a line opts out of with `design-lint-ignore <rule>` on it or on the line above. */
function ignoredRules(source: string): Map<number, Set<string>> {
	const ignored = new Map<number, Set<string>>()
	source.split("\n").forEach((line, index) => {
		// A comment on a line of its own covers the next line; one after code covers its own.
		const alone = /^\s*(\/\/|\/\*|\{\s*\/\*)/.test(line)
		for (const match of line.matchAll(/design-lint-ignore\s+([\w-]+)/g)) {
			for (const target of alone ? [index + 1, index + 2] : [index + 1]) {
				const rules = ignored.get(target) ?? new Set<string>()
				rules.add(match[1]!)
				ignored.set(target, rules)
			}
		}
	})
	return ignored
}

/** One file's findings. `file` is project-relative. */
export function lintSource(file: string, source: string): LintFinding[] {
	if (!SCANNED.test(file) || LOCKED.test(file)) return []
	const code = blankComments(source)
	const views = { code, copy: copyOnly(code, false), "jsx-text": file.endsWith("x") ? copyOnly(code, true) : "" }
	const ignored = ignoredRules(source)
	const findings: LintFinding[] = []
	for (const rule of RULES) {
		if (rule.in === "jsx-text" && !file.endsWith("x")) continue
		const view = views[rule.in]
		for (const match of view.matchAll(rule.pattern)) {
			if (rule.keep && !rule.keep(match, view)) continue
			const line = lineOf(view, match.index!)
			if (ignored.get(line)?.has(rule.id)) continue
			findings.push({ file, line, rule: rule.id, level: rule.level, match: match[0].trim().slice(0, 80), message: rule.message, suggestion: rule.suggestion })
		}
	}
	return findings.sort((a, b) => a.line - b.line)
}

/** Navigation labels that are a page's internal name rather than a destination. */
const INTERNAL_LABELS = /^(product detail|product details|item detail|detail|details|checkout|cart page|confirmation|order confirmation|success|thank you|page \d+)$/i

export function navFindings(designModule: string): LintFinding[] {
	const findings: LintFinding[] = []
	for (const match of designModule.matchAll(/"name":\s*"([^"]+)",\s*"path":\s*"([^"]+)",\s*"nav":\s*"([^"]+)"/g)) {
		const [, name, , nav] = match as unknown as [string, string, string, string]
		const internal = INTERNAL_LABELS.test(nav) || (/\s/.test(nav) && nav.replace(/\s+/g, "").toLowerCase() === name.replace(/\s+/g, "").toLowerCase() && /detail|page|view/i.test(nav))
		if (internal) {
			findings.push({ file: "src/design.ts", line: lineOf(designModule, match.index!), rule: "nav-page-name", level: "warn", match: nav, message: `The navigation shows "${nav}", a page's internal name.`, suggestion: "Label it as a destination a visitor chooses (Shop, Journal, Visit), or set nav to null for a page reached from inside another." })
		}
	}
	return findings
}

async function sourceFiles(projectDir: string): Promise<string[]> {
	const files: string[] = []
	const walk = async (directory: string) => {
		for (const entry of await fs.readdir(path.join(projectDir, directory), { withFileTypes: true }).catch(() => [])) {
			const relative = `${directory}/${entry.name}`
			if (entry.isDirectory()) await walk(relative)
			else if (entry.isFile() && SCANNED.test(entry.name) && !LOCKED.test(relative)) files.push(relative)
		}
	}
	await walk("src")
	return files.sort()
}

/** The whole site: src/, design.json's schema and the navigation labels. */
export async function lintProject(projectDir: string, only?: string[]): Promise<LintReport> {
	const findings: LintFinding[] = []
	const files = only ? only.filter((file) => SCANNED.test(file) && !LOCKED.test(file)) : await sourceFiles(projectDir)
	for (const file of files) {
		const source = await fs.readFile(path.join(projectDir, file), "utf-8").catch(() => null)
		if (source !== null) findings.push(...lintSource(file, source))
	}
	if (!only) {
		const design = await fs.readFile(path.join(projectDir, DESIGN_FILE), "utf-8").catch(() => null)
		if (design !== null) {
			let raw: unknown = null
			let problems: string[]
			try {
				raw = JSON.parse(design)
				problems = designProblems(raw, await blockNames())
			} catch (error) {
				problems = [`not valid JSON: ${(error as Error).message}`]
			}
			for (const problem of problems) findings.push({ file: DESIGN_FILE, line: 1, rule: "design-json", level: "error", match: "", message: problem, suggestion: "Fix design.json to the schema: mode, brand { hue, use }, density, blocks from the registry." })
		}
		const module = await fs.readFile(path.join(projectDir, "src/design.ts"), "utf-8").catch(() => "")
		findings.push(...navFindings(module))
	}
	return { findings, errors: findings.filter((finding) => finding.level === "error").length, warnings: findings.filter((finding) => finding.level === "warn").length }
}

/** One file's findings as the fix-up turn quotes them. */
export const describeLint = (findings: LintFinding[]) =>
	findings.map((finding) => `- line ${finding.line} [${finding.rule}${finding.level === "warn" ? ", warning" : ""}] ${finding.message}${finding.match ? ` Found: ${finding.match}` : ""}. ${finding.suggestion}`).join("\n")
