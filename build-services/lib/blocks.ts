import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { ToolSet } from "./ai.ts"
import {
	COMPONENT_TOOL_DEFINITIONS,
	ComponentToolError,
	GLOBAL_CSS,
	REGISTRY_DIR,
	SHADCN,
	getComponent,
	listComponents,
	type GetComponentOutcome,
	type Registry,
	type RegistryItem,
} from "./components.ts"
import { jobLog } from "./joblog.ts"
import { recordGetComponent, recordListComponents } from "./metrics.ts"

/**
 * The Minimalist block library: page sections written once, in
 * registry/blocks/<name>.tsx, from shadcn primitives and token classes only,
 * taking their content as props. The page writer adds a block and passes it
 * content, so it spends tokens on the content and the composition, not on
 * restyling a hero for the hundredth time.
 *
 * Each block starts with a header the library reads:
 *
 *   @category   navigation | marketing | app | auth | commerce | content | interactive
 *   @description one line for list_blocks
 *   @uses       shadcn items and other blocks it imports
 *   @internal   a helper the blocks share, not offered on its own
 *
 * A Minimalist site keeps shadcn's own layout: primitives in
 * src/components/ui/, blocks in src/components/blocks/, cn in src/lib/utils.ts.
 */

export const BLOCKS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "registry", "blocks")
export const BLOCK_DIR = "src/components/blocks"
export const UI_DIR = "src/components/ui"

/** npm packages only blocks use; everything else is pinned with the shadcn copy. */
export const BLOCK_VERSIONS: Record<string, string> = {
	"@tanstack/react-table": "8.21.3",
}

export interface BlockInfo {
	name: string
	category: string
	description: string
	/** shadcn items and blocks it needs. */
	uses: string[]
	internal: boolean
	/** The exported prop types, as the model should read them. */
	props: string
	source: string
}

const tag = (header: string, name: string) => new RegExp(`@${name}\\b[ \\t]*([^\\n]*)`).exec(header)?.[1]?.trim()

/**
 * The `export interface` and `export type` declarations of a block, which are
 * its contract: each runs until its brackets close at the end of a line that
 * does not continue the type (no trailing `|`, `&`, `=` or `,`, and no next
 * line starting with `|` or `&`).
 */
