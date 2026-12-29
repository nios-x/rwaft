import { T, q } from "./db.ts"

/**
 * Points a project's permanent link (its first build's address, `root`) at a
 * version that has just been uploaded. The API serves it from there
 * (backend-services/lib/sites.ts).
 *
 * Two changes can be in the works at once, and the one asked for last should
 * win whichever finishes first, so an older request never replaces a newer
 * one. Returns false when that is why nothing moved.
 */
export async function publishVersion(root: string, id: string, requestedAt: number): Promise<boolean> {
	const rows = await q(`insert into ${T.sites} as site (root, live, requested_at) values ($1, $2, $3::bigint)
		on conflict (root) do update set
			previous = case when site.live = excluded.live then site.previous else site.live end,
			live = excluded.live, requested_at = excluded.requested_at, updated_at = now()
		where site.requested_at <= excluded.requested_at
		returning live`, [root, id, requestedAt])
	return rows.length > 0
}
