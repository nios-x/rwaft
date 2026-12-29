import fs from "node:fs/promises"
import { createWriteStream } from "node:fs"
import os from "node:os"
import path from "node:path"
import http from "node:http"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import {
	cloudinary,
	cloudinaryConfig,
	createRedisClient,
	getRawAssetUrl,
	DEPLOY_QUEUE,
	PROMPT_QUEUE,
	PR_QUEUE,
	DEPLOY_PROCESSING,
	PROMPT_PROCESSING,
	PR_PROCESSING,
	BUILD_WAITING,
	BUILD_ACTIVE,
	statusKey,
	prTokenKey,
	prResultKey,
	PR_TOKEN_DEADLINES
} from "./lib/config.ts"
import { getAllFileNames } from "./lib/helper.ts"
import { uploadFile } from "./lib/upload.ts"
import { generateToolCalls } from "./lib/ai.ts"
import { releaseJobState } from "./lib/tools.ts"
import { planApp, type AppPlan } from "./lib/plan.ts"
import { writeFoundation } from "./lib/foundation.ts"
import { generatePages, repairFromBuildFailure } from "./lib/pages.ts"
import { isComponentMode, releaseComponentState, resolveComponentMode, type ComponentMode } from "./lib/components.ts"
import { planMinimalApp, writeMinimalFoundation } from "./lib/minimal-site.ts"
import { describeMetrics, newMetrics, withMetrics } from "./lib/metrics.ts"
import {
	runWithJobContext,
	jobLog,
	jobStatus,
	flushLogs,
	closeLogPublisher,
	pruneLogHistory,
	type JobKind
} from "./lib/joblog.ts"
import { run, installDependencies, buildProject } from "./lib/run.ts"
import { JOB_CONCURRENCY, buildSlotStats, withJobSlot } from "./lib/jobslot.ts"
import { hideOwnEnvironment } from "./lib/childenv.ts"
import { RECHECK_MS, handBack, holdLease, recoverDroppedJobs } from "./lib/recovery.ts"
import { publishVersion } from "./lib/sites.ts"
import { restoreSourceSnapshot, saveSourceSnapshot } from "./lib/source.ts"
import { resolvePhotos } from "./lib/photos.ts"
import { startPolishClock } from "./lib/polish.ts"
import { editApp } from "./lib/edit.ts"
import { stripBannedFonts } from "./lib/fonts.ts"
import { isMinimalSite, writeMinimalTheme } from "./lib/minimal.ts"
import { openPullRequest, updatePullRequest, type PullRequestRef, type PullRequestResult } from "./lib/pr.ts"
import { nudgeWatcher, startWatching, watchChecksForever } from "./lib/ci.ts"
import { GitHubClient, canHandlePullRequests, openToken, revokeToken } from "./lib/github.ts"
import { assertNoUndefinedIdentifiers } from "./lib/validate.ts"
import { nextBackoff } from "./lib/pacing.ts"
import { T, closeDb, kv, q, tx } from "./lib/db.ts"
import {
	RUNTIME_DEPENDENCIES,
	BUILD_DEPENDENCIES,
	ensureProjectDependencies,
	ensureModulesResolvable,
	repairMissingDependencies,
	findUndeclaredImports
} from "./lib/deps.ts"

console.log("[build-services] Cloudinary config:", {
	cloud_name: cloudinaryConfig.cloud_name,
	api_key: cloudinaryConfig.api_key ? `...${cloudinaryConfig.api_key.slice(-4)}` : "MISSING",
	api_secret: cloudinaryConfig.api_secret ? "SET" : "MISSING",
	upload_preset: cloudinaryConfig.upload_preset || "NONE"
})

/**
 * Build scratch space. Defaults to the OS temp dir rather than a folder inside
 * the deployed source tree: on Render the application directory is small, and
 * writing multi-hundred-megabyte node_modules trees into it is what exhausts
 * the container disk mid-build.
 */
const root = process.env.BUILD_ROOT || path.join(os.tmpdir(), "rwaft-builds")

// Concurrency here is charged against the same memory limit as the bundler.
// Each in-flight transfer holds buffers, a TLS session and a Cloudinary SDK
// call, so these are deliberately modest and tunable rather than generous.
const UPLOAD_BATCH_SIZE = Number(process.env.UPLOAD_BATCH_SIZE || 4)
const DOWNLOAD_BATCH_SIZE = Number(process.env.DOWNLOAD_BATCH_SIZE || 4)
const JOB_TIMEOUT_MS = Number(process.env.JOB_TIMEOUT_MS || 15 * 60_000)
const FETCH_TIMEOUT_MS = Number(process.env.FETCH_TIMEOUT_MS || 30_000)
const CLOUDINARY_API_TIMEOUT_MS = Number(process.env.CLOUDINARY_API_TIMEOUT_MS || 60_000)
const STATUS_TTL_SECONDS = Number(process.env.STATUS_TTL_SECONDS || 24 * 60 * 60)
/**
 * How long BLMOVE parks before asking again. A job still starts the moment it
 * is pushed (BLMOVE wakes on it); this only sets what an idle worker costs:
 * each pump sends one command per wait, and managed Redis bills every command.
 * Shutdown does not wait for it: idle pumps are disconnected (see shutdown).
 */
const QUEUE_BLOCK_SECONDS = Math.max(1, Number(process.env.QUEUE_BLOCK_SECONDS || 60))
/** After a failed queue read: wait 2 s, then double up to a minute, so an outage isn't hammered. */
const QUEUE_RETRY_MIN_MS = 2_000
const QUEUE_RETRY_MAX_MS = 60_000
/** Abandon a build directory older than this during periodic sweeps. */
const STALE_BUILD_MS = Number(process.env.STALE_BUILD_MS || 60 * 60_000)

type FetchResponse = {
	ok: boolean
	status: number
	arrayBuffer: () => Promise<ArrayBuffer>
	body: ReadableStream<Uint8Array> | null
}

interface JobPayload {
	id: string
	userId: string
	url?: string
	prompt?: string
	/** A prompt job that changes this earlier build instead of starting a new app. */
	baseId?: string
	/** A change: the project it belongs to, whose permanent link moves to this version once it is live. */
	rootId?: string
	/** A change: when it was asked for (epoch ms), so an older request never replaces a newer one. */
	requestedAt?: number
	/** A new app's design system and components (lib/components.ts ComponentMode). Unset: COMPONENT_MODE decides, then Minimalist. */
	components?: ComponentMode
	/** The older boolean form, from jobs queued before `components`: true is shadcn, false is off. */
	componentTools?: boolean
	/** A pull request job's target repository. */
	repo?: { owner: string; name: string }
	/** Pull requests: whether access to private repositories was granted. */
	private?: boolean
	/** Pull requests: an issue to resolve. */
	issue?: number
	/** Pull requests: the branch to open against, instead of the default one. */
	base?: string
	draft?: boolean
	/** Pull requests: follow the checks afterwards and fix failing ones. */
	watchChecks?: boolean
	/** Pull requests: the earlier PR job whose pull request this adds a commit to. */
	from?: string
	deploymentUrl?: string
	/**
	 * Path the built site's assets will be served from ("/" for wildcard
	 * subdomain hosting, "/<id>/" for path-based hosting). Bundlers bake
	 * absolute asset URLs into index.html at build time, so this has to be
	 * applied during the build, not at serve time.
	 */
	assetBase?: string
	/** Tokens the API took for this job; returned if the build fails. */
	charge?: { userId: string; tokens: number }
}

let shuttingDown = false

/** Promise-based timeout race helper. */
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout>
	return Promise.race([
		promise,
		new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
		})
	]).finally(() => clearTimeout(timer!))
}

