/**
 * Pulls the orza registry into build-services/registry/orza/, so orza sites
 * (lib/orza.ts) and the orza component tools (lib/components.ts) never touch
 * the network while a site is generated.
 *
 *   bun scripts/sync-orza-registry.ts
 *
 * Re-running this script is the only way the components change. Review the
 * diff and commit it like code: it is what every orza site receives.
 *
 * orza (https://orza.rwaft.live, github.com/nios-x/orza, MIT) is a
 * shadcn-compatible registry: /r/registry.json lists the items, /r/<name>.json
 * holds each one with its files.
 *
 * Writes:
 *   <name>.json         every item, exactly as served (theme and libs included)
 *   index.json          [{ name, description }] for list_components: the ui
 *                       items and the blocks a page may use (see UNLISTED)
 *   npm-versions.json   exact version for every npm package an item uses, the
 *                       newest that satisfies orza's own package.json
 *   prefetch/package.json  the same packages, for the image's npm cache
 *   LICENSE.md          orza's MIT license
 *   meta.json           where and when all of this came from
 */

import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { toPackageName } from "../lib/deps.ts"
import { splitSpec } from "./sync-shadcn-registry.ts"

const REGISTRY = "https://orza.rwaft.live/r"
const REPO = "nios-x/orza"
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "registry", "orza")
/** The scaffold owns these (lib/deps.ts); an item never re-pins them. */
const SCAFFOLD_PACKAGES = new Set(["react", "react-dom"])
const HEADERS = { "user-agent": "registry-sync" }

/**
 * Items synced but never offered to the page writer:
 * - navbar, footer: every orza site's layout already has them (lib/orza.ts);
 *   a page adding one would show two.
 * - testimonials: quotes are the one thing a page must never invent.
 * - cta: built around a terminal install command, which fits orza's own site
 *   and almost no other.
 */
export const UNLISTED = new Set(["navbar", "footer", "testimonials", "cta"])
/** Types list_components offers. Libraries and the theme come along with the components that need them. */
const LISTED_TYPES = new Set(["registry:ui", "registry:block", "registry:component"])

interface RegistryFile {
	path: string
	content?: string
	type: string
	target?: string
}

interface RegistryItem {
	name: string
	type: string
	description?: string
	dependencies?: string[]
	registryDependencies?: string[]
	files?: RegistryFile[]
}

async function fetchText(url: string): Promise<string> {
	const response = await fetch(url, { headers: HEADERS })
	if (!response.ok) throw new Error(`GET ${url} -> ${response.status}`)
	return response.text()
}

async function fetchJson<T>(url: string): Promise<T> {
	return JSON.parse(await fetchText(url)) as T
}

/** The newest stable version that satisfies `range` (none: the latest dist-tag). */
async function resolveVersion(name: string, range: string | undefined): Promise<string> {
	const packument = await fetchJson<{ "dist-tags": Record<string, string>; versions: Record<string, unknown> }>(
		`https://registry.npmjs.org/${name.replace("/", "%2F")}`
	)
	if (!range || range === "latest") return packument["dist-tags"].latest!
	const candidates = Object.keys(packument.versions)
		.filter((version) => !version.includes("-") && Bun.semver.satisfies(version, range))
		.sort((a, b) => Bun.semver.order(b, a))
	if (!candidates[0]) throw new Error(`No version of ${name} satisfies ${range}`)
	return candidates[0]
}

function importedPackages(source: string): string[] {
	const names = new Set<string>()
	for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"']+)["']/g)) {
		const name = toPackageName(match[1]!)
		if (name) names.add(name)
	}
	return [...names]
}

/**
 * `@/...` imports the orza copy in lib/components.ts can rewrite: the libs
 * (@/lib/orza-utils), ui items and blocks. Anything else would ship broken.
 */
const KNOWN_ALIAS = /^@\/(?:lib\/orza-[\w-]+|registry\/orza\/(?:ui|components\/blocks)\/[\w-]+)$/

/** "@orza/button" -> "button". Dependencies on another registry are refused. */
const dependencyName = (spec: string) => {
	const match = /^@orza\/([a-z0-9][a-z0-9-]*)$/.exec(spec)
	if (!match) throw new Error(`Unsupported registry dependency "${spec}" (only @orza/ items are)`)
	return match[1]!
}

