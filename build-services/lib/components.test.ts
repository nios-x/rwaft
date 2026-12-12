import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import {
	BASE_CSS_FILE,
	COMPONENT_DIR,
	CSS_MARKER,
	ComponentToolError,
	GLOBAL_CSS,
	REGISTRY_DIR,
	THEME_CSS_FILE,
	componentToolSet,
	extractVariants,
	getComponent,
	listComponents,
	releaseComponentState,
	resolveComponentTools,
	rewriteImports,
	validateTargetPath,
} from "./components.ts"
import { writeFoundation } from "./foundation.ts"
import { describeMetrics, newMetrics, withMetrics } from "./metrics.ts"
import { testPlan } from "./plan.fixture.ts"

/** A project as the prompt flow has it when pages are written: scaffold manifest plus the real foundation. */
async function makeProject(): Promise<string> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rwaft-components-"))
	await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({
		name: "vite-project",
		private: true,
		type: "module",
		scripts: { build: "vite build" },
		dependencies: { "react": "^19.1.0", "react-dom": "^19.1.0", "lucide-react": "^1.60.0", "tailwindcss": "^4.3.3" },
		devDependencies: { "vite": "^8.2.0" },
	}, null, 2))
	await writeFoundation(dir, testPlan())
	return dir
}

const read = (dir: string, file: string) => fs.readFile(path.join(dir, file), "utf-8")
const exists = (dir: string, file: string) => fs.access(path.join(dir, file)).then(() => true, () => false)
const registryFile = async (name: string) =>
	(JSON.parse(await fs.readFile(path.join(REGISTRY_DIR, `${name}.json`), "utf-8")) as { files: Array<{ content: string }> }).files[0]!.content

let project: string

beforeEach(async () => {
	project = await makeProject()
})

afterEach(async () => {
	releaseComponentState(project)
	await fs.rm(project, { recursive: true, force: true })
})

describe("list_components", () => {
	test("names and descriptions only, no source", async () => {
		const components = await listComponents()
		expect(components.length).toBeGreaterThan(50)
		for (const component of components) expect(Object.keys(component).sort()).toEqual(["description", "name"])
		expect(components.find((component) => component.name === "dialog")?.description).toContain("window")
	})
})

