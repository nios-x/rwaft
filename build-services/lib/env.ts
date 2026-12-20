import { config as loadEnv } from "dotenv"
import path from "node:path"
import { fileURLToPath } from "node:url"

// Loads build-services/.env into process.env and nothing else. Modules that only
// read optional settings (the AI client, for one) import this instead of
// config.ts, which also validates the worker's required variables and throws.

const directory = path.dirname(fileURLToPath(import.meta.url))

// `override: false` is deliberate. On Render/Fly/Docker the platform injects the
// real configuration as process env; a stray .env file that ever makes it into
// an image must never win over it. Locally there is no platform env, so the
// file still fills the gaps.
loadEnv({ path: path.join(directory, "..", ".env"), override: false })
