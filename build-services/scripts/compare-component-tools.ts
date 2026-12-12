/**
 * Average output tokens of page generation with the component tools off and
 * on, over five fixed prompts.
 *
 *   bun scripts/compare-component-tools.ts            # all five prompts
 *   bun scripts/compare-component-tools.ts --prompts 2
 *
 * Calls the real model (the keys in build-services/.env), so it costs quota:
 * per prompt one plan call, then for each mode one call per page plus any file
 * repairs and usability fixes. Each prompt is planned once and both modes
 * write pages for that same plan, so the plan is not a variable. Nothing is
 * installed or built: this measures generation, not whether the site builds.
 */

import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { releaseComponentState } from "../lib/components.ts"
import { writeFoundation } from "../lib/foundation.ts"
import { describeMetrics, newMetrics, withMetrics, type GenerationMetrics } from "../lib/metrics.ts"
import { generatePages } from "../lib/pages.ts"
import { planApp, type AppPlan } from "../lib/plan.ts"

const PROMPTS = [
	"A booking site for a small yoga studio: class schedule, a page to book a class with a date picker, and a contact page.",
	"A dashboard for a bakery owner to track daily orders, with filters, a table of orders and a dialog to add one.",
	"A landing page for a note-taking app with pricing tiers, an FAQ accordion and a newsletter sign-up form.",
	"A settings page for a project management tool with tabs for profile, notifications and billing, using switches and selects.",
	"A portfolio for a wedding photographer with a gallery, a pricing page and an enquiry form with a date field.",
]

interface Run {
	prompt: string
	mode: "off" | "on"
	metrics: GenerationMetrics
	error?: string
}

async function generate(plan: AppPlan, prompt: string, tools: boolean): Promise<Run> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rwaft-compare-"))
	process.env.ENABLE_COMPONENT_TOOLS = tools ? "true" : "false"
	const metrics = newMetrics(tools)
	try {
		await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "compare", private: true, type: "module", dependencies: { react: "^19.1.0", "react-dom": "^19.1.0", "lucide-react": "^1.60.0", "react-router-dom": "^7.18.0" } }, null, 2))
		await writeFoundation(dir, plan)
		await withMetrics(metrics, () => generatePages(dir, plan, prompt))
		return { prompt, mode: tools ? "on" : "off", metrics }
	} catch (error) {
		return { prompt, mode: tools ? "on" : "off", metrics, error: (error as Error).message }
	} finally {
		releaseComponentState(dir)
		await fs.rm(dir, { recursive: true, force: true })
	}
}

const average = (values: number[]) => (values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : 0)

async function main() {
	const limit = Number(process.argv[process.argv.indexOf("--prompts") + 1]) || PROMPTS.length
	const runs: Run[] = []
	for (const prompt of PROMPTS.slice(0, limit)) {
		console.log(`\n=== ${prompt}`)
		const plan = await planApp(prompt)
		// Alternate which mode goes first, so neither always gets the warmer rate limits.
		const order = runs.length % 4 === 0 ? [false, true] : [true, false]
		for (const tools of order) {
			const run = await generate(plan, prompt, tools)
			console.log(`  tools ${run.mode}: ${describeMetrics(run.metrics)}${run.error ? ` · FAILED: ${run.error}` : ""}`)
			runs.push(run)
		}
	}

	const ok = runs.filter((run) => !run.error)
	const summary = (mode: "off" | "on") => {
		const selected = ok.filter((run) => run.mode === mode)
		return {
			runs: selected.length,
			avgOutputTokens: average(selected.map((run) => run.metrics.outputTokens)),
			avgInputTokens: average(selected.map((run) => run.metrics.inputTokens)),
			avgModelCalls: average(selected.map((run) => run.metrics.modelCalls)),
			avgGetComponent: average(selected.map((run) => run.metrics.getComponentCalls)),
		}
	}
	const off = summary("off")
	const on = summary("on")
	console.log("\n=== Averages over successful runs")
	console.table({ off, on })
	if (off.avgOutputTokens > 0) {
		const change = ((on.avgOutputTokens - off.avgOutputTokens) / off.avgOutputTokens) * 100
		console.log(`Output tokens with tools: ${change >= 0 ? "+" : ""}${change.toFixed(1)}% · input tokens: ${on.avgInputTokens - off.avgInputTokens >= 0 ? "+" : ""}${on.avgInputTokens - off.avgInputTokens} per generation`)
	}
	const pulled = ok.filter((run) => run.mode === "on").flatMap((run) => run.metrics.components)
	console.log(`Components pulled: ${pulled.length ? [...new Set(pulled)].join(", ") : "none"}`)
	if (runs.length !== ok.length) console.log(`${runs.length - ok.length} run(s) failed and are left out of the averages.`)
}

if (import.meta.main) await main()
