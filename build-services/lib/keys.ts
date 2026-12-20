// Queue names and key helpers, with no side effects: importing this file never
// reads the environment, so modules (and their tests) that only need the names
// do not have to boot the worker's configuration.

// ── Names shared with backend-services ──────────────────────────────────────
// Keep these in sync with backend-services/lib/constants.ts. Redis holds only
// the job queues and their schedules; everything else is in Postgres
// (lib/db.ts), where the key helpers below name rows of its key-value table.

// Redis: the job queues
export const DEPLOY_QUEUE = "rwaft:deploy"
export const PROMPT_QUEUE = "rwaft:prompt"
/** An AI change to a GitHub repository, opened as a pull request. */
export const PR_QUEUE = "rwaft:pr"
/** Reliable-queue companion lists: an in-flight job lives here until it ends. */
export const DEPLOY_PROCESSING = "rwaft:deploy:processing"
export const PROMPT_PROCESSING = "rwaft:prompt:processing"
export const PR_PROCESSING = "rwaft:pr:processing"
/** Build line: waiting jobs scored by enqueue time, running ones by start time. */
export const BUILD_WAITING = "rwaft:builds:waiting"
export const BUILD_ACTIVE = "rwaft:builds:active"
/** Sealed PR tokens' job ids by revoke deadline; the API's sweep revokes what a job left behind. Same as the API's. */
export const PR_TOKEN_DEADLINES = "rwaft:github:pr-token-deadlines"
/** Pull requests whose checks are being followed, scored by when to look next. */
export const PR_WATCHING = "rwaft:pr:watching"

// Postgres key-value rows (lib/db.ts kv)
/** A job's status for a day: queued, building, ready or failed. */
export const statusKey = (jobId: string) => `status:${jobId}`
/** A PR job's GitHub token, encrypted by the API. Deleted and revoked when the job ends. */
export const prTokenKey = (jobId: string) => `pr-token:${jobId}`
/** What a PR job opened (JSON of string fields), read back by the API for the console. */
export const prResultKey = (jobId: string) => `pr-result:${jobId}`
/** A followed pull request's watch state (JSON). */
export const prWatchKey = (jobId: string) => `pr-watch:${jobId}`