export function exportedTypes(source: string): string {
	const lines = source.split("\n")
	const parts: string[] = []
	for (let start = 0; start < lines.length; start++) {
		if (!/^export (?:interface|type) /.test(lines[start]!)) continue
		let depth = 0
		let end = start
		for (; end < lines.length; end++) {
			const line = lines[end]!.replace(/\/\/.*$/, "")
			for (const char of line) {
				if ("{([".includes(char)) depth++
				else if ("})]".includes(char)) depth--
			}
			const continues = /[|&=,{(]\s*$/.test(line) || /^\s*[|&]/.test(lines[end + 1] ?? "")
			if (depth <= 0 && !continues) break
		}
		parts.push(lines.slice(start, end + 1).join("\n"))
		start = end
	}
	return parts.join("\n\n")
}

export function parseBlock(name: string, source: string): BlockInfo {
	const header = /^\/\*\*([\s\S]*?)\*\//.exec(source)?.[1] ?? ""
	const description = tag(header, "description")
	const category = tag(header, "category")
	if (!description || !category) throw new Error(`Block ${name} needs @category and @description in its header`)
	return {
		name,
		category,
		description,
		uses: (tag(header, "uses") ?? "").split(",").map((entry) => entry.trim()).filter(Boolean),
		internal: /@internal\b/.test(header),
		props: exportedTypes(source),
		source,
	}
}

let cache: Promise<Map<string, BlockInfo>> | null = null

export function loadBlocks(): Promise<Map<string, BlockInfo>> {
	cache ??= (async () => {
		const blocks = new Map<string, BlockInfo>()
		for (const file of (await fs.readdir(BLOCKS_DIR)).filter((entry) => entry.endsWith(".tsx")).sort()) {
			const name = file.replace(/\.tsx$/, "")
			blocks.set(name, parseBlock(name, await fs.readFile(path.join(BLOCKS_DIR, file), "utf-8")))
		}
		return blocks
	})()
	cache.catch(() => {
		cache = null
	})
	return cache
}

export interface BlockSummary {
	name: string
	category: string
	description: string
	props: string
}

/** What list_blocks returns: every block a page may add, optionally one category's. */
export async function listBlocks(category?: string): Promise<BlockSummary[]> {
	return [...(await loadBlocks()).values()]
		.filter((block) => !block.internal && (!category || block.category === category))
		.map(({ name, category: group, description, props }) => ({ name, category: group, description, props }))
}

export const blockNames = async () => (await listBlocks()).map((block) => block.name)

/**
 * The registry a Minimalist site copies from: the blocks, and shadcn's items
 * at shadcn's standard paths. The site's index.css already holds everything
 * shadcn's base CSS adds (lib/minimal.ts), so a call adds no CSS.
 */
export const MINIMAL: Registry = {
	...SHADCN,
	name: "minimalist",
	dir: REGISTRY_DIR,
	componentDir: UI_DIR,
	defaultTarget: (item, file, fileName) =>
		item.type === "registry:block" ? `${BLOCK_DIR}/${fileName}`
			: item.name === "utils" ? "src/lib/utils.ts"
			: file.type === "registry:hook" || file.path.includes("/hooks/") ? `src/hooks/${fileName}`
			: `${UI_DIR}/${fileName}`,
	basePackages: [],
	ensureCss: async () => ({ added: false, files: [], tokens: [] }),
	extraVersions: BLOCK_VERSIONS,
	async load(name: string): Promise<RegistryItem | null> {
		const block = (await loadBlocks()).get(name)
		if (!block) return null
		return {
			name,
			type: "registry:block",
			registryDependencies: block.uses,
			files: [{ path: `registry/blocks/${name}.tsx`, content: block.source, type: "registry:block" }],
		}
	},
}

/** Adds a block, and every primitive and block it needs, to the project. */
export async function addBlock(projectDir: string, name: unknown): Promise<GetComponentOutcome & { props: string }> {
	const names = await blockNames()
	const outcome = await getComponent(projectDir, { name }, { registry: MINIMAL, names, listTool: "list_blocks" })
	const block = (await loadBlocks()).get(String(name).trim().toLowerCase())!
	return { ...outcome, props: block.props }
}

/** A helper the blocks share (smart-link, item-image, section, cart-store), which the site's own setup adds. Never the model's. */
export async function addHelper(projectDir: string, name: string): Promise<GetComponentOutcome> {
	if (!(await loadBlocks()).get(name)?.internal) throw new ComponentToolError(`${name} is not a block helper`)
	return getComponent(projectDir, { name }, { registry: MINIMAL, unlisted: true })
}

/** A shadcn primitive at src/components/ui/<name>.tsx. Blocks are added with addBlock. */
export async function addPrimitive(projectDir: string, args: { name?: unknown; path?: unknown }): Promise<GetComponentOutcome> {
	const blocks = await blockNames()
	if (typeof args.name === "string" && blocks.includes(args.name.trim().toLowerCase())) {
		throw new ComponentToolError(`${args.name} is a block: add it with add_block.`)
	}
	return getComponent(projectDir, args, { registry: MINIMAL })
}

/**
 * Blocks and primitives a file imports that the project does not have yet,
 * copied in from the registry. A page or a change may name any block or
 * shadcn primitive by its path; this makes that import true instead of a
 * failed build. Returns the files it added.
 */
export async function addMissingRegistryImports(projectDir: string, files: string[]): Promise<string[]> {
	const added: string[] = []
	const blocks = await loadBlocks()
	const primitives = new Set((await listComponents(MINIMAL)).map((component) => component.name))
	for (const file of files.filter((candidate) => /\.(tsx|ts)$/.test(candidate))) {
		const source = await fs.readFile(path.join(projectDir, file), "utf-8").catch(() => "")
		for (const match of source.matchAll(/["'](?:\.\.?\/)+(?:components\/)?(blocks|ui)\/([\w-]+)["']/g)) {
			const [, kind, name] = match as unknown as [string, "blocks" | "ui", string]
			const target = path.join(projectDir, kind === "blocks" ? BLOCK_DIR : UI_DIR, `${name}.tsx`)
			if (await fs.access(target).then(() => true, () => false)) continue
			try {
				if (kind === "blocks" && blocks.has(name)) {
					const block = blocks.get(name)!
					added.push(...(block.internal ? await addHelper(projectDir, name) : await addBlock(projectDir, name)).result.written)
				} else if (kind === "ui" && primitives.has(name)) {
					added.push(...(await addPrimitive(projectDir, { name })).result.written)
				}
			} catch (error) {
				if (!(error instanceof ComponentToolError)) throw error
			}
		}
	}
	if (added.length > 0) jobLog(`Added what the code imports from the registry: ${added.join(", ")}`)
	return added
}

// ── Tools ───────────────────────────────────────────────────────────────────

export const BLOCK_TOOL_DEFINITIONS = [
	{
		type: "function" as const,
		function: {
			name: "list_blocks",
			description: "List the page-section blocks add_block can add: [{ name, category, description, props }]. props is the block's TypeScript contract.",
			parameters: {
				type: "object",
				properties: {
					category: { type: "string", enum: ["navigation", "marketing", "app", "auth", "commerce", "content", "interactive"], description: "Only this category's blocks." },
				},
			},
		},
	},
	{
		type: "function" as const,
		function: {
			name: "add_block",
			description: "Add a block, and every shadcn primitive and block it needs, to src/components/blocks/. The files are written for you: never output their code and never change them. Returns the import line and the props to pass.",
			parameters: {
				type: "object",
				properties: { name: { type: "string", description: "Block name from list_blocks, e.g. \"hero-split-preview\"." } },
				required: ["name"],
			},
		},
	},
	// list_components and get_component, for the shadcn primitives inside a section, at src/components/ui/.
	...COMPONENT_TOOL_DEFINITIONS.map((tool) => tool.function.name === "get_component"
		? { ...tool, function: { ...tool.function, description: "Add a shadcn/ui primitive (dialog, select, tabs, table, ...) and anything it depends on to src/components/ui/. The files are written for you: never output their code. Returns the import line, the exports and the variants." } }
		: tool),
]

/**
 * The four tools of a Minimalist page writer. `onWritten` hears about every
 * file a call wrote, so the page writer can claim them.
 */
export function blockToolSet(projectDir: string, onWritten?: (files: string[]) => void): ToolSet {
	const report = (name: string, written: string[], packages: string[]) => {
		onWritten?.(written.filter((file) => file !== GLOBAL_CSS))
		jobLog(`  ${name}: ${written.length ? `added ${written.join(", ")}` : "already in the project"}${packages.length ? ` · ${packages.join(", ")}` : ""}`)
	}
	return {
		definitions: BLOCK_TOOL_DEFINITIONS,
		async run(tool, args) {
			try {
				if (tool === "list_blocks") {
					recordListComponents()
					return JSON.stringify(await listBlocks(typeof args.category === "string" ? args.category : undefined))
				}
				if (tool === "list_components") {
					recordListComponents()
					return JSON.stringify(await listComponents(MINIMAL))
				}
				if (tool === "add_block") {
					const { result, packages, props } = await addBlock(projectDir, args.name)
					recordGetComponent(String(args.name).trim().toLowerCase())
					report(`block ${String(args.name)}`, result.written, packages)
					return JSON.stringify({ ...result, props })
				}
				if (tool === "get_component") {
					const { result, packages } = await addPrimitive(projectDir, args)
					recordGetComponent(String(args.name).trim().toLowerCase())
					report(`shadcn ${String(args.name)}`, result.written, packages)
					return JSON.stringify(result)
				}
				return JSON.stringify({ error: `Unknown tool ${tool}. The tools are list_blocks, add_block, list_components and get_component.` })
			} catch (error) {
				if (tool === "add_block" || tool === "get_component") recordGetComponent(undefined)
				if (!(error instanceof ComponentToolError)) throw error
				return JSON.stringify({ error: error.message })
			}
		},
	}
}