// Disable jest-worker parallelism in CRA's Terser plugin.
// react-scripts' bundled TerserPlugin uses jest-worker's NodeThreadsWorker,
// which crashes ("Unexpected response from worker: undefined") on Node
// versions newer than react-scripts was built against. No CRA env var
// exists for this, so patch the generated webpack config directly.
const disableCraParallelMinification = async (projectDir: string) => {
	const webpackConfigPath = path.join(projectDir, "node_modules/react-scripts/config/webpack.config.js")
	try {
		const config = await fs.readFile(webpackConfigPath, "utf-8")
		const patched = config.replace(/parallel:\s*true/g, "parallel: false")
		if (patched !== config) {
			await fs.writeFile(webpackConfigPath, patched, "utf-8")
			jobLog("Disabled parallel Terser minification (jest-worker workaround)")
		}
	} catch (error) {
		jobLog(`Could not patch react-scripts webpack config: ${(error as Error).message}`, "warn")
	}
}


// ── Cloudinary helpers ──────────────────────────────────────────────────────

const downloadFile = async (file: { public_id: string, secure_url: string }, project: string, id: string) => {
	const relative = file.public_id.slice(`rwaft/${id}/`.length)
	const destination = path.join(project, relative)
	await fs.mkdir(path.dirname(destination), { recursive: true })
	const controller = new AbortController()
	const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
	try {
		const response = await fetch(getRawAssetUrl(file.public_id), { signal: controller.signal }) as unknown as FetchResponse
		if (!response.ok) throw new Error(`Cloudinary returned ${response.status} for ${file.public_id}`)
		// Stream to disk rather than buffering. arrayBuffer() held an entire file
		// in memory, and with several downloads in flight that spike is charged
		// against the very limit the bundler is about to need.
		if (!response.body) {
			await fs.writeFile(destination, "")
			return
		}
		await pipeline(
			Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]),
			createWriteStream(destination)
		)
	} finally {
		clearTimeout(timer)
	}
}

const fetchCloudinaryFiles = async (prefix: string) => {
	const page = await withTimeout(
		cloudinary.api.resources({
			type: "upload",
			resource_type: "raw",
			prefix,
			max_results: 500
		}),
		CLOUDINARY_API_TIMEOUT_MS,
		`cloudinary.api.resources(${prefix})`
	)
	return page.resources as { public_id: string; secure_url: string }[]
}

const removeCloudinaryFiles = async (prefix: string) => {
	const files = await fetchCloudinaryFiles(prefix)
	const publicIds = files.map((file) => file.public_id)

	for (let i = 0; i < publicIds.length; i += 100) {
		await withTimeout(
			cloudinary.api.delete_resources(publicIds.slice(i, i + 100), {
				type: "upload",
				resource_type: "raw"
			}),
			CLOUDINARY_API_TIMEOUT_MS,
			`cloudinary.api.delete_resources`
		)
	}
}

// ── Upload build output ─────────────────────────────────────────────────────

const findBuildOutput = async (projectDir: string): Promise<string> => {
	for (const candidate of ["dist", "build"]) {
		const dir = path.join(projectDir, candidate)
		try {
			if ((await fs.stat(dir)).isDirectory()) return dir
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
		}
	}
	throw new Error(`No build output found in ${projectDir}`)
}

const uploadBuildOutput = async (id: string, projectDir: string) => {
	const outputPath = await findBuildOutput(projectDir)
	const fileNames = await getAllFileNames(outputPath)
	jobLog(`Uploading ${fileNames.length} build artifacts...`)

	for (let i = 0; i < fileNames.length; i += UPLOAD_BATCH_SIZE) {
		const batch = fileNames.slice(i, i + UPLOAD_BATCH_SIZE)
		await Promise.all(batch.map((file) =>
			withTimeout(
				uploadFile(file, outputPath, `rwaft-dist/${id}`),
				CLOUDINARY_API_TIMEOUT_MS,
				`upload ${path.basename(file)}`
			)
		))
	}
	jobLog(`Uploaded ${fileNames.length} artifacts`, "success")
}

const cleanup = async (id: string, projectDir: string) => {
	await removeCloudinaryFiles(`rwaft/${id}`)
	await fs.rm(projectDir, { recursive: true, force: true })
}

// ── Deploy flow: Cloudinary source -> build -> upload ───────────────────────

const buildFromCloudinary = async (id: string, assetBase: string) => {
	const projectDir = path.join(root, id)
	await fs.rm(projectDir, { recursive: true, force: true })
	await fs.mkdir(projectDir, { recursive: true })

	jobLog("Fetching repository files...")
	const files = await fetchCloudinaryFiles(`rwaft/${id}`)
	if (files.length === 0) {
		throw new Error("No source files were staged for this deployment")
	}
	for (let i = 0; i < files.length; i += DOWNLOAD_BATCH_SIZE) {
		const batch = files.slice(i, i + DOWNLOAD_BATCH_SIZE)
		await Promise.all(batch.map((file) => downloadFile(file, projectDir, id)))
	}
	jobLog(`Fetched ${files.length} source files`, "success")

	await installDependencies(projectDir, "--legacy-peer-deps")

	let pkg: any = {}
	try {
		pkg = JSON.parse(await fs.readFile(path.join(projectDir, "package.json"), "utf-8"))
	} catch {
		throw new Error("Repository has no readable package.json at its root")
	}
	if (!pkg.scripts?.build) {
		throw new Error('Repository package.json has no "build" script')
	}

	const allDeps = { ...pkg.dependencies, ...pkg.devDependencies }
	const isCRA = !!allDeps["react-scripts"]
	const isVite = !!allDeps["vite"]
	if (isCRA) await disableCraParallelMinification(projectDir)

	// Apply the deployment's asset base. Without this, a site hosted under
	// /<id>/ requests its bundles from /assets/... and renders a blank page.
	let buildEnv: Record<string, string> | undefined
	let buildArgs = ""
	if (isCRA) {
		// CRA: disable the ESLint plugin (known jest/globals bug), skip sourcemaps
		// (jest-worker crashes on modern Node), and stop warnings failing the build.
		buildEnv = {
			DISABLE_ESLINT_PLUGIN: "true",
			CI: "false",
			GENERATE_SOURCEMAP: "false",
			// CRA expects no trailing slash.
			PUBLIC_URL: assetBase.replace(/\/+$/, "") || "/"
		}
	} else if (isVite) {
		buildArgs = `--base=${assetBase}`
	} else if (assetBase !== "/") {
		jobLog(
			"This project uses a bundler other than Vite or CRA, so the asset base path could not be set automatically. " +
			"If the deployed page loads blank, configure the bundler to emit relative asset URLs.",
			"warn"
		)
	}

	await buildProject(projectDir, buildEnv, buildArgs)
	return projectDir
}

// ── Prompt flow: scaffold -> AI -> build -> upload ──────────────────────────

const TEMPLATE_REPO = process.env.TEMPLATE_REPO || "https://github.com/nios-x/vite-template"

/**
 * `install: false` leaves `npm install` to the caller, so the prompt flow can
 * run it alongside planning, which needs no files at all.
 */