describe("get_component", () => {
	test("an unknown name is an error that offers the closest names", async () => {
		const error = await getComponent(project, { name: "dialgo" }).catch((caught: unknown) => caught)
		expect(error).toBeInstanceOf(ComponentToolError)
		expect((error as Error).message).toContain("Unknown component \"dialgo\"")
		expect((error as Error).message).toMatch(/Closest: dialog\b/)
		expect(await exists(project, COMPONENT_DIR)).toBe(false)
	})

	test("default path: written as the registry has it, with import line, exports and variants", async () => {
		const { result } = await getComponent(project, { name: "button" })
		expect(result.written).toEqual(["src/lib/utils.ts", `${COMPONENT_DIR}/button.tsx`])
		expect(result.skipped_existing).toEqual([])
		expect(await read(project, `${COMPONENT_DIR}/button.tsx`)).toBe(await registryFile("button"))
		expect(await read(project, "src/lib/utils.ts")).toBe(await registryFile("utils"))
		expect(result.import).toBe(`import { Button, buttonVariants } from "../components/shadcn/button"`)
		expect(result.exports).toEqual(["Button", "buttonVariants"])
		expect(result.variants.Button?.variant).toEqual(["default", "destructive", "outline", "secondary", "ghost", "link"])
		expect(result.variants.Button?.size).toContain("icon")
		expect(result.notes).toContain("className")
		// The site's own kit is untouched.
		expect(await read(project, "src/components/ui/Button.tsx")).toContain("buttonClasses")
	})

	test("custom path: imports inside copied files point at where things really are", async () => {
		const { result } = await getComponent(project, { name: "calendar", path: "src/features/schedule/calendar.tsx" })
		expect(result.written).toEqual(["src/lib/utils.ts", `${COMPONENT_DIR}/button.tsx`, "src/features/schedule/calendar.tsx"])
		const calendar = await read(project, "src/features/schedule/calendar.tsx")
		expect(calendar).toContain(`from "../../components/shadcn/button"`)
		expect(calendar).not.toContain("@/")
		// Only the import changed.
		expect(calendar).toBe((await registryFile("calendar")).replace("@/registry/new-york-v4/ui/button", "../../components/shadcn/button"))
		expect(result.import).toBe(`import { Calendar, CalendarDayButton } from "../features/schedule/calendar"`)
	})

	test("a later component imports an earlier one from the custom path it was given", async () => {
		await getComponent(project, { name: "dialog", path: "src/components/Booking/dialog.tsx" })
		const { result } = await getComponent(project, { name: "command" })
		expect(result.written).toEqual([`${COMPONENT_DIR}/command.tsx`])
		// command -> dialog -> button: both already there, the dialog at its custom path.
		expect(result.skipped_existing).toEqual([`${COMPONENT_DIR}/button.tsx`, "src/components/Booking/dialog.tsx"])
		expect(await read(project, `${COMPONENT_DIR}/command.tsx`)).toContain(`from "../Booking/dialog"`)
	})

	test("registry dependencies resolve recursively", async () => {
		const { result } = await getComponent(project, { name: "sidebar" })
		for (const name of ["button.tsx", "separator.tsx", "sheet.tsx", "tooltip.tsx", "input.tsx", "skeleton.tsx", "use-mobile.ts", "sidebar.tsx"]) {
			expect(result.written).toContain(`${COMPONENT_DIR}/${name}`)
		}
		// Dependencies are written before what imports them.
		expect(result.written.indexOf(`${COMPONENT_DIR}/button.tsx`)).toBeLessThan(result.written.indexOf(`${COMPONENT_DIR}/sidebar.tsx`))
		const sidebar = await read(project, `${COMPONENT_DIR}/sidebar.tsx`)
		expect(sidebar).toContain(`from "./use-mobile"`)
		expect(sidebar).toContain(`from "./sheet"`)
		expect(sidebar).not.toContain("@/")
	})

	test("idempotent: a second call writes nothing and never overwrites an edited file", async () => {
		await getComponent(project, { name: "dialog" })
		const edited = `${await read(project, `${COMPONENT_DIR}/button.tsx`)}\n// the model's own change\n`
		await fs.writeFile(path.join(project, `${COMPONENT_DIR}/button.tsx`), edited)

		const again = await getComponent(project, { name: "dialog" })
		expect(again.result.written).toEqual([])
		expect(again.result.skipped_existing).toEqual([`${COMPONENT_DIR}/button.tsx`, `${COMPONENT_DIR}/dialog.tsx`])
		expect(again.result.notes).toContain("already in the project")
		expect(await read(project, `${COMPONENT_DIR}/button.tsx`)).toBe(edited)

		// Through another component that needs it, too.
		const alert = await getComponent(project, { name: "alert-dialog" })
		expect(alert.result.written).toEqual([`${COMPONENT_DIR}/alert-dialog.tsx`])
		expect(await read(project, `${COMPONENT_DIR}/button.tsx`)).toBe(edited)
	})

	test("refuses paths outside the project, outside src/, or on the site's own files", async () => {
		const refused = [
			"../outside.tsx",
			"src/../../outside.tsx",
			"/etc/dialog.tsx",
			"C:/Windows/dialog.tsx",
			"src\\components\\dialog.tsx",
			"~/dialog.tsx",
			"components/ui/dialog.tsx",
			"src/components/ui/dialog.tsx",
			"src/App.tsx",
			"src/lib/utils.ts",
			"src/components/dialog.ts",
			"src/components/dialog.jsx",
			"   ",
		]
		for (const target of refused) {
			const error = await getComponent(project, { name: "dialog", path: target }).catch((caught: unknown) => caught)
			expect(error, target).toBeInstanceOf(ComponentToolError)
		}
		expect(await exists(project, COMPONENT_DIR)).toBe(false)
		expect(await exists(project, "src/lib/utils.ts")).toBe(false)
	})

	test("an empty path means the default: models send \"\" for optional fields", async () => {
		const { result } = await getComponent(project, { name: "badge", path: "" })
		expect(result.written).toContain(`${COMPONENT_DIR}/badge.tsx`)
	})

	test("refuses a custom path that already holds something else", async () => {
		await fs.mkdir(path.join(project, "src/components/Booking"), { recursive: true })
		await fs.writeFile(path.join(project, "src/components/Booking/Dialog.tsx"), "export default function Mine() { return null }\n")
		const error = await getComponent(project, { name: "dialog", path: "src/components/Booking/Dialog.tsx" }).catch((caught: unknown) => caught)
		expect((error as Error).message).toContain("already exists and is not the dialog component")
		expect(await read(project, "src/components/Booking/Dialog.tsx")).toContain("Mine")
	})

	test("CSS: base block and missing tokens added once; the site's CSS keeps every line", async () => {
		const original = await read(project, GLOBAL_CSS)
		const first = await getComponent(project, { name: "select" })
		await getComponent(project, { name: "dialog" })
		await getComponent(project, { name: "tabs" })

		const css = await read(project, GLOBAL_CSS)
		expect(css.split(CSS_MARKER).length - 1).toBe(1)
		// Taking the inserted block out gives back the original file exactly.
		const block = css.slice(css.indexOf(CSS_MARKER), css.indexOf("\n", css.indexOf(`@import "./components/shadcn/theme.css"`)) + 1)
		expect(css.replace(block, "")).toBe(original)
		expect(block).toBe(`${CSS_MARKER}\n@import "tw-animate-css";\n@import "./components/shadcn/shadcn.css";\n@import "./components/shadcn/theme.css";\n`)
		// The block sits right after the Tailwind import, with the other imports.
		expect(css.indexOf(CSS_MARKER)).toBeGreaterThan(css.indexOf(`@import "tailwindcss";`))
		expect(css.indexOf(CSS_MARKER)).toBeLessThan(css.indexOf("@theme"))

		const theme = await read(project, THEME_CSS_FILE)
		// New tokens only: nothing the site defines is redefined.
		for (const token of ["background", "foreground", "card", "primary", "secondary", "muted", "accent", "border", "ring"]) {
			expect(theme).not.toMatch(new RegExp(`--color-${token}\\s*:`))
		}
		expect(theme).toContain("--color-popover: var(--popover);")
		expect(theme).toContain("--popover: var(--card);")
		expect(theme).toContain("--card: var(--color-card);")
		expect(theme).toContain("--input: var(--border);")
		expect(theme).toContain("--radius: var(--radius-ui);")
		expect(theme).toMatch(/--destructive: oklch\(0\.577/)
		// None of shadcn's global rules: no base layer, no radius scale, no dark block.
		expect(theme).not.toContain("@layer base")
		expect(theme).not.toMatch(/--radius-(sm|md|lg|xl)\s*:/)
		expect(theme).not.toContain(".dark")
		expect(await read(project, BASE_CSS_FILE)).toContain("@custom-variant data-open")

		expect(first.result.notes).toContain(THEME_CSS_FILE)
		expect(first.cssFiles).toEqual([BASE_CSS_FILE, THEME_CSS_FILE, GLOBAL_CSS])
	})

	test("CSS: a dark site gets shadcn's dark stock values", async () => {
		await writeFoundation(project, testPlan("dark"))
		await getComponent(project, { name: "button" })
		expect(await read(project, THEME_CSS_FILE)).toMatch(/--destructive: oklch\(0\.704/)
	})

	test("package.json: adds what is missing at pinned versions and keeps the rest", async () => {
		const pinned = JSON.parse(await fs.readFile(path.join(REGISTRY_DIR, "npm-versions.json"), "utf-8")) as Record<string, string>
		const manifest = JSON.parse(await read(project, "package.json"))
		manifest.devDependencies["date-fns"] = "^3.0.0"
		await fs.writeFile(path.join(project, "package.json"), JSON.stringify(manifest, null, 2))

		const { packages } = await getComponent(project, { name: "calendar" })
		const after = JSON.parse(await read(project, "package.json"))
		expect(after.dependencies["react-day-picker"]).toBe(pinned["react-day-picker"])
		expect(after.dependencies["radix-ui"]).toBe(pinned["radix-ui"])
		expect(after.dependencies["cn"]).toBe(pinned["cn"])
		expect(after.dependencies["tw-animate-css"]).toBe(pinned["tw-animate-css"])
		// Already declared: left exactly as it was, wherever it was.
		expect(after.dependencies["lucide-react"]).toBe("^1.60.0")
		expect(after.dependencies["date-fns"]).toBeUndefined()
		expect(after.devDependencies["date-fns"]).toBe("^3.0.0")
		expect(after.scripts).toEqual({ build: "vite build" })
		expect(packages).toContain(`react-day-picker@${pinned["react-day-picker"]}`)

		const second = await getComponent(project, { name: "calendar" })
		expect(second.packages).toEqual([])
	})

	test("package.json: a package a file imports but its item does not declare is added too", async () => {
		// button.tsx imports class-variance-authority; its registry item lists only cn and radix-ui.
		const { packages } = await getComponent(project, { name: "button" })
		expect(packages.some((entry) => entry.startsWith("class-variance-authority@"))).toBe(true)
	})

	test("parallel calls for the same component write it once", async () => {
		const results = await Promise.all([
			getComponent(project, { name: "dialog" }),
			getComponent(project, { name: "dialog" }),
			getComponent(project, { name: "alert-dialog" }),
		])
		const writes = results.flatMap(({ result }) => result.written)
		expect(writes.filter((file) => file === `${COMPONENT_DIR}/button.tsx`)).toHaveLength(1)
		expect(writes.filter((file) => file === `${COMPONENT_DIR}/dialog.tsx`)).toHaveLength(1)
	})
})

describe("the tool set", () => {
	test("returns errors as JSON for the model, records metrics, and reports written files", async () => {
		const written: string[] = []
		const tools = componentToolSet(project, (files) => written.push(...files))
		const metrics = newMetrics(true)
		await withMetrics(metrics, async () => {
			expect(JSON.parse(await tools.run("get_component", { name: "nope" })).error).toContain("Unknown component")
			expect(JSON.parse(await tools.run("get_component", { name: "dialog", path: "../x.tsx" })).error).toContain("..")
			const ok = JSON.parse(await tools.run("get_component", { name: "dialog" }))
			expect(ok.import).toContain("DialogContent")
			expect(ok).not.toHaveProperty("content")
			expect(JSON.parse(await tools.run("list_components", {}))).toBeArray()
			expect(JSON.parse(await tools.run("delete_everything", {})).error).toContain("Unknown tool")
		})
		expect(metrics.getComponentCalls).toBe(3)
		expect(metrics.components).toEqual(["dialog"])
		expect(metrics.listComponentsCalls).toBe(1)
		expect(describeMetrics(metrics)).toContain("get_component ×3 (dialog)")
		expect(written).toContain(`${COMPONENT_DIR}/dialog.tsx`)
		expect(written).toContain(THEME_CSS_FILE)
		expect(written).not.toContain(GLOBAL_CSS)
	})
})

describe("helpers", () => {
	test("a build's own choice wins over ENABLE_COMPONENT_TOOLS; none falls back to it", () => {
		const saved = process.env.ENABLE_COMPONENT_TOOLS
		try {
			process.env.ENABLE_COMPONENT_TOOLS = "true"
			expect(resolveComponentTools(false)).toBe(false)
			expect(resolveComponentTools(undefined)).toBe(true)
			process.env.ENABLE_COMPONENT_TOOLS = "false"
			expect(resolveComponentTools(true)).toBe(true)
			expect(resolveComponentTools(undefined)).toBe(false)
			delete process.env.ENABLE_COMPONENT_TOOLS
			expect(resolveComponentTools(undefined)).toBe(false)
		} finally {
			if (saved === undefined) delete process.env.ENABLE_COMPONENT_TOOLS
			else process.env.ENABLE_COMPONENT_TOOLS = saved
		}
	})

	test("validateTargetPath normalises a leading ./", () => {
		expect(validateTargetPath("./src/components/x/dialog.tsx", ".tsx")).toBe("src/components/x/dialog.tsx")
	})

	test("rewriteImports handles every alias form and leaves the rest alone", () => {
		const source = [
			`import { Button } from "@/registry/new-york-v4/ui/button"`,
			`import { Input } from '@/components/ui/input'`,
			`import { useIsMobile } from "@/hooks/use-mobile"`,
			`import { cn } from "@/lib/utils"`,
			`import { Thing } from "@/somewhere/else"`,
			`import * as React from "react"`,
		].join("\n")
		const locations: Record<string, string> = {
			button: "src/components/shadcn/button.tsx",
			input: "src/features/form/input.tsx",
			"use-mobile": "src/components/shadcn/use-mobile.ts",
			utils: "src/lib/utils.ts",
		}
		expect(rewriteImports(source, "src/components/shadcn/sidebar.tsx", (name) => locations[name]).split("\n")).toEqual([
			`import { Button } from "./button"`,
			`import { Input } from '../../features/form/input'`,
			`import { useIsMobile } from "./use-mobile"`,
			`import { cn } from "../../lib/utils"`,
			`import { Thing } from "@/somewhere/else"`,
			`import * as React from "react"`,
		])
	})

	test("extractVariants reads cva configs, quoted keys and comments included", () => {
		const source = `
const chipVariants = cva("base, with a comma", {
  variants: {
    // a comment with a { brace
    tone: { calm: "a", "very-loud": "b, c" },
    size: { sm: \`x\`, lg: "y" },
  },
  defaultVariants: { tone: "calm" },
})
function Chip({ className }) { return <span className={chipVariants({ className })} /> }
function Unrelated() { return null }
export { Chip, Unrelated, chipVariants }
`
		expect(extractVariants(source, ["Chip", "Unrelated", "chipVariants"])).toEqual({
			Chip: { tone: ["calm", "very-loud"], size: ["sm", "lg"] },
		})
	})
})
