import fs from "node:fs/promises"
import path from "node:path"
import { jobLog } from "./joblog.ts"

/**
 * Fonts no generated site may use, whoever chose them: the planner cannot
 * (they are not in plan.ts FONTS), and this takes out any a page, a change or
 * an older kept site brought in, before every build.
 *
 * Instrument Serif: the owner's rule, "never use Instrument Serif in any build".
 */

/** Its Google Fonts `family=` value, its CSS name, a Tailwind arbitrary value ("Instrument_Serif"). */
const GOOGLE_FAMILY = /([?&])family=Instrument(?:\+|%20)Serif[^&"'\s)]*(&?)/gi
const FAMILY_NAME = /Instrument[ _]Serif/gi
/** Fontsource's package, imported for its @font-face rules. */
const FONTSOURCE_IMPORT = /^[ \t]*(?:@import|import)\s+(?:url\()?["']@fontsource(?:-variable)?\/instrument-serif[^"']*["']\)?\s*;?[ \t]*\r?\n?/gim
/** A Google Fonts request left with no family at all, which only 400s: the whole @import or <link> goes. */
const EMPTY_CSS_IMPORT = /^[ \t]*@import\s+url\(\s*["']?https:\/\/fonts\.googleapis\.com\/css2\?(?![^"')]*family=)[^"')]*["']?\s*\)\s*;?[ \t]*\r?\n?/gim
const EMPTY_LINK = /^[ \t]*<link\b[^>]*href=["']https:\/\/fonts\.googleapis\.com\/css2\?(?![^"']*family=)[^"']*["'][^>]*>[ \t]*\r?\n?/gim
/** What a stack or inline style naming it gets instead: a system serif that needs no download. */
const STAND_IN = "Georgia"

/** The file without the banned fonts. Leaves everything else byte for byte. */
export function withoutBannedFonts(content: string): string {
	if (!/Instrument(?:[ _+]|%20)Serif|instrument-serif/i.test(content)) return content
	return content
		.replace(FONTSOURCE_IMPORT, "")
		// "?family=X&family=Y" keeps "?family=Y"; "&family=X&display" keeps "&display".
		.replace(GOOGLE_FAMILY, (_whole, lead: string, trail: string) => (lead === "?" ? "?" : trail ? "&" : ""))
		.replace(EMPTY_CSS_IMPORT, "")
		.replace(EMPTY_LINK, "")
		.replace(FAMILY_NAME, STAND_IN)
}

const SCANNED = /\.(css|tsx?|jsx?|html)$/

async function sourceFiles(projectDir: string): Promise<string[]> {
	const files = ["index.html"]
	const walk = async (directory: string) => {
		const entries = await fs.readdir(path.join(projectDir, directory), { withFileTypes: true }).catch(() => [])
		for (const entry of entries) {
			const relative = `${directory}/${entry.name}`
			if (entry.isDirectory()) await walk(relative)
			else if (entry.isFile() && SCANNED.test(entry.name)) files.push(relative)
		}
	}
	await walk("src")
	return files
}

/** Takes the banned fonts out of a generated project's index.html and src/. Returns the files it changed. */
export async function stripBannedFonts(projectDir: string): Promise<string[]> {
	const changed: string[] = []
	for (const file of await sourceFiles(projectDir)) {
		const target = path.join(projectDir, file)
		const content = await fs.readFile(target, "utf-8").catch(() => null)
		if (content === null) continue
		const cleaned = withoutBannedFonts(content)
		if (cleaned === content) continue
		await fs.writeFile(target, cleaned, "utf-8")
		changed.push(file)
	}
	if (changed.length > 0) jobLog(`Took Instrument Serif out of ${changed.join(", ")}: it is never used in a build`, "warn")
	return changed
}