const scaffoldViteProject = async (projectDir: string, { install = true } = {}) => {
	await fs.rm(projectDir, { recursive: true, force: true })
	await fs.mkdir(root, { recursive: true })
	jobLog("Scaffolding a fresh Vite + React + TypeScript project...")
	await run(`git clone --depth 1 ${TEMPLATE_REPO} ${JSON.stringify(projectDir)}`, {
		cwd: root,
		timeoutMs: 120_000
	})
	await fs.rm(path.join(projectDir, ".git"), { recursive: true, force: true })

	// ── Convert vanilla TS template -> React + TS ───────────────────────
	for (const file of ["src/main.ts", "src/counter.ts", "src/style.css"]) {
		await fs.rm(path.join(projectDir, file), { force: true })
	}

	const pkgPath = path.join(projectDir, "package.json")
	const pkg = JSON.parse(await fs.readFile(pkgPath, "utf-8"))
	// Versions come from lib/deps.ts so the scaffold and the pre-install
	// reconciliation can never disagree about what the toolchain is — but they
	// only ADD. The template is a known-good, installable set that the author
	// maintains; spreading our defaults over it silently re-pinned versions it
	// had already chosen (its typescript ~6.0.2 became ^5.8.0 on every build).
	// Whatever the template declares, the template keeps.
	pkg.dependencies = { ...pkg.dependencies }
	pkg.devDependencies = { ...pkg.devDependencies }
	const addMissing = (target: Record<string, string>, additions: Record<string, string>) => {
		for (const [name, version] of Object.entries(additions)) {
			if (pkg.dependencies[name] || pkg.devDependencies[name]) continue
			target[name] = version
		}
	}
	addMissing(pkg.dependencies, RUNTIME_DEPENDENCIES)
	addMissing(pkg.devDependencies, BUILD_DEPENDENCIES)
	// The template's build script is "tsc && vite build", but tsc as a
	// standalone type-check gate makes AI-generated code fail on harmless
	// type warnings that Vite (via esbuild) would happily bundle through.
	pkg.scripts = {
		...pkg.scripts,
		"build": "vite build"
	}
	await fs.writeFile(pkgPath, JSON.stringify(pkg, null, 2), "utf-8")

	await fs.writeFile(path.join(projectDir, "src/main.tsx"), [
		'import { StrictMode } from "react"',
		'import { createRoot } from "react-dom/client"',
		'import App from "./App"',
		'import "./index.css"',
		'',
		'createRoot(document.getElementById("root")!).render(',
		'\t<StrictMode>',
		'\t\t<App />',
		'\t</StrictMode>',
		')',
		''
	].join("\n"), "utf-8")

	await fs.writeFile(path.join(projectDir, "src/App.tsx"), [
		'export default function App() {',
		'\treturn <div id="app-root">Hello</div>',
		'}',
		''
	].join("\n"), "utf-8")

	// The template's Tailwind entry lives in src/style.css, which the React
	// conversion above deletes. main.tsx imports ./index.css, so the v4 import
	// has to be re-established here — without it the plugin runs, emits nothing,
	// and every utility class in the generated app is inert.
	//
	// No font-family here on purpose: Tailwind preflight already sets one from
	// --default-font-family, and a hard-coded body rule would quietly outrank
	// whatever the generated app declares in @theme.
	await fs.writeFile(path.join(projectDir, "src/index.css"), [
		'@import "tailwindcss";',
		'',
		'*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }',
		'body { -webkit-font-smoothing: antialiased; }',
		''
	].join("\n"), "utf-8")

	await fs.writeFile(path.join(projectDir, "index.html"), [
		'<!doctype html>',
		'<html lang="en">',
		'  <head>',
		'    <meta charset="UTF-8" />',
		'    <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
		'    <title>App</title>',
		'  </head>',
		'  <body>',
		'    <div id="root"></div>',
		'    <script type="module" src="./src/main.tsx"></script>',
		'  </body>',
		'</html>',
		''
	].join("\n"), "utf-8")

	// Overwriting the template's config is what adds plugin-react — but the
	// template also registered @tailwindcss/vite there, so it has to be carried
	// over rather than dropped. Tailwind fails silently when it is missing: the
	// build stays green and the page ships unstyled.
	await fs.writeFile(path.join(projectDir, "vite.config.ts"), [
		'import { defineConfig } from "vite"',
		'import react from "@vitejs/plugin-react"',
		'import tailwindcss from "@tailwindcss/vite"',
		'',
		'export default defineConfig({',
		'\tplugins: [react(), tailwindcss()]',
		'})',
		''
	].join("\n"), "utf-8")

	await fs.rm(path.join(projectDir, "vite.config.js"), { force: true })

	if (install) await installDependencies(projectDir, "--legacy-peer-deps")
}

const MAX_BUILD_REPAIRS = Number(process.env.MAX_BUILD_REPAIRS || 6)
/** Ceiling on npm-only repair rounds, so a resolver loop cannot spin forever. */
const MAX_DEPENDENCY_REPAIRS = Number(process.env.MAX_DEPENDENCY_REPAIRS || 3)

/**
 * Collapses the volatile parts of a build failure (temp paths, Vite's
 * per-build config timestamp, line/column drift) so two runs of the same
 * unchanged error compare equal.
 */
const failureSignature = (failure: string) =>
	failure
		.replace(/timestamp-[\w-]+\.mjs/g, "timestamp.mjs")
		.replace(/\/tmp\/[\w./-]+/g, "<path>")
		.replace(/\d+/g, "#")
		.replace(/\s+/g, " ")
		.trim()

const describeBuildFailure = (failure: string) => {
	const guidance: string[] = []
	if (/TS\d{4}:|TypeScript|implicitly has an 'any' type/.test(failure)) {
		guidance.push(`TypeScript diagnostics: treat all TS errors as one related contract problem. Inspect every named file plus the shared types they import. Reconcile interfaces, object literals, props, state setters, callback parameters, unions, indexed records, and function argument types. Fix missing exports and incorrect relative imports at their source. Do not use any, @ts-ignore, or broad casts to hide errors.`)
	}
	if (/Cannot find module|Module .* has no exported member|does not provide an export|Could not resolve/.test(failure)) {
		guidance.push(`Module diagnostics: verify each import path against the actual file location and extension, then inspect the target file's named/default exports. Choose the import style that matches the real export; do not duplicate modules or create placeholder exports.`)
	}
	if (/npm ERR|ERESOLVE|not found|package\.json|dependency/i.test(failure)) {
		guidance.push(`Dependency diagnostics: inspect package.json and the lockfile if present. Add a missing runtime package to dependencies, a build-only package to devDependencies, or remove an unused import. Keep versions compatible with the existing Vite/React setup.`)
	}
	if (/vite|asset|CSS|css|JSX|JSX element|Unexpected token|failed to load/i.test(failure)) {
		guidance.push(`Vite/asset diagnostics: inspect vite.config, index.html, the entry file, and every referenced asset. Keep JSX in .tsx/.jsx files, use valid Vite asset imports or public paths, and remove stale starter references only when they are not needed.`)
	}
	if (guidance.length === 0) {
		guidance.push(`General build diagnostics: inspect every named file and the nearest shared dependency/configuration. Fix the root cause for syntax, runtime, routing, asset, dependency, or build-tool errors rather than suppressing the message.`)
	}

	return `${guidance.join("\n\n")}\n\nAlways preserve the requested behavior and make the smallest coherent multi-file repair. Do not replace the application with a placeholder.`
}

