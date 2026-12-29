import { T, q } from "./db.ts"

/**
 * Permanent links.
 *
 * A project's first build gives it its address, and that address keeps
 * working for good: once a change goes live, the worker points the address at
 * the new version (build-services/lib/sites.ts) and the proxy serves that one
 * from then on. Until then, and when a change fails, it serves what it did
 * before. Every version also keeps a link of its own.
 *
 * A project that was never changed has no row: its address is its only build.
 */

interface Site {
	live: string
	previous: string | null
}

/**
 * Every file of every page view asks, so answers are kept for a moment. Short,
 * because the worker is another process and can't clear them: a change shows
 * at the permanent link this long after it goes live, at most.
 */
const CACHE_MS = 3_000
const CACHE_LIMIT = 5_000
const cache = new Map<string, { site: Site | null; until: number }>()

async function siteOf(root: string): Promise<Site | null> {
	const known = cache.get(root)
	if (known && known.until > Date.now()) return known.site
	try {
		const [row] = await q<Site>(`select live, previous from ${T.sites} where root = $1`, [root])
		if (cache.size >= CACHE_LIMIT) cache.clear()
		cache.set(root, { site: row ?? null, until: Date.now() + CACHE_MS })
		return row ?? null
	} catch (error) {
		// The files don't need the database: carry on with the last answer rather than fall back a version.
		console.warn(`[sites] Could not look up ${root}:`, (error as Error).message)
		return known?.site ?? null
	}
}

/**
 * The builds to look for a file in, best first. The version before and the
 * first one follow the live one, so a tab opened just before a change can
 * still load the files its page names.
 */
export async function versionsAt(root: string): Promise<string[]> {
	const site = await siteOf(root)
	return site ? [...new Set([site.live, site.previous ?? root, root])] : [root]
}

/** The build whose address a project lives at, from any of its versions. */
export async function rootOf(id: string): Promise<string> {
	// The deployment knows, unless it was removed from the dashboard or built
	// without an account; then the version the address shows now still does.
	const [row] = await q<{ root: string | null }>(
		`select coalesce((select root from ${T.deployments} where id = $1), (select root from ${T.sites} where live = $1 limit 1)) as root`, [id])
	return row?.root || id
}

/** Which of these projects have changed since their first build, and so have an address apart from their versions. */
export async function changedProjects(roots: string[]): Promise<Set<string>> {
	if (roots.length === 0) return new Set()
	const rows = await q<{ root: string }>(`select root from ${T.sites} where root in (select jsonb_array_elements_text($1::jsonb))`, [[...new Set(roots)]])
	return new Set(rows.map((row) => row.root))
}
