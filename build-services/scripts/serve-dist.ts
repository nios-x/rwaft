/**
 * Serves a built site's dist/ at the root, with the SPA fallback hosted sites
 * get, for screenshots: bun scripts/serve-dist.ts <dist> <port>
 */

import path from "node:path"

const root = path.resolve(process.argv[2] ?? "dist")
const port = Number(process.argv[3] ?? 4173)

Bun.serve({
	port,
	async fetch(request) {
		const pathname = decodeURIComponent(new URL(request.url).pathname)
		const file = Bun.file(path.join(root, pathname))
		if (!pathname.endsWith("/") && !pathname.includes("..") && (await file.exists())) return new Response(file)
		return new Response(Bun.file(path.join(root, "index.html")), { headers: { "content-type": "text/html; charset=utf-8" } })
	},
})
console.log(`Serving ${root} on http://localhost:${port}`)
