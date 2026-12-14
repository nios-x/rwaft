/**
 * @internal
 * @category internal
 * @description A button that switches between light and dark mode and remembers the visitor's choice.
 * @uses button
 */
import { useEffect, useState } from "react"
import { Moon, Sun } from "lucide-react"
import { Button } from "@/components/ui/button"

export function ThemeToggle({ className }: { className?: string }) {
	const [dark, setDark] = useState(false)

	useEffect(() => {
		setDark(document.documentElement.classList.contains("dark"))
	}, [])

	const toggle = () => {
		const next = !dark
		document.documentElement.classList.toggle("dark", next)
		try {
			localStorage.setItem("theme", next ? "dark" : "light")
		} catch {
			// Storage blocked: the choice lasts for this page view.
		}
		setDark(next)
	}

	return (
		<Button type="button" variant="ghost" size="icon" className={className} onClick={toggle} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}>
			{dark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
		</Button>
	)
}