async function main() {
	console.log(`Reading ${REGISTRY}/registry.json`)
	const registry = await fetchJson<{ items: RegistryItem[] }>(`${REGISTRY}/registry.json`)
	const names = registry.items.map((item) => item.name)
	console.log(`${names.length} items`)

	const items = new Map<string, RegistryItem>()
	for (const name of names) {
		if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error(`Unsupported item name "${name}"`)
		items.set(name, await fetchJson<RegistryItem>(`${REGISTRY}/${name}.json`))
	}

	// Every import and dependency must resolve inside this copy.
	for (const item of items.values()) {
		for (const dependency of item.registryDependencies ?? []) {
			if (!items.has(dependencyName(dependency))) throw new Error(`${item.name}: depends on ${dependency}, which the registry does not have`)
		}
		for (const file of item.files ?? []) {
			if (typeof file.content !== "string") throw new Error(`${item.name}: ${file.path} has no content`)
			for (const match of file.content.matchAll(/["'](@\/[^"']+)["']/g)) {
				const specifier = match[1]!
				if (!KNOWN_ALIAS.test(specifier)) throw new Error(`${item.name}: import ${specifier} is not one get_component can rewrite`)
				const base = specifier.split("/").pop()!
				const target = specifier.startsWith("@/lib/") ? base.replace(/^orza-/, "") : base
				if (!items.has(target)) throw new Error(`${item.name}: import ${specifier} names an item the registry does not have`)
			}
		}
	}
	const theme = items.get("theme")
	if (!theme || theme.type !== "registry:theme") throw new Error("The registry has no theme item")

	// npm packages: what each item declares and what its files import, at the
	// newest version that satisfies orza's own package.json at one commit.
	const commit = (await fetchJson<{ sha: string }>(`https://api.github.com/repos/${REPO}/commits/main`)).sha
	const raw = (file: string) => `https://raw.githubusercontent.com/${REPO}/${commit}/${file}`
	const manifest = JSON.parse(await fetchText(raw("package.json"))) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
	const ranges = { ...manifest.devDependencies, ...manifest.dependencies }
	const packages = new Set<string>()
	for (const item of items.values()) {
		for (const spec of item.dependencies ?? []) packages.add(splitSpec(spec)[0])
		for (const file of item.files ?? []) for (const name of importedPackages(file.content ?? "")) packages.add(name)
	}
	const versions: Record<string, string> = {}
	for (const name of [...packages].filter((name) => !SCAFFOLD_PACKAGES.has(name)).sort()) {
		versions[name] = await resolveVersion(name, ranges[name])
		console.log(`  ${name}@${versions[name]}${ranges[name] ? ` (${ranges[name]})` : ""}`)
	}

	const index = [...items.values()]
		.filter((item) => LISTED_TYPES.has(item.type) && !UNLISTED.has(item.name))
		.map((item) => ({ name: item.name, description: item.description?.trim() || `${item.name} component.` }))
		.sort((a, b) => a.name.localeCompare(b.name))
	const license = await fetchText(raw("LICENSE"))

	// Replace the directory's JSON wholesale, so an item orza removed goes too.
	await fs.mkdir(path.join(OUT, "prefetch"), { recursive: true })
	for (const entry of await fs.readdir(OUT)) {
		if (entry.endsWith(".json")) await fs.rm(path.join(OUT, entry))
	}
	const write = (file: string, content: string) => fs.writeFile(path.join(OUT, file), content.endsWith("\n") ? content : `${content}\n`, "utf-8")
	const json = (value: unknown) => JSON.stringify(value, null, 2)
	for (const [name, item] of items) await write(`${name}.json`, json(item))
	await write("index.json", json(index))
	await write("npm-versions.json", json(versions))
	await write("prefetch/package.json", json({
		name: "orza-prefetch",
		private: true,
		description: "Every npm package an orza component can add to a generated site. The worker image installs this once so those packages sit in its npm cache. Generated by scripts/sync-orza-registry.ts.",
		dependencies: versions,
	}))
	await write("LICENSE.md", license)
	await write("meta.json", json({
		registry: REGISTRY,
		source: `https://github.com/${REPO}/tree/${commit}`,
		items: items.size,
		components: index.length,
		syncedAt: new Date().toISOString(),
	}))
	console.log(`Wrote ${items.size} items (${index.length} listed), ${Object.keys(versions).length} npm versions to ${path.relative(process.cwd(), OUT)}`)
}

if (import.meta.main) await main()
