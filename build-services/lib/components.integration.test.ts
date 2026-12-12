import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { getComponent, releaseComponentState } from "./components.ts"
import { BUILD_DEPENDENCIES, RUNTIME_DEPENDENCIES } from "./deps.ts"
import { writeFoundation } from "./foundation.ts"
import { testPlan } from "./plan.fixture.ts"
import { buildProject, installDependencies, run } from "./run.ts"
import { assertNoUndefinedIdentifiers } from "./validate.ts"

/**
 * A generated site that uses dialog and calendar at custom paths, built the
 * way the prompt flow builds one: npm install, vite build, then the
 * undefined-identifier check. Installs real packages, so it is opt-in:
 *
 *   RUN_INTEGRATION=1 bun test lib/components.integration.test.ts
 *
 * The project mirrors scaffoldViteProject (index.ts) after
 * normalizeGeneratedProject: the template's manifest and tsconfig with the
 * pipeline's additions, the React entry, the real foundation. The pages stand
 * in for the model's answer.
 */

const enabled = process.env.RUN_INTEGRATION === "1"
let project = ""

const TEMPLATE_PACKAGE = {
	name: "vite-project",
	private: true,
	version: "0.0.0",
	type: "module",
	scripts: { dev: "vite", build: "vite build", preview: "vite preview" },
	devDependencies: { typescript: "~6.0.2", vite: "^8.2.0" } as Record<string, string>,
	dependencies: { "@tailwindcss/vite": "^4.3.3", tailwindcss: "^4.3.3" } as Record<string, string>,
}

const TSCONFIG = {
	compilerOptions: {
		jsx: "react-jsx",
		target: "ES2023",
		module: "ESNext",
		lib: ["ES2023", "DOM", "DOM.Iterable"],
		types: ["vite/client"],
		moduleResolution: "Bundler",
		allowImportingTsExtensions: true,
		allowArbitraryExtensions: true,
		skipLibCheck: true,
		noEmit: true,
		verbatimModuleSyntax: false,
		moduleDetection: "force",
		strict: false,
	},
	include: ["src"],
}

const BOOK_PAGE = `import { useState } from "react"
import { Calendar } from "../features/schedule/calendar"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "../components/Booking/dialog"
import { Button } from "../components/ui/Button"
import { Section, SectionHeader } from "../components/ui/Section"

export default function Book() {
	const [date, setDate] = useState<Date | undefined>(new Date(2027, 0, 12))
	return (
		<Section>
			<SectionHeader title="Book a class" description="Pick a morning that suits you." />
			<Calendar mode="single" selected={date} onSelect={setDate} className="rounded-ui border border-border" />
			<Dialog>
				<DialogTrigger asChild>
					<Button className="mt-6">Confirm {date?.toDateString()}</Button>
				</DialogTrigger>
				<DialogContent className="bg-card">
					<DialogHeader>
						<DialogTitle className="font-heading">Slow flow, 7:30</DialogTitle>
						<DialogDescription>Mats and blocks are at the studio.</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button variant="outline">Change</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</Section>
	)
}
`

const HOME_PAGE = `import { Link } from "react-router-dom"
import { Section, SectionHeader } from "../components/ui/Section"
import { buttonClasses } from "../components/ui/Button"

export default function Home() {
	return (
		<Section>
			<SectionHeader title="Juniper Studio" description="Yoga classes in the old mill." />
			<Link to="/book" className={buttonClasses("primary", "lg")}>Book a class</Link>
		</Section>
	)
}
`

async function makeSite(): Promise<string> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rwaft-components-build-"))
	const pkg = structuredClone(TEMPLATE_PACKAGE)
	for (const [name, version] of Object.entries(RUNTIME_DEPENDENCIES)) if (!pkg.dependencies[name] && !pkg.devDependencies[name]) pkg.dependencies[name] = version
	for (const [name, version] of Object.entries(BUILD_DEPENDENCIES)) if (!pkg.dependencies[name] && !pkg.devDependencies[name]) pkg.devDependencies[name] = version
	await fs.writeFile(path.join(dir, "package.json"), JSON.stringify(pkg, null, 2))
	await fs.writeFile(path.join(dir, "tsconfig.json"), JSON.stringify(TSCONFIG, null, 2))
	await fs.writeFile(path.join(dir, "vite.config.ts"), `import { defineConfig } from "vite"\nimport react from "@vitejs/plugin-react"\nimport tailwindcss from "@tailwindcss/vite"\n\nexport default defineConfig({\n\tplugins: [react(), tailwindcss()]\n})\n`)
	await fs.mkdir(path.join(dir, "src/pages"), { recursive: true })
	await fs.writeFile(path.join(dir, "src/main.tsx"), `import { StrictMode } from "react"\nimport { createRoot } from "react-dom/client"\nimport App from "./App"\nimport "./index.css"\n\ncreateRoot(document.getElementById("root")!).render(\n\t<StrictMode>\n\t\t<App />\n\t</StrictMode>\n)\n`)
	await writeFoundation(dir, testPlan())
	return dir
}

describe.skipIf(!enabled)("a generated site with shadcn components", () => {
	beforeAll(async () => {
		project = await makeSite()
		const dialog = await getComponent(project, { name: "dialog", path: "src/components/Booking/dialog.tsx" })
		const calendar = await getComponent(project, { name: "calendar", path: "src/features/schedule/calendar.tsx" })
		expect(dialog.result.written).toContain("src/components/Booking/dialog.tsx")
		expect(calendar.result.written).toContain("src/features/schedule/calendar.tsx")
		await fs.writeFile(path.join(project, "src/pages/Book.tsx"), BOOK_PAGE)
		await fs.writeFile(path.join(project, "src/pages/Home.tsx"), HOME_PAGE)
		await installDependencies(project, "--legacy-peer-deps")
	}, 600_000)

	afterAll(async () => {
		if (!project) return
		releaseComponentState(project)
		if (process.env.KEEP_INTEGRATION_PROJECT === "1") console.log(`Kept ${project}`)
		else await fs.rm(project, { recursive: true, force: true })
	})

	test("vite build passes, and so does the undefined-identifier check", async () => {
		await buildProject(project)
		await assertNoUndefinedIdentifiers(project)
	}, 600_000)

	test("the copied components typecheck cleanly", async () => {
		const output = await run("npx --no-install tsc --noEmit", { cwd: project, timeoutMs: 300_000 })
			.then((result) => result.output, (error: Error) => error.message)
		const ours = output.split("\n").filter((line) => /src\/(components\/(shadcn|Booking)|features|lib)\//.test(line) && /error TS/.test(line))
		expect(ours).toEqual([])
	}, 600_000)

	test("the built CSS has the site's tokens, shadcn's tokens and the animations", async () => {
		const assets = path.join(project, "dist/assets")
		const cssFile = (await fs.readdir(assets)).find((file) => file.endsWith(".css"))!
		const css = await fs.readFile(path.join(assets, cssFile), "utf-8")
		// The site's palette, untouched.
		expect(css).toContain("--color-primary:#3f6212")
		// shadcn's names resolve onto it.
		expect(css).toMatch(/--popover:var\(--card\)/)
		expect(css).toMatch(/--card:var\(--color-card\)/)
		// tw-animate-css and shadcn's custom variants made it through.
		expect(css).toContain("--tw-enter-opacity")
		// Each source file appears in the bundle: the custom paths resolved.
		const js = (await fs.readdir(assets)).find((file) => file.endsWith(".js"))!
		const bundle = await fs.readFile(path.join(assets, js), "utf-8")
		expect(bundle).toContain("dialog-content")
		expect(bundle).toContain("calendar")
	})
})
