/**
 * Pulls the shadcn/ui registry into build-services/registry/shadcn/, so the
 * get_component tool (lib/components.ts) never touches the network while a
 * site is being generated.
 *
 *   bun scripts/sync-shadcn-registry.ts
 *
 * Re-running this script is the only way the components change. Review the
 * diff and commit it like code: it is what every generated site receives.
 *
 * Style: new-york-v4, shadcn's Tailwind v4 + React 19 style, which is what the
 * generated apps use (Vite 8, React 19, Tailwind v4; see lib/deps.ts).
 *
 * Writes:
 *   <name>.json         every registry:ui item, plus anything one depends on
 *                       (the utils lib, the use-mobile hook), exactly as served
 *   theme-neutral.json  shadcn's stock colours (destructive, chart-*)
 *   style.json          the style item (which CSS and packages a style needs)
 *   tailwind.css        shadcn's tailwind.css from the `shadcn` npm package
 *                       (custom variants, accordion keyframes, a few utilities)
 *   index.json          [{ name, description }] for list_components
 *   npm-versions.json   exact version for every npm package a component uses
 *   prefetch/package.json  the same packages, for the image's npm cache
 *   LICENSE.md          shadcn/ui's MIT license
 *   meta.json           where and when all of this came from
 */

import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { toPackageName } from "../lib/deps.ts"

const STYLE = "new-york-v4"
const REGISTRY = `https://ui.shadcn.com/r/styles/${STYLE}`
const REPO = "shadcn-ui/ui"
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "registry", "shadcn")
/** The shadcn CLI. Its tailwind.css is vendored; the package itself is never installed in a site. */
const CLI_PACKAGE = "shadcn"
/** The scaffold owns these (lib/deps.ts); a component never re-pins them. */
const SCAFFOLD_PACKAGES = new Set(["react", "react-dom"])
const HEADERS = { "user-agent": "registry-sync" }

interface RegistryFile {
	path: string
	content?: string
	type: string
}