const normalizeGeneratedProject = async (projectDir: string) => {
	// ── Sanitize package.json build script & deps ──────────────────────
	// The AI is free to rewrite package.json, and when it does it routinely
	// drops the toolchain it was told is "already installed". Every subsequent
	// build then fails to resolve it — a state no amount of AI repair recovers
	// from, because each repair round reinstalls from the same truncated
	// manifest. Re-assert the contract here, before every install.
	await ensureProjectDependencies(projectDir)

	// Fonts no build may use (lib/fonts.ts), whether a page, a change or an
	// older kept site brought them in.
	await stripBannedFonts(projectDir)

	// A Minimalist site's theme is locked: written again from design.json, so
	// no page, change or repair can have changed it (lib/minimal.ts).
	if (await isMinimalSite(projectDir)) await writeMinimalTheme(projectDir)

	// Surfaced early because the build only reports the first unresolved import,
	// so without this the log makes a five-package omission look like one.
	const undeclared = await findUndeclaredImports(projectDir)
	if (undeclared.length > 0) {
		jobLog(`Imported but not declared in package.json: ${undeclared.join(", ")}`, "warn")
	}

	// ── Normalize tsconfig.json ─────────────────────────────────────────
	const tsconfigPath = path.join(projectDir, "tsconfig.json")
	let tsconfig = await fs.readFile(tsconfigPath, "utf-8")
	tsconfig = tsconfig.replace(/^\s*"erasableSyntaxOnly"\s*:\s*[^,\r\n]+,?\s*\r?\n?/m, "")
	const setCompilerOption = (name: string, value: string) => {
		const optionPattern = new RegExp(`("${name}"\\s*:\\s*)("[^"]*"|true|false|\\[[^\\]]*\\])`)
		if (optionPattern.test(tsconfig)) {
			tsconfig = tsconfig.replace(optionPattern, `$1${value}`)
			return
		}

		const compilerOptionsStart = tsconfig.search(/"compilerOptions"\s*:\s*\{/)
		if (compilerOptionsStart === -1) {
			throw new Error("Generated tsconfig.json has no compilerOptions object")
		}
		const openingBrace = tsconfig.indexOf("{", compilerOptionsStart)
		tsconfig = `${tsconfig.slice(0, openingBrace + 1)}\n    "${name}": ${value},${tsconfig.slice(openingBrace + 1)}`
	}
	setCompilerOption("jsx", '"react-jsx"')
	// DOM.Iterable is what React code actually needs on top of the template's
	// own lib list. The ES level stays where the template put it — dropping it
	// to ES2020 took away .at(), Object.hasOwn and structuredClone for no reason.
	setCompilerOption("lib", '["ES2023", "DOM", "DOM.Iterable"]')
	setCompilerOption("allowImportingTsExtensions", "true")
	setCompilerOption("noEmit", "true")
	await fs.writeFile(tsconfigPath, tsconfig, "utf-8")

	const viteConfigTs = path.join(projectDir, "vite.config.ts")
	const viteConfigJs = path.join(projectDir, "vite.config.js")

	let hasViteConfig = false
	try {
		await fs.access(viteConfigTs)
		hasViteConfig = true
		await fs.rm(viteConfigJs, { force: true })
	} catch { /* no TS config; a JS one may still exist */ }

	if (!hasViteConfig) {
		try {
			await fs.access(viteConfigJs)
			hasViteConfig = true
		} catch { /* neither exists */ }
	}

	// Vite defaults to no React plugin, so a project that lost its config
	// builds JSX-free output or fails outright. Restore the scaffold's config.
	if (!hasViteConfig) {
		jobLog("Vite config is missing - restoring the scaffold configuration", "warn")
		await fs.writeFile(viteConfigTs, [
			'import { defineConfig } from "vite"',
			'import react from "@vitejs/plugin-react"',
			'',
			'export default defineConfig({',
			'\tplugins: [react()]',
			'})',
			''
		].join("\n"), "utf-8")
	}

	const indexPath = path.join(projectDir, "index.html")
	let indexHtml = await fs.readFile(indexPath, "utf-8")
	const appPath = path.join(projectDir, "src/App.tsx")
	const reactEntryPath = path.join(projectDir, "src/main.tsx")
	let hasAppComponent = false
	try {
		await fs.access(appPath)
		hasAppComponent = true
	} catch { /* no App.tsx yet */ }

	// ── Auto-generate App.tsx from orphan components ────────────────────
	let appIsStub = false
	if (hasAppComponent) {
		const stubCheck = await fs.readFile(appPath, "utf-8")
		appIsStub = /^\s*export\s+default\s+function\s+App\s*\(\s*\)\s*\{[\s\S]*?app-root[\s\S]*?Hello[\s\S]*?\}\s*$/m.test(stubCheck)
			|| (stubCheck.trim().length < 150 && /app-root|>\s*Hello\s*</.test(stubCheck))
		if (appIsStub) {
			jobLog("App.tsx still contains stub content - auto-generating from components")
		}
	}
	if (!hasAppComponent || appIsStub) {
		const componentsDir = path.join(projectDir, "src/components")
		let componentFiles: string[] = []
		try {
			const entries = await fs.readdir(componentsDir, { withFileTypes: true })
			componentFiles = entries
				.filter(e => !e.isDirectory() && /\.(tsx|jsx)$/.test(e.name))
				.map(e => e.name)
		} catch { /* no components directory */ }

		if (componentFiles.length > 0) {
			jobLog(`Auto-generating App.tsx from ${componentFiles.length} component(s)`)
			const imports: string[] = []
			const renders: string[] = []
			for (const file of componentFiles) {
				const componentName = file.replace(/\.(tsx|jsx)$/, "")
				const source = await fs.readFile(path.join(componentsDir, file), "utf-8")
				const defaultExportMatch = source.match(/export\s+default\s+(?:function|class)\s+(\w+)/)
				const namedExportMatch = source.match(/export\s+(?:function|class)\s+(\w+)/)
				const exportName = defaultExportMatch?.[1] || namedExportMatch?.[1] || componentName
				const isDefault = Boolean(defaultExportMatch) || /export\s+default\s/.test(source)

				if (isDefault) {
					imports.push(`import ${exportName} from "./components/${componentName}"`)
				} else {
					imports.push(`import { ${exportName} } from "./components/${componentName}"`)
				}
				renders.push(`\t\t\t<${exportName} />`)
			}

			await fs.writeFile(appPath, [
				...imports,
				'',
				'export default function App() {',
				'\treturn (',
				'\t\t<div>',
				...renders,
				'\t\t</div>',
				'\t)',
				'}',
				''
			].join("\n"), "utf-8")
			hasAppComponent = true
		}
	}

	if (hasAppComponent) {
		const appSource = await fs.readFile(appPath, "utf-8")
		if (/\b(?:createRoot|hydrateRoot)\s*\(|\bReactDOM\.render\s*\(/.test(appSource)) {
			throw new Error("src/App.tsx must export a component and must not mount React")
		}

		await fs.writeFile(reactEntryPath, `import { StrictMode } from "react"\nimport { createRoot } from "react-dom/client"\nimport App from "./App"\nimport "./index.css"\n\ncreateRoot(document.getElementById("root")!).render(\n\t<StrictMode>\n\t\t<App />\n\t</StrictMode>\n)\n`, "utf-8")
		for (const alternateEntry of ["src/main.ts", "src/index.tsx", "src/index.ts", "src/main.jsx", "src/main.js", "src/index.jsx", "src/index.js"]) {
			await fs.rm(path.join(projectDir, alternateEntry), { force: true })
		}
	}

	const entryCandidates = [
		"src/main.tsx", "src/main.ts", "src/index.tsx", "src/index.ts",
		"src/main.jsx", "src/main.js", "src/index.jsx", "src/index.js"
	]

	let entryPath: string | undefined
	for (const candidate of entryCandidates) {
		try {
			await fs.access(path.join(projectDir, candidate))
			entryPath = candidate
			break
		} catch { /* try next */ }
	}

	if (!entryPath) {
		throw new Error("Generated project has no supported entry file in src/")
	}

	const entrySource = await fs.readFile(path.join(projectDir, entryPath), "utf-8")
	if (/setupCounter|Get started|counter\.ts/.test(entrySource)) {
		throw new Error("Entry file still contains vanilla Vite template content - AI failed to replace it")
	}

	const mountMatch = entrySource.match(/querySelector(?:<[^>]*>)?\s*\(\s*["']#([^"']+)["']\s*\)|getElementById(?:<[^>]*>)?\s*\(\s*["']([^"']+)["']\s*\)/)
	const mountId = mountMatch?.[1] || mountMatch?.[2] || "root"
	const headMatch = indexHtml.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)
	const headContent = headMatch?.[1]?.trim() || '<meta charset="UTF-8">\n    <meta name="viewport" content="width=device-width, initial-scale=1.0">'
	indexHtml = `<!doctype html>
<html lang="en">
  <head>
    ${headContent}
  </head>
  <body>
    <div id="${mountId}"></div>
    <script type="module" src="./${entryPath}"></script>
  </body>
</html>
`
	await fs.writeFile(indexPath, indexHtml, "utf-8")
}

const installAndBuildPromptProject = async (
	projectDir: string,
	prompt: string,
	plan: AppPlan | undefined,
	assetBase: string
) => {
	// Deterministic dependency repairs don't consume an AI attempt: they cost a
	// single npm call, and burning a model round-trip (plus free-tier quota) on
	// "install the package the error just named" is pure waste.
	let deterministicRepairs = 0
	let unrepairedFailure: string | undefined

	for (let attempt = 0; attempt <= MAX_BUILD_REPAIRS; attempt++) {
		try {
			await normalizeGeneratedProject(projectDir)
			await installDependencies(projectDir, "--legacy-peer-deps")
			// npm reporting "up to date" only means node_modules matches
			// package.json — it is not proof the toolchain is actually there.
			await ensureModulesResolvable(projectDir)
			// The scaffold is always Vite, so --base is always the right lever.
			await buildProject(projectDir, undefined, `--base=${assetBase}`)
			// A bundle that builds is not the same as a page that runs. Catch
			// undefined identifiers here, inside the repair loop, rather than
			// uploading them and reporting the deployment live.
			await assertNoUndefinedIdentifiers(projectDir)

			// ── Post-build validation: reject boilerplate output ─────────
			const distIndex = path.join(projectDir, "dist", "index.html")
			try {
				const distHtml = await fs.readFile(distIndex, "utf-8")
				if (/Get started|setupCounter|counter\.ts|Edit <code>src\/main/.test(distHtml)) {
					throw new Error("Build output contains default Vite template content - AI failed to generate the requested application")
				}
			} catch (e) {
				if ((e as Error).message.includes("Vite template")) throw e
				// A missing dist/index.html already surfaced as a build failure.
			}

			return
		} catch (error) {
			const failure = error instanceof Error ? error.message : String(error)

			// Fix what the error itself names before spending a model call on it.
			if (deterministicRepairs < MAX_DEPENDENCY_REPAIRS) {
				const installed = await repairMissingDependencies(projectDir, failure)
				if (installed.length > 0) {
					deterministicRepairs++
					jobLog(`Installed ${installed.join(", ")} - rebuilding without an AI repair pass`, "success")
					// This round fixed something without the model, so it must not
					// count against the AI repair budget.
					attempt--
					continue
				}
			}

			if (attempt === MAX_BUILD_REPAIRS) throw error

			// Two identical failures with no AI edits in between means the model
			// is only reading files. Further rounds cannot change the outcome and
			// just burn the provider's daily quota.
			if (unrepairedFailure && failureSignature(unrepairedFailure) === failureSignature(failure)) {
				throw new Error(
					`${failure}\n\nThe AI made no changes across two repair attempts, so this failure cannot be resolved automatically.`
				)
			}

			jobLog(`Build step failed - asking the AI to repair (${attempt + 1}/${MAX_BUILD_REPAIRS})`, "warn")

			// Most failures name the file at fault. Send just that file and the
			// error: one request, instead of an agent rediscovering the project.
			if (await repairFromBuildFailure(projectDir, plan, prompt, failure)) {
				unrepairedFailure = undefined
				continue
			}

			const failureGuidance = describeBuildFailure(failure)
			const repairPrompt = `A project step failed. Fix the project using the file tools.

Original user request:
${prompt}

Failure output:
${failure}

${failureGuidance}

Inspect the relevant files first and make all required changes in one repair pass. Fix every error shown above so both npm install and npm run build succeed. For React JSX files, tsconfig.json must set compilerOptions.jsx to react-jsx and allowImportingTsExtensions to true. Do not leave starter imports to missing assets; replace starter entry code or use only files that exist. Before finishing, use find_file on each changed shared type and entry file to verify imports and exports agree.`
			const repairOperations = await generateToolCalls(repairPrompt, projectDir)
			if (repairOperations.length === 0) {
				// The model may still have changed the workspace through
				// run_command/install_package, so retry once and let the next
				// failure signature decide whether this is a genuine standstill.
				unrepairedFailure = failure
				jobLog(`AI returned no repair operations (attempt ${attempt + 1}/${MAX_BUILD_REPAIRS}), retrying...`, "warn")
				continue
			}
			// Already on disk: the agent applies each edit as it makes it.
			unrepairedFailure = undefined
			jobLog(`Applied ${repairOperations.length} repair operations`)
		}
	}
}

// ── Reliable queue plumbing ─────────────────────────────────────────────────

type RedisLike = ReturnType<typeof createRedisClient>

/**
 * BLMOVE via sendCommand: atomically pops from the pending queue and records the
 * job on a processing list. If the worker dies mid-build the entry survives
 * there and is recovered at next boot, instead of vanishing with the process.
 *
 * sendCommand is used rather than the typed helper because its argument shape
 * has drifted across node-redis majors; the raw command has not.
 */
async function claimJob(redis: RedisLike, queue: string, processing: string): Promise<string | null> {
	const reply = await redis.sendCommand([
		"BLMOVE", queue, processing, "LEFT", "RIGHT", String(QUEUE_BLOCK_SECONDS)
	])
	if (reply === null || reply === undefined) return null
	return typeof reply === "string" ? reply : String(reply)
}

/** The jobs this worker is on, as they are in the processing lists. */
const inHand = new Map<string, { queue: string; processing: string }>()

/** Gives unfinished jobs back to their queues when this worker has to go (lib/recovery.ts). */
async function handBackJobs(): Promise<number> {
	if (inHand.size === 0) return 0
	const redis = createRedisClient({ ping: false })
	await redis.connect()
	let count = 0
	for (const [raw, place] of [...inHand]) if (await handBack(redis, { raw, ...place })) count++
	redis.destroy()
	return count
}

/**
 * Requeues jobs a crashed worker dropped: when this one starts, and again
 * while another worker still holds some, in case it dies on them.
 */
async function recoverJobs(): Promise<void> {
	const redis = createRedisClient({ ping: false })
	redis.on("error", () => { /* retried on the next pass */ })
	try {
		await redis.connect()
		for (let held = 1; held > 0 && !shuttingDown;) {
			held = 0
			for (const [label, queue, processing] of [["deploy", DEPLOY_QUEUE, DEPLOY_PROCESSING], ["prompt", PROMPT_QUEUE, PROMPT_PROCESSING], ["pr", PR_QUEUE, PR_PROCESSING]] as const) {
				const result = await recoverDroppedJobs(redis, queue, processing)
				if (result.recovered > 0) console.log(`[${label}] Recovering ${result.recovered} interrupted job(s) from a previous run`)
				held += result.held
			}
			// Its own jobs are held too, and leave the count when they end.
			held = Math.max(0, held - inHand.size)
			if (held > 0) await new Promise((resolve) => setTimeout(resolve, RECHECK_MS).unref())
		}
	} finally {
		redis.destroy()
	}
}

/** Deletes build directories left behind by crashes. */
async function sweepStaleBuilds() {
	let entries
	try {
		entries = await fs.readdir(root, { withFileTypes: true })
	} catch { return }
	const now = Date.now()
	for (const entry of entries) {
		if (!entry.isDirectory()) continue
		const target = path.join(root, entry.name)
		try {
			const stat = await fs.stat(target)
			if (now - stat.mtimeMs > STALE_BUILD_MS) {
				await fs.rm(target, { recursive: true, force: true })
				console.log(`[sweep] Removed stale build directory ${entry.name}`)
			}
		} catch { /* raced with a running job; ignore */ }
	}
}

function parsePayload(raw: string, label: string): JobPayload | null {
	try {
		const parsed = JSON.parse(raw)
		if (!parsed?.id || typeof parsed.id !== "string") throw new Error("missing id")
		return {
			id: parsed.id,
			// Anonymous submissions still get a channel, keyed by the job itself.
			userId: typeof parsed.userId === "string" && parsed.userId ? parsed.userId : `anon-${parsed.id}`,
			url: parsed.url,
			prompt: parsed.prompt,
			baseId: typeof parsed.baseId === "string" && /^[a-z0-9]{8}$/.test(parsed.baseId) ? parsed.baseId : undefined,
			rootId: typeof parsed.rootId === "string" && /^[a-z0-9]{8}$/.test(parsed.rootId) ? parsed.rootId : undefined,
			requestedAt: Number.isSafeInteger(parsed.requestedAt) && parsed.requestedAt > 0 ? parsed.requestedAt : undefined,
			components: isComponentMode(parsed.components) ? parsed.components : undefined,
			componentTools: typeof parsed.componentTools === "boolean" ? parsed.componentTools : undefined,
			repo: typeof parsed.repo?.owner === "string" && typeof parsed.repo?.name === "string"
				&& /^[A-Za-z0-9-]{1,39}$/.test(parsed.repo.owner) && /^[A-Za-z0-9._-]{1,100}$/.test(parsed.repo.name)
				? { owner: parsed.repo.owner, name: parsed.repo.name }
				: undefined,
			private: parsed.private === true,
			issue: Number.isInteger(parsed.issue) && parsed.issue > 0 ? parsed.issue : undefined,
			base: typeof parsed.base === "string" && /^[A-Za-z0-9._/-]{1,200}$/.test(parsed.base) && !parsed.base.includes("..") ? parsed.base : undefined,
			draft: parsed.draft === true,
			watchChecks: parsed.watchChecks === true,
			from: typeof parsed.from === "string" && /^[a-z0-9]{8}$/.test(parsed.from) ? parsed.from : undefined,
			deploymentUrl: parsed.deploymentUrl,
			assetBase: typeof parsed.assetBase === "string" ? parsed.assetBase : `/${parsed.id}/`,
			charge: typeof parsed.charge?.userId === "string" && Number.isInteger(parsed.charge?.tokens) && parsed.charge.tokens > 0
				? { userId: parsed.charge.userId, tokens: parsed.charge.tokens }
				: undefined
		}
	} catch (error) {
		console.error(`[${label}] Discarding malformed payload: ${(error as Error).message}`)
		return null
	}
}

/**
 * Writes onto the job's dashboard record (Postgres deployments, written by the
 * API for signed-in accounts). An UPDATE only touches a row that exists:
 * anonymous jobs have none, and one the user removed stays removed.
 */
async function updateDeployment(_redis: RedisLike, id: string, fields: Record<string, string>) {
	try {
		await q(`update ${T.deployments} set data = data || $2::jsonb where id = $1`, [id, fields])
	} catch (error) {
		console.warn(`[dashboard] Could not update ${id}:`, (error as Error).message)
	}
}

/** A job's day-long status, which the API's waiting page and console read. */
const setStatus = (id: string, status: string) => kv.set(statusKey(id), status, STATUS_TTL_SECONDS)

/** The user got nothing from a failed build, so the tokens it cost go back, once per job even if a crash runs it twice. */
async function refundFailedJob(_redis: RedisLike, payload: JobPayload) {
	const { charge } = payload
	if (!charge) return
	try {
		const credited = await tx(async (run) => {
			const inserted = await run(`insert into ${T.billingEvents} (key, account_id, tokens) values ($1, $2, $3::int)
				on conflict (key) do nothing returning key`, [`refund:${payload.id}`, charge.userId, charge.tokens])
			if (inserted.length === 0) return false
			await run(`update ${T.accounts} set tokens = tokens + $2::int where id = $1`, [charge.userId, charge.tokens])
			return true
		})
		if (credited) jobLog(`Refunded ${charge.tokens} credit${charge.tokens === 1 ? "" : "s"} for the failed build`, "warn")
	} catch (error) {
		console.error(`[billing] Refund for ${payload.id} failed:`, (error as Error).message)
	}
}

/**
 * Pump connections currently parked in BLMOVE with no job in hand. Shutdown
 * closes them so it never waits out a long block; a job BLMOVE handed over in
 * that instant stays in the processing list and is recovered on the next start.
 */
const parkedClients = new Set<RedisLike>()

/**
 * Shared job pump: claim -> run inside a per-user log context -> ack.
 * `handler` throws to mark the job failed, and may return the URL the job
 * produced when that isn't the deployment URL (a pull request's).
 */
async function pump(
	label: string,
	kind: JobKind,
	queue: string,
	processing: string,
	handler: (payload: JobPayload, redis: RedisLike) => Promise<void | { url: string; done?: string }>
) {
	// Lives inside BLMOVE, so it is never idle and never needs a PING.
	const redis = createRedisClient({ ping: false })
	await redis.connect()
	console.log(`[${label}] Listening on ${queue}`)

	let backoff = 0
	while (!shuttingDown) {
		let raw: string | null = null
		parkedClients.add(redis)
		try {
			raw = await claimJob(redis, queue, processing)
			backoff = 0
		} catch (error) {
			if (shuttingDown) break
			backoff = nextBackoff(backoff, QUEUE_RETRY_MIN_MS, QUEUE_RETRY_MAX_MS)
			console.error(`[${label}] Queue read failed, retrying in ${Math.round(backoff / 1000)}s:`, (error as Error).message)
			await new Promise(r => setTimeout(r, backoff))
			continue
		} finally {
			parkedClients.delete(redis)
		}
		if (!raw) continue

		inHand.set(raw, { queue, processing })
		const lease = await holdLease(redis, raw)
		const payload = parsePayload(raw, label)
		if (!payload) {
			await redis.lRem(processing, 1, raw).catch(() => { })
			await lease.release()
			inHand.delete(raw)
			continue
		}

		const { id, userId } = payload
		const projectDir = path.join(root, id)

		await runWithJobContext({ jobId: id, userId, kind }, async () => {
			try {
				// Take a build slot BEFORE flipping the status and before the job
				// timeout starts. Time spent queued behind another build is not
				// this job's own runtime, so it must not count against its
				// deadline — and the status stays "queued", which is what the
				// proxy's waiting page already renders.
				const result = await withJobSlot(async () => {
					// Out of the waiting line, into the running set: this is what
					// moves everyone behind it up a place.
					await redis.zRem(BUILD_WAITING, id).catch(() => { })
					await redis.zAdd(BUILD_ACTIVE, { score: Date.now(), value: id }).catch(() => { })
					jobStatus("building")
					jobLog(`Starting ${kind} job ${id}`)
					await setStatus(id, "building")
					await updateDeployment(redis, id, { status: "building", startedAt: String(Date.now()) })

					return await withTimeout(handler(payload, redis), JOB_TIMEOUT_MS, `${kind} job ${id}`)
				}, { alone: kind === "deploy" })

				await setStatus(id, "ready")
				const url = result?.url ?? payload.deploymentUrl
				await updateDeployment(redis, id, { status: "ready", finishedAt: String(Date.now()), ...(result?.url ? { url: result.url } : {}) })
				// The console reads these two lines; keep them in sync with frontend/lib/stages.ts.
				jobLog(result?.done ?? (kind === "pr" ? `Opened pull request ${url}` : `Deployment ${id} is live`), "success")
				jobStatus("ready", { url })
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error)
				await setStatus(id, "failed").catch(() => { })
				await updateDeployment(redis, id, { status: "failed", finishedAt: String(Date.now()), error: message.slice(0, 300) })
				jobLog(`Deployment ${id} failed: ${message}`, "error")
				jobStatus("failed", { error: message })
				await refundFailedJob(redis, payload)
			} finally {
				await redis.zRem(BUILD_WAITING, id).catch(() => { })
				await redis.zRem(BUILD_ACTIVE, id).catch(() => { })
				releaseJobState(projectDir)
				releaseComponentState(projectDir)
				await fs.rm(projectDir, { recursive: true, force: true }).catch(() => { })
				// Ack last: until this runs, a crash leaves the job recoverable.
				await redis.lRem(processing, 1, raw!).catch(() => { })
				await lease.release()
				inHand.delete(raw!)
				await flushLogs()
				await pruneLogHistory(userId)
			}
		})
	}

	await redis.quit().catch(() => { })
}

const deployWorker = () => pump("deploy", "deploy", DEPLOY_QUEUE, DEPLOY_PROCESSING, async (payload) => {
	const projectDir = path.join(root, payload.id)
	await buildFromCloudinary(payload.id, payload.assetBase || `/${payload.id}/`)
	await uploadBuildOutput(payload.id, projectDir)
	await cleanup(payload.id, projectDir)
})

/**
 * A new app from a prompt: plan, foundation, then every page. `requested` is
 * the request's choice (the console's design choice); without one the worker's
 * COMPONENT_MODE decides, then Minimalist.
 */
const createApp = async (projectDir: string, prompt: string, requested?: ComponentMode | boolean) => {
	await scaffoldViteProject(projectDir, { install: false })

	// Tokens and component-tool use for everything up to the build, in one log
	// line, logged even when a step fails.
	const mode = resolveComponentMode(requested)
	const metrics = newMetrics(mode !== "off", mode === "shadcn" || mode === "off" ? undefined : mode)
	try {
		const plan = await withMetrics(metrics, () => planAndWrite(projectDir, prompt, mode))
		return { plan: plan as AppPlan | undefined, history: [prompt] }
	} finally {
		jobLog(describeMetrics(metrics))
	}
}

const planAndWrite = async (projectDir: string, prompt: string, mode: ComponentMode) => {
	if (mode === "minimalist") return planAndWriteMinimal(projectDir, prompt)
	// 1. Plan: pages and the design schema, in one call. It needs no files, so
	//    it runs while npm installs the scaffold instead of after it.
	jobLog("Planning your app: pages, colours and fonts…")
	const [plan] = await Promise.all([
		planApp(prompt),
		installDependencies(projectDir, "--legacy-peer-deps")
	])
	jobLog(`Planned ${plan.pages.length} page${plan.pages.length === 1 ? "" : "s"} (${plan.pages.map((page) => page.name).join(", ")}) · ${plan.design.mood} · ${plan.design.fonts.heading} + ${plan.design.fonts.body}`)

	// 2. Foundation: design tokens, component kit, layout and router, by code.
	await writeFoundation(projectDir, plan)

	// 3. Pages: one call per page, in parallel, against the same design schema.
	jobLog("Asking the AI to write your application...")
	// Off, shadcn (its components on the planner's design) or orza (orza's components only, on the same).
	const files = await generatePages(projectDir, plan, prompt, { components: mode })
	jobLog(`AI wrote ${files.length} files across ${plan.pages.length} page${plan.pages.length === 1 ? "" : "s"}`)
	return plan
}

/**
 * A Minimalist app (lib/minimal-site.ts): the plan chooses pages, blocks and
 * design.json, never fonts or colours; the foundation is the locked theme, a
 * layout built from blocks and the planned blocks copied in; then the pages.
 */
const planAndWriteMinimal = async (projectDir: string, prompt: string) => {
	jobLog("Planning your app: pages and the blocks each one is built from…")
	const [plan] = await Promise.all([
		planMinimalApp(prompt),
		installDependencies(projectDir, "--legacy-peer-deps")
	])
	const design = plan.minimal.design
	jobLog(`Planned ${plan.pages.length} page${plan.pages.length === 1 ? "" : "s"} (${plan.pages.map((page) => page.name).join(", ")}) · ${plan.layout} layout · ${design.mode} · brand ${design.brand.hue ?? "neutral"} · ${design.density}`)

	await writeMinimalFoundation(projectDir, plan)

	jobLog("Asking the AI to write your application...")
	const files = await generatePages(projectDir, plan, prompt, { components: "minimalist" })
	jobLog(`AI wrote ${files.length} files across ${plan.pages.length} page${plan.pages.length === 1 ? "" : "s"}`)
	return plan
}

/** A follow-up change: the earlier build's kept source, plus one edit. */
const changeApp = async (projectDir: string, request: string, baseId: string, redis: RedisLike) => {
	await fs.rm(projectDir, { recursive: true, force: true })
	await fs.mkdir(projectDir, { recursive: true })
	jobLog("Restoring your app's current code…")
	const base = await restoreSourceSnapshot(redis, baseId, projectDir)

	// The edit reads and writes only src/, so npm can install alongside it.
	jobLog("Asking the AI to make your change…")
	await Promise.all([
		editApp(projectDir, request, base.history),
		installDependencies(projectDir, "--legacy-peer-deps")
	])
	return { plan: base.plan, history: [...base.history, request] }
}

/** Every request behind this build, for the repair passes that need to know what the app is for. */
const describeRequests = (history: string[]) =>
	history.length <= 1
		? history[0] ?? ""
		: `${history[0]}\n\nChanges asked for since, oldest first:\n${history.slice(1).map((entry) => `- ${entry}`).join("\n")}`

const promptWorker = () => pump("prompt", "prompt", PROMPT_QUEUE, PROMPT_PROCESSING, async (payload, redis) => {
	if (!payload.prompt) throw new Error("Prompt job carried no prompt text")
	startPolishClock()
	const projectDir = path.join(root, payload.id)

	const { plan, history } = payload.baseId
		? await changeApp(projectDir, payload.prompt, payload.baseId, redis)
		: await createApp(projectDir, payload.prompt, payload.components ?? payload.componentTools)

	// Real photographs for the placeholder images, before the build bundles
	// the source (lib/photos.ts). A no-op without PEXELS_API_KEY.
	await resolvePhotos(projectDir, redis)

	await installAndBuildPromptProject(
		projectDir,
		describeRequests(history),
		plan,
		payload.assetBase || `/${payload.id}/`
	)
	await uploadBuildOutput(payload.id, projectDir)

	// The project directory is deleted when this job ends, so keep the source for
	// follow-up changes and "Push to GitHub". Best effort: the site is already
	// uploaded. An `anon-` id was made up by the worker, so nobody could prove
	// they own the build.
	if (!payload.userId.startsWith("anon-")) {
		await saveSourceSnapshot(redis, payload.id, payload.userId, projectDir, { plan, history }).catch((error) => {
			jobLog(`Could not keep the source for changes and GitHub export: ${(error as Error).message}`, "warn")
		})
	}

	// Last, so the project's link only ever moves to a version that is complete.
	// If it can't move, the change isn't live where people look for it: the job fails and is refunded.
	if (payload.baseId && payload.rootId) {
		const moved = await publishVersion(payload.rootId, payload.id, payload.requestedAt ?? Date.now())
		jobLog(moved ? "Your site's link now shows this version" : "A newer change is already live, so your site's link stays on that one", moved ? "success" : "info")
	}
})

/**
 * An AI change to a GitHub repository: a new pull request, or (with `from`)
 * one more commit on a pull request an earlier job opened. No project
 * directory and no clone: files are read and written through GitHub's API.
 * The user's token arrives sealed beside the job under a revoke deadline. It
 * is revoked when the job ends, unless the job hands it to the CI watch,
 * which revokes it when the watch ends.
 */
const writePrResult = async (redis: RedisLike, payload: JobPayload, result: PullRequestResult) => {
	await kv.set(prResultKey(payload.id), JSON.stringify({
			owner: payload.userId,
			url: result.url,
			title: result.title,
			number: String(result.number),
			files: JSON.stringify(result.files),
			branch: `${result.head}:${result.branch}`,
			base: result.base,
			fork: result.fork ? "1" : "0",
			repo: result.repo,
			head: result.head,
			branchName: result.branch,
			private: payload.private ? "1" : "0",
		history: JSON.stringify(result.history),
		sha: result.sha
	}), STATUS_TTL_SECONDS)
	// Kept for good on the dashboard record, unlike the day-long result above.
	await updateDeployment(redis, payload.id, {
		url: result.url,
		prUrl: result.url,
		prNumber: String(result.number),
		prTitle: result.title,
		prBranch: result.branch,
		prBase: result.base,
		prFork: result.fork ? "1" : "0"
	})
}

/** The pull request an earlier job opened or added to, as a follow-up needs it. */
const readPrRef = async (_redis: RedisLike, jobId: string): Promise<PullRequestRef | null> => {
	let fields: Record<string, string> = {}
	try {
		fields = JSON.parse(await kv.get(prResultKey(jobId)) || "{}") as Record<string, string>
	} catch { /* unreadable: treated as gone */ }
	if (!fields.url || !fields.repo || !fields.head || !fields.branchName || !Number(fields.number)) return null
	let history: string[] = []
	try {
		const parsed = JSON.parse(fields.history || "[]")
		if (Array.isArray(parsed)) history = parsed.filter((entry): entry is string => typeof entry === "string")
	} catch { /* an unreadable history only loses context */ }
	return {
		repo: fields.repo,
		number: Number(fields.number),
		url: fields.url,
		title: fields.title || "",
		head: fields.head,
		branch: fields.branchName,
		base: fields.base || "",
		fork: fields.fork === "1",
		history
	}
}

const prWorker = () => pump("pr", "pr", PR_QUEUE, PR_PROCESSING, async (payload, redis) => {
	let token: string | undefined
	let handedToWatch = false
	try {
		if (!payload.repo || (!payload.prompt && !payload.issue)) throw new Error("Pull request job carried no repository or request")
		if (!canHandlePullRequests) {
			console.error("[pr] GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET must be set on build-services (the API's values) to handle pull requests")
			throw new Error("Pull requests aren't set up on the build server yet")
		}
		const sealed = await kv.get(prTokenKey(payload.id))
		if (!sealed) throw new Error("GitHub access for this request ran out while it waited in line. Start it again")
		try {
			token = openToken(sealed)
		} catch {
			console.error("[pr] Could not decrypt a token: GITHUB_TOKEN_KEY or GITHUB_CLIENT_SECRET differ between the API and build-services")
			throw new Error("GitHub access for this request couldn't be read on the build server. Start it again")
		}
		// Past its deadline the API's sweep may be revoking it right now; a fresh request is the safe way on.
		const deadline = await redis.zScore(PR_TOKEN_DEADLINES, payload.id)
		if (deadline === null || deadline < Date.now()) throw new Error("GitHub access for this request ran out while it waited in line. Start it again")
		await redis.zAdd(PR_TOKEN_DEADLINES, { score: Date.now() + JOB_TIMEOUT_MS + 10 * 60_000, value: payload.id })

		const github = new GitHubClient(token)
		let result: PullRequestResult
		if (payload.from) {
			const parent = await readPrRef(redis, payload.from)
			if (!parent) throw new Error("This pull request's details are no longer kept, so the change couldn't be added. Start a new pull request")
			result = await updatePullRequest(github, parent, { jobId: payload.id, request: payload.prompt ?? "", kind: "change" })
		} else {
			result = await openPullRequest(github, {
				...payload.repo,
				prompt: payload.prompt ?? "",
				jobId: payload.id,
				base: payload.base,
				draft: payload.draft,
				issue: payload.issue
			})
		}
		await writePrResult(redis, payload, result)

		if (payload.watchChecks) {
			await startWatching(redis, { jobId: payload.id, userId: payload.userId, pr: result, sha: result.sha, since: Date.now(), fixes: 0 })
			handedToWatch = true
		}
		return payload.from ? { url: result.url, done: `Added your change to pull request ${result.url}` } : { url: result.url }
	} finally {
		if (!handedToWatch) {
			await kv.del(prTokenKey(payload.id)).catch(() => { })
			await redis.zRem(PR_TOKEN_DEADLINES, payload.id).catch(() => { })
			if (token) {
				await revokeToken(token).catch((error) => console.warn(`[pr] Token revoke for ${payload.id} failed:`, (error as Error).message))
			}
		}
	}
})

// ── Health probe ────────────────────────────────────────────────────────────

/**
 * A tiny HTTP listener so the worker can also run on hosts that require an open
 * port (Render web services). Skipped entirely when PORT is unset, which is the
 * normal case for a background worker.
 */
function startHealthServer() {
	const port = Number(process.env.PORT || 0)
	if (!port) return undefined
	const server = http.createServer((req, res) => {
		if (req.url === "/health" || req.url === "/healthz") {
			res.writeHead(200, { "Content-Type": "application/json" })
			// Report saturation and RSS. When the platform kills this container
			// for memory it tells you nothing about what it was doing, so the
			// last healthy sample is the only evidence you get.
			const memory = process.memoryUsage()
			res.end(JSON.stringify({
				status: shuttingDown ? "draining" : "healthy",
				service: "worker",
				builds: buildSlotStats(),
				memoryMb: {
					rss: Math.round(memory.rss / 1024 / 1024),
					heapUsed: Math.round(memory.heapUsed / 1024 / 1024)
				}
			}))
			return
		}
		res.writeHead(404).end()
	})
	server.listen(port, "0.0.0.0", () => console.log(`[worker] Health probe on port ${port}`))
	return server
}

// ── Bootstrap ───────────────────────────────────────────────────────────────

process.on("uncaughtException", (error) => {
	console.error("[process] Uncaught exception:", error)
})
process.on("unhandledRejection", (reason) => {
	console.error("[process] Unhandled rejection:", reason)
})

if (hideOwnEnvironment()) console.log("[worker] Builds can't read this process's environment")
else if (process.platform === "linux") console.warn("[worker] Could not hide this process's environment from the builds it runs")

await fs.mkdir(root, { recursive: true })
await sweepStaleBuilds()
const sweepTimer = setInterval(() => { sweepStaleBuilds().catch(() => { }) }, STALE_BUILD_MS)
const healthServer = startHealthServer()
if (!canHandlePullRequests) {
	console.warn("[pr] GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET are not set, so pull request jobs will fail (and be refunded). Set the API's values here too.")
}

/** Auto-restart a worker with exponential backoff (max 30s). */
async function runWorkerForever(name: string, worker: () => Promise<void>, { once = false } = {}) {
	let failures = 0
	while (!shuttingDown) {
		try {
			await worker()
			if (shuttingDown || once) break
			failures = 0
		} catch (error) {
			if (shuttingDown) break
			failures++
			const delay = Math.min(failures * 2_000, 30_000)
			console.error(`[${name}] Worker crashed (attempt ${failures}), restarting in ${delay}ms:`, error)
			await new Promise(r => setTimeout(r, delay))
		}
	}
}

let shutdownStarted = false
const shutdown = async (signal: string) => {
	if (shutdownStarted) return
	shutdownStarted = true
	shuttingDown = true
	console.log(`[worker] ${signal} received - finishing current job, then exiting`)
	clearInterval(sweepTimer)
	healthServer?.close()
	// Idle pumps are parked in a long BLMOVE; close them instead of waiting it out.
	for (const client of parkedClients) client.destroy()
	// The check watcher may be in a long sleep; wake it so it sees the shutdown.
	nudgeWatcher()
	// Give the in-flight job a bounded window to finish and flush its logs.
	setTimeout(() => {
		// Whatever is left takes minutes, not seconds. Another worker starts it again.
		void Promise.race([handBackJobs(), new Promise<number>((resolve) => setTimeout(resolve, 3_000, 0))])
			.then((count) => { if (count > 0) console.warn(`[worker] Handed ${count} unfinished job${count === 1 ? "" : "s"} back to the queue`) })
			.catch((error) => console.error("[worker] Could not hand unfinished jobs back:", (error as Error).message))
			.finally(() => {
				console.warn("[worker] Shutdown grace period elapsed, forcing exit")
				process.exit(0)
			})
	}, Number(process.env.SHUTDOWN_GRACE_MS || 20_000)).unref()
	await closeLogPublisher().catch(() => { })
	await closeDb().catch(() => { })
}

process.on("SIGTERM", () => { void shutdown("SIGTERM") })
process.on("SIGINT", () => { void shutdown("SIGINT") })

await Promise.all([
	runWorkerForever("recovery", recoverJobs, { once: true }),
	runWorkerForever("deploy", deployWorker),
	...Array.from({ length: JOB_CONCURRENCY }, () => runWorkerForever("prompt", promptWorker)),
	runWorkerForever("pr", prWorker),
	runWorkerForever("ci", () => watchChecksForever(createRedisClient, () => shuttingDown))
])
