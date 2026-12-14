/**
 * The design overhaul's four sample prompts (two home-goods stores, a task
 * manager, a snake game), generated and built in one or more design modes, for
 * before/after screenshots.
 *
 *   bun scripts/regenerate-samples.ts --modes off,minimalist [--only store-a]
 *
 * Calls the real model (the keys in build-services/.env), so it costs quota:
 * per prompt and mode, one plan call, then one call per page plus fix-ups.
 * Each build lands in outputs/samples/<id>-<mode>/: dist/ to serve at /,
 * report.json (pages, blocks, design.json, metrics, design-lint findings) and
 * src/ for reading. Serve a build with `bun scripts/serve-dist.ts <dist> <port>`.
 */

import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { releaseComponentState, type ComponentMode } from "../lib/components.ts"
import { lintProject } from "../lib/designlint.ts"
import { BUILD_DEPENDENCIES, RUNTIME_DEPENDENCIES } from "../lib/deps.ts"
import { stripBannedFonts } from "../lib/fonts.ts"
import { writeFoundation } from "../lib/foundation.ts"
import { describeMetrics, newMetrics, withMetrics } from "../lib/metrics.ts"
import { isMinimalSite, writeMinimalTheme } from "../lib/minimal.ts"
import { planMinimalApp, writeMinimalFoundation } from "../lib/minimal-site.ts"
import { generatePages } from "../lib/pages.ts"
import { resolvePhotos } from "../lib/photos.ts"
import { planApp, type AppPlan } from "../lib/plan.ts"
import { buildProject, installDependencies } from "../lib/run.ts"

export const SAMPLES = [
	{ id: "store-a", prompt: "An online store for a small home-goods brand that sells handmade stoneware: teapots, cups, bowls and vases. Product pages, a cart and checkout." },
	{ id: "store-b", prompt: "A home-goods shop for a studio making oak furniture, linen lamps and wool throws, with a journal about how things are made and a checkout." },
	{ id: "tasks", prompt: "TaskMatrix: a keyboard-first task manager with lists, due dates, priorities and a focus view for today." },
	{ id: "snake", prompt: "Neon Slither: a retro snake game with a score, a best score and speed levels." },
]

const OUT = path.join(import.meta.dir, "..", "..", "outputs", "samples")

async function scaffold(): Promise<string> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rwaft-sample-"))
	await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({
		name: "vite-project", private: true, version: "0.0.0", type: "module", scripts: { build: "vite build" },
		dependencies: { ...RUNTIME_DEPENDENCIES }, devDependencies: { ...BUILD_DEPENDENCIES },
	}, null, 2))
	await fs.writeFile(path.join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { jsx: "react-jsx", target: "ES2023", module: "ESNext", lib: ["ES2023", "DOM", "DOM.Iterable"], types: ["vite/client"], moduleResolution: "Bundler", allowImportingTsExtensions: true, skipLibCheck: true, noEmit: true, strict: false }, include: ["src"] }, null, 2))
	await fs.writeFile(path.join(dir, "vite.config.ts"), `import { defineConfig } from "vite"\nimport react from "@vitejs/plugin-react"\nimport tailwindcss from "@tailwindcss/vite"\n\nexport default defineConfig({\n\tplugins: [react(), tailwindcss()]\n})\n`)
	await fs.writeFile(path.join(dir, "index.html"), `<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8" />\n    <title>App</title>\n  </head>\n  <body>\n    <div id="root"></div>\n    <script type="module" src="./src/main.tsx"></script>\n  </body>\n</html>\n`)
	await fs.mkdir(path.join(dir, "src"), { recursive: true })
	await fs.writeFile(path.join(dir, "src/main.tsx"), `import { StrictMode } from "react"\nimport { createRoot } from "react-dom/client"\nimport App from "./App"\nimport "./index.css"\n\ncreateRoot(document.getElementById("root")!).render(\n\t<StrictMode>\n\t\t<App />\n\t</StrictMode>\n)\n`)
	await fs.writeFile(path.join(dir, "src/index.css"), `@import "tailwindcss";\n`)
	return dir
}

async function generate(sample: (typeof SAMPLES)[number], mode: ComponentMode) {
	const dir = await scaffold()
	const metrics = newMetrics(mode !== "off", mode === "shadcn" || mode === "off" ? undefined : mode)
	const started = Date.now()
	let plan: AppPlan | undefined
	let error: string | undefined
	try {
		await withMetrics(metrics, async () => {
			if (mode === "minimalist") {
				const [minimal] = await Promise.all([planMinimalApp(sample.prompt), installDependencies(dir, "--legacy-peer-deps")])
				plan = minimal
				await writeMinimalFoundation(dir, minimal)
			} else {
				const [legacy] = await Promise.all([planApp(sample.prompt), installDependencies(dir, "--legacy-peer-deps")])
				plan = legacy
				await writeFoundation(dir, legacy)
			}
			await generatePages(dir, plan!, sample.prompt, { components: mode })
		})
		await resolvePhotos(dir)
		await stripBannedFonts(dir)
		if (await isMinimalSite(dir)) await writeMinimalTheme(dir)
		await installDependencies(dir, "--legacy-peer-deps")
		await buildProject(dir)
	} catch (caught) {
		error = (caught as Error).message.slice(0, 2_000)
	}
	const target = path.join(OUT, `${sample.id}-${mode}`)
	await fs.rm(target, { recursive: true, force: true })
	await fs.mkdir(target, { recursive: true })
	await fs.cp(path.join(dir, "src"), path.join(target, "src"), { recursive: true }).catch(() => {})
	await fs.cp(path.join(dir, "dist"), path.join(target, "dist"), { recursive: true }).catch(() => {})
	await fs.copyFile(path.join(dir, "design.json"), path.join(target, "design.json")).catch(() => {})
	const lint = await lintProject(dir)
	const report = {
		id: sample.id, mode, prompt: sample.prompt, seconds: Math.round((Date.now() - started) / 1000), error,
		pages: plan?.pages.map((page) => ({ name: page.name, path: page.path, nav: page.nav ?? page.name, blocks: page.blocks?.map((block) => block.block) ?? page.sections })),
		design: plan?.minimal?.design ?? { mood: plan?.design.mood, fonts: plan?.design.fonts, palette: plan?.design.palette },
		metrics, lint: { errors: lint.errors, warnings: lint.warnings, findings: lint.findings.slice(0, 40) },
	}
	await fs.writeFile(path.join(target, "report.json"), JSON.stringify(report, null, 2))
	console.log(`${sample.id} ${mode}: ${error ? `FAILED ${error.split("\n")[0]}` : "built"} · ${describeMetrics(metrics)} · lint ${lint.errors} errors, ${lint.warnings} warnings · ${report.seconds}s`)
	releaseComponentState(dir)
	await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
}

async function main() {
	const arg = (name: string) => { const index = process.argv.indexOf(`--${name}`); return index === -1 ? undefined : process.argv[index + 1] }
	const modes = (arg("modes") ?? "off,minimalist").split(",") as ComponentMode[]
	const only = arg("only")?.split(",")
	for (const sample of SAMPLES.filter((entry) => !only || only.includes(entry.id))) {
		for (const mode of modes) await generate(sample, mode)
	}
}

if (import.meta.main) await main()