interface RegistryItem {
	name: string
	type: string
	dependencies?: string[]
	devDependencies?: string[]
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

/** "react-day-picker@latest" -> ["react-day-picker", "latest"]; "@base-ui/react" -> ["@base-ui/react", undefined]. */
export function splitSpec(spec: string): [string, string | undefined] {
	const at = spec.indexOf("@", 1)
	return at === -1 ? [spec, undefined] : [spec.slice(0, at), spec.slice(at + 1)]
}

/** The newest stable version that satisfies `range` ("latest" or none: the latest dist-tag). */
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

/** `description:` from a docs page's front matter. */
function frontMatterDescription(mdx: string): string | undefined {
	const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(mdx)?.[1]
	const line = block?.split(/\r?\n/).find((entry) => entry.startsWith("description:"))
	return line?.slice("description:".length).trim().replace(/^["']|["']$/g, "") || undefined
}

/** npm packages a file imports; lib/components.ts reads them the same way when it copies the file. */
function importedPackages(source: string): string[] {
	const names = new Set<string>()
	for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"']+)["']/g)) {
		const name = toPackageName(match[1]!)
		if (name) names.add(name)
	}
	return [...names]
}

const titleCase = (name: string) => name.split("-").map((part) => part[0]!.toUpperCase() + part.slice(1)).join(" ")

/** `@/...` imports the get_component rewriter understands. Anything else would ship a broken import. */
const KNOWN_ALIAS = /^@\/(?:registry\/[\w-]+\/)?(?:ui|components\/ui|hooks|lib)\/[\w-]+$/

async function main() {
	console.log(`Reading ${REGISTRY}/registry.json`)
	const registry = await fetchJson<{ items: RegistryItem[] }>(`${REGISTRY}/registry.json`)
	const uiNames = registry.items.filter((item) => item.type === "registry:ui").map((item) => item.name).sort()
	console.log(`${uiNames.length} components`)

	// Every ui item, then whatever they depend on, transitively. `utils` (the cn
	// helper get_component puts at src/lib/utils.ts) is fetched even when no
	// component lists it: today's components import cn from the npm package.
	const items = new Map<string, RegistryItem>()
	const queue = [...uiNames, "utils"]
	while (queue.length > 0) {
		const name = queue.shift()!
		if (items.has(name)) continue
		if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error(`Unsupported registry dependency "${name}" (only names from this registry are)`)
		const item = await fetchJson<RegistryItem>(`${REGISTRY}/${name}.json`)
		for (const file of item.files ?? []) {
			if (typeof file.content !== "string") throw new Error(`${name}: ${file.path} has no content`)
			for (const match of file.content.matchAll(/["'](@\/[^"']+)["']/g)) {
				if (!KNOWN_ALIAS.test(match[1]!)) throw new Error(`${name}: import ${match[1]} is not one get_component can rewrite`)
			}
		}
		items.set(name, item)
		queue.push(...(item.registryDependencies ?? []))
	}
	const style = await fetchJson<RegistryItem>(`${REGISTRY}/style.json`)
	const theme = await fetchJson<RegistryItem>(`${REGISTRY}/theme-neutral.json`)

	// npm packages: what each item declares, what its files actually import (the
	// declared lists leave out the style's base packages, e.g. button imports
	// class-variance-authority without listing it), and the style's own
	// (tw-animate-css). The CLI is left out: only its CSS is needed, vendored below.
	const specs = new Map<string, string | undefined>()
	const declared = [...items.values()].flatMap((item) => item.dependencies ?? [])
	const imported = [...items.values()].flatMap((item) => (item.files ?? []).flatMap((file) => importedPackages(file.content ?? "")))
	for (const spec of [...declared, ...imported, ...(style.dependencies ?? []), ...(style.devDependencies ?? [])]) {
		const [name, range] = splitSpec(spec)
		if (name === CLI_PACKAGE || SCAFFOLD_PACKAGES.has(name)) continue
		// An explicit range beats "latest" or none.
		if (!specs.has(name) || (range && range !== "latest")) specs.set(name, range ?? specs.get(name))
	}
	const versions: Record<string, string> = {}
	for (const [name, range] of [...specs].sort(([a], [b]) => a.localeCompare(b))) {
		versions[name] = await resolveVersion(name, range)
		console.log(`  ${name}@${versions[name]}${range ? ` (${range})` : ""}`)
	}

	const cliVersion = (await fetchJson<{ version: string }>(`https://registry.npmjs.org/${CLI_PACKAGE}/latest`)).version
	const tailwindCss = await fetchText(`https://cdn.jsdelivr.net/npm/${CLI_PACKAGE}@${cliVersion}/dist/tailwind.css`)

	// Descriptions and the license come from the repo at one pinned commit.
	const commit = (await fetchJson<{ sha: string }>(`https://api.github.com/repos/${REPO}/commits/main`)).sha
	const raw = (file: string) => `https://raw.githubusercontent.com/${REPO}/${commit}/${file}`
	const license = await fetchText(raw("LICENSE.md"))
	const index: Array<{ name: string; description: string }> = []
	for (const name of uiNames) {
		const mdx = await fetchText(raw(`apps/v4/content/docs/components/radix/${name}.mdx`)).catch(() => "")
		const description = frontMatterDescription(mdx)
		if (!description) console.warn(`  no docs description for ${name}; using its title`)
		index.push({ name, description: description ?? `${titleCase(name)} component.` })
	}

	// Replace the directory's JSON wholesale, so a component shadcn removed goes too.
	await fs.mkdir(path.join(OUT, "prefetch"), { recursive: true })
	for (const entry of await fs.readdir(OUT)) {
		if (entry.endsWith(".json")) await fs.rm(path.join(OUT, entry))
	}
	const write = (file: string, content: string) => fs.writeFile(path.join(OUT, file), content.endsWith("\n") ? content : `${content}\n`, "utf-8")
	const json = (value: unknown) => JSON.stringify(value, null, 2)
	for (const [name, item] of items) await write(`${name}.json`, json(item))
	await write("style.json", json(style))
	await write("theme-neutral.json", json(theme))
	await write("index.json", json(index))
	await write("npm-versions.json", json(versions))
	await write("prefetch/package.json", json({
		name: "shadcn-prefetch",
		private: true,
		description: "Every npm package a shadcn component can add to a generated site. The worker image installs this once so those packages sit in its npm cache. Generated by scripts/sync-shadcn-registry.ts.",
		dependencies: versions,
	}))
	await write("tailwind.css", tailwindCss)
	await write("LICENSE.md", license)
	await write("meta.json", json({
		style: STYLE,
		registry: REGISTRY,
		docs: `https://github.com/${REPO}/tree/${commit}`,
		tailwindCss: `${CLI_PACKAGE}@${cliVersion}/dist/tailwind.css`,
		components: uiNames.length,
		syncedAt: new Date().toISOString(),
	}))
	console.log(`Wrote ${items.size} items, ${Object.keys(versions).length} npm versions to ${path.relative(process.cwd(), OUT)}`)
}

if (import.meta.main) await main()
