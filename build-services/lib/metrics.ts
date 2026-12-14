import { AsyncLocalStorage } from "node:async_hooks"

/**
 * Per-generation counters: model calls, tokens, and the component tools'
 * use. One generation is everything createApp does before the build (plan,
 * pages, their file repairs and usability fixes), so a run with
 * ENABLE_COMPONENT_TOOLS on can be compared with one without.
 *
 * Carried in AsyncLocalStorage like the job log, so ai.ts records usage
 * without every caller threading a counter through. Outside a generation the
 * record functions do nothing.
 */

export interface GenerationMetrics {
	toolsEnabled: boolean
	/** Whose tools, when not shadcn's: "minimalist" (blocks) or "orza". */
	toolsLabel?: string
	modelCalls: number
	inputTokens: number
	outputTokens: number
	listComponentsCalls: number
	getComponentCalls: number
	/** Components get_component added or found, in call order, without repeats. */
	components: string[]
}

const storage = new AsyncLocalStorage<GenerationMetrics>()

export function newMetrics(toolsEnabled: boolean, toolsLabel?: string): GenerationMetrics {
	return { toolsEnabled, ...(toolsLabel ? { toolsLabel } : {}), modelCalls: 0, inputTokens: 0, outputTokens: 0, listComponentsCalls: 0, getComponentCalls: 0, components: [] }
}

export function withMetrics<T>(metrics: GenerationMetrics, fn: () => Promise<T>): Promise<T> {
	return storage.run(metrics, fn)
}

export function recordUsage(usage: { prompt_tokens?: number; completion_tokens?: number } | undefined | null): void {
	const metrics = storage.getStore()
	if (!metrics) return
	metrics.modelCalls++
	metrics.inputTokens += usage?.prompt_tokens ?? 0
	metrics.outputTokens += usage?.completion_tokens ?? 0
}

export function recordListComponents(): void {
	const metrics = storage.getStore()
	if (metrics) metrics.listComponentsCalls++
}

/** Every get_component call counts; only one that succeeded names a component. */
export function recordGetComponent(name: string | undefined): void {
	const metrics = storage.getStore()
	if (!metrics) return
	metrics.getComponentCalls++
	if (name && !metrics.components.includes(name)) metrics.components.push(name)
}

export function describeMetrics(metrics: GenerationMetrics): string {
	const tools = metrics.toolsEnabled
		? `${metrics.toolsLabel ? `${metrics.toolsLabel} ` : ""}component tools on · get_component ×${metrics.getComponentCalls}${metrics.components.length ? ` (${metrics.components.join(", ")})` : ""} · list_components ×${metrics.listComponentsCalls}`
		: "component tools off"
	return `[metrics] generation: ${metrics.modelCalls} model calls · ${metrics.inputTokens} in / ${metrics.outputTokens} out tokens · ${tools}`
}
