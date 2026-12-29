import { describe, expect, test } from "bun:test"
import { autofixUx, findUxProblems } from "./uxcheck.ts"

const FILE = "src/components/Scribble/Board.tsx"
const fix = (source: string, file = FILE) => autofixUx(file, source, { prompt: "a whiteboard" })
const rules = (source: string) => findUxProblems(FILE, source, { prompt: "a whiteboard" }).map((finding) => finding.rule)
const VALUE = "getComputedStyle(document.documentElement).getPropertyValue"

describe("colours drawn on a canvas", () => {
	// A real build shipped this: the helper found the token, then returned a reference the canvas ignores.
	const HELPER = `const themeColour = (token: string, fallback: string) => {
	if (typeof window === "undefined") return fallback
	const value = getComputedStyle(document.documentElement).getPropertyValue(token).trim()
	return value ? \`var(\${token})\` : fallback
}
const paint = (canvas: HTMLCanvasElement) => {
	const ctx = canvas.getContext("2d")!
	ctx.fillStyle = themeColour("--card", "white")
	ctx.fillRect(0, 0, canvas.width, canvas.height)
}`

	test("a helper that hands back var(--token) returns the token's value", () => {
		const { content, fixes } = fix(HELPER)
		expect(content).toContain(`return value ? ${VALUE}(token).trim() : fallback`)
		expect(content).not.toContain("`var(")
		expect(fixes).toEqual(["gave the canvas real colours in 1 place"])
	})

	test("the helper is fixed in a file of its own, and with the dashes built in", () => {
		const own = "export const colour = (name: string) => {\n\tif (!getComputedStyle(document.body).getPropertyValue(`--${name}`)) return \"black\"\n\treturn `var(--${name})`\n}"
		expect(fix(own, "src/components/Scribble/colours.ts").content).toContain(`return ${VALUE}(\`--\${name}\`).trim()`)
	})

	test("a variable given straight to the context is read first", () => {
		const { content, fixes } = fix(`const ctx = ref.current?.getContext("2d")
ctx.fillStyle = "var(--background)"
ctx.strokeStyle = 'var(--border)'
glow.addColorStop(0.5, "var(--brand)")`)
		expect(content).toContain(`ctx.fillStyle = ${VALUE}("--background").trim()`)
		expect(content).toContain(`ctx.strokeStyle = ${VALUE}("--border").trim()`)
		expect(content).toContain(`glow.addColorStop(0.5, ${VALUE}("--brand").trim())`)
		expect(fixes).toEqual(["gave the canvas real colours in 3 places"])
	})

	test("CSS keeps its variables: style props, and files with no canvas", () => {
		const styled = `const ctx = canvas.getContext("2d")
const swatch = <i style={{ background: "var(--brand)", color: on ? \`var(\${token})\` : "red" }} />`
		expect(fix(styled).content).toBe(styled)
		expect(rules(styled)).toEqual([])
		const plain = "const tone = (name: string) => `var(${name})`"
		expect(fix(plain).content).toBe(plain)
	})

	test("a palette the check can't settle goes back to the model", () => {
		const palette = `const INKS = [{ name: "Ink", value: "var(--foreground)" }, { name: "Brand", value: "var(--brand)" }]
const ctx = canvas.getContext("2d")
ctx.strokeStyle = ink.value`
		expect(rules(palette)).toEqual(["canvas-css-variable"])
		expect(rules(palette.replace(`canvas.getContext("2d")`, "null"))).toEqual([])
	})
})
