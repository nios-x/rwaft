import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { ORZA, getComponent, releaseComponentState } from "./components.ts"
import { BUILD_DEPENDENCIES, RUNTIME_DEPENDENCIES } from "./deps.ts"
import { writeFoundation } from "./foundation.ts"
import { testPlan } from "./plan.fixture.ts"
import { buildProject, installDependencies, run } from "./run.ts"
import { assertNoUndefinedIdentifiers } from "./validate.ts"

/**
 * A generated site in the orza design mode: the planner's design with orza's
 * components, built the way the prompt flow builds one. Installs real
 * packages, so it is opt-in:
 *
 *   RUN_INTEGRATION=1 bun test lib/orza.integration.test.ts
 */

const enabled = process.env.RUN_INTEGRATION === "1"
let project = ""

const TSCONFIG = {
	compilerOptions: {
		jsx: "react-jsx", target: "ES2023", module: "ESNext", lib: ["ES2023", "DOM", "DOM.Iterable"], types: ["vite/client"],
		moduleResolution: "Bundler", allowImportingTsExtensions: true, allowArbitraryExtensions: true, skipLibCheck: true,
		noEmit: true, verbatimModuleSyntax: false, moduleDetection: "force", strict: false,
	},
	include: ["src"],
}

const BOOK_PAGE = `import { useState } from "react"
import { Button } from "../components/orza/button"
import { Badge } from "../components/orza/badge"
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "../components/orza/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/orza/tabs"
import { Switch } from "../components/orza/switch"
import { Section, SectionHeader } from "../components/ui/Section"

export default function Book() {
	const [reminders, setReminders] = useState(true)
	return (
		<Section>
			<SectionHeader title="Book a class" description="Pick a morning that suits you." />
			<Badge variant="flare" dot>New times</Badge>
			<Tabs defaultValue="mon">
				<TabsList>
					<TabsTrigger value="mon">Monday</TabsTrigger>
					<TabsTrigger value="wed">Wednesday</TabsTrigger>
				</TabsList>
				<TabsContent value="mon">Slow flow, 7:30</TabsContent>
				<TabsContent value="wed">Strength, 18:00</TabsContent>
			</Tabs>
			<Switch checked={reminders} onCheckedChange={setReminders} aria-label="Reminders" />
			<Dialog>
				<DialogTrigger asChild>
					<Button variant="flare" className="mt-6">Confirm</Button>
				</DialogTrigger>
				<DialogContent>
					<DialogTitle>Slow flow, 7:30</DialogTitle>
					<DialogDescription>Mats and blocks are at the studio.</DialogDescription>
				</DialogContent>
			</Dialog>
		</Section>
	)
}
`

const HOME_PAGE = `import { Link } from "react-router-dom"
import { Button } from "../components/orza/button"
import { Section, SectionHeader } from "../components/ui/Section"

export default function Home() {
	return (
		<Section>
			<SectionHeader title="Juniper Studio" description="Yoga classes in the old mill." />
			<Button asChild size="lg"><Link to="/book">Book a class</Link></Button>
		</Section>
	)
}
`

async function makeSite(): Promise<string> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rwaft-orza-build-"))
	await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({
		name: "vite-project", private: true, version: "0.0.0", type: "module", scripts: { build: "vite build" },
		dependencies: { ...RUNTIME_DEPENDENCIES }, devDependencies: { ...BUILD_DEPENDENCIES },
	}, null, 2))
	await fs.writeFile(path.join(dir, "tsconfig.json"), JSON.stringify(TSCONFIG, null, 2))
	await fs.writeFile(path.join(dir, "vite.config.ts"), `import { defineConfig } from "vite"\nimport react from "@vitejs/plugin-react"\nimport tailwindcss from "@tailwindcss/vite"\n\nexport default defineConfig({\n\tplugins: [react(), tailwindcss()]\n})\n`)
	await fs.mkdir(path.join(dir, "src/pages"), { recursive: true })
	await fs.writeFile(path.join(dir, "src/main.tsx"), `import { StrictMode } from "react"\nimport { createRoot } from "react-dom/client"\nimport App from "./App"\nimport "./index.css"\n\ncreateRoot(document.getElementById("root")!).render(\n\t<StrictMode>\n\t\t<App />\n\t</StrictMode>\n)\n`)
	await writeFoundation(dir, testPlan())
	return dir
}

describe.skipIf(!enabled)("a generated site with orza components", () => {
	beforeAll(async () => {
		project = await makeSite()
		for (const name of ["button", "badge", "dialog", "tabs", "switch"]) await getComponent(project, { name }, { registry: ORZA })
		await fs.writeFile(path.join(project, "src/pages/Book.tsx"), BOOK_PAGE)
		await fs.writeFile(path.join(project, "src/pages/Home.tsx"), HOME_PAGE)
		await installDependencies(project, "--legacy-peer-deps")
	}, 600_000)

	afterAll(async () => {
		if (!project) return
		releaseComponentState(project)
		if (process.env.KEEP_INTEGRATION_PROJECT === "1") console.log(`Kept ${project}`)
		else await fs.rm(project, { recursive: true, force: true })
	}, 300_000)

	test("vite build passes, and so does the undefined-identifier check", async () => {
		await buildProject(project)
		await assertNoUndefinedIdentifiers(project)
	}, 600_000)

	test("the copied orza files typecheck cleanly", async () => {
		const output = await run("npx --no-install tsc --noEmit", { cwd: project, timeoutMs: 300_000 })
			.then((result) => result.output, (error: Error) => error.message)
		expect(output.split("\n").filter((line) => /src\/(components\/orza|lib\/orza)/.test(line) && /error TS/.test(line))).toEqual([])
	}, 600_000)

	test("the built CSS has the site's palette, and orza's colours drawn from it", async () => {
		const assets = path.join(project, "dist/assets")
		const css = await fs.readFile(path.join(assets, (await fs.readdir(assets)).find((file) => file.endsWith(".css"))!), "utf-8")
		expect(css).toContain("--color-primary:#3f6212")
		expect(css).toMatch(/--orza-sail:var\(--color-primary/)
		expect(css).toContain(".bg-orza-primary")
	})
})
