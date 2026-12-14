/**
 * The Minimalist design lint (lib/designlint.ts) on a generated project,
 * as JSON, so a fix-up prompt can quote it directly.
 *
 *   bun scripts/design-lint.ts <projectDir>
 *
 * Prints { findings: [{ file, line, rule, level, match, message, suggestion }],
 * errors, warnings } and exits 1 when there is an error. Skips the locked
 * files (src/index.css, src/styles/, src/components/ui/, src/components/blocks/,
 * src/lib/). A line opts out of a rule with // design-lint-ignore <rule>.
 */

import path from "node:path"
import { lintProject } from "../lib/designlint.ts"

if (import.meta.main) {
	const target = path.resolve(process.argv[2] ?? ".")
	const report = await lintProject(target)
	console.log(JSON.stringify(report, null, 2))
	process.exit(report.errors > 0 ? 1 : 0)
}
