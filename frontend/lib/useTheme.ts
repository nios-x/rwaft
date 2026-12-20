"use client"

import { useCallback, useSyncExternalStore } from "react"

export type Theme = "light" | "dark"

const STORAGE_KEY = "rwaft:theme"
const CHANGE_EVENT = "rwaft:theme-change"

/**
 * The theme lives on <html data-theme>. layout.tsx sets it before first paint
 * (stored choice, else the OS preference), so this hook only reads and flips it.
 */
const read = (): Theme => (document.documentElement.dataset.theme === "dark" ? "dark" : "light")

const isTheme = (value: unknown): value is Theme => value === "light" || value === "dark"

const storedTheme = (): Theme | null => {
	try {
		const saved = window.localStorage.getItem(STORAGE_KEY)
		return isTheme(saved) ? saved : null
	} catch {
		return null
	}
}

const subscribe = (onChange: () => void) => {
	// Another tab picked a theme: apply it here too.
	const onStorage = (event: StorageEvent) => {
		if (event.key !== STORAGE_KEY) return
		document.documentElement.dataset.theme = isTheme(event.newValue)
			? event.newValue
			: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
		onChange()
	}
	// No stored choice means "follow the OS", so follow it when it changes too.
	const media = matchMedia("(prefers-color-scheme: dark)")
	const onSystemChange = (event: MediaQueryListEvent) => {
		if (storedTheme()) return
		document.documentElement.dataset.theme = event.matches ? "dark" : "light"
		onChange()
	}

	window.addEventListener(CHANGE_EVENT, onChange)
	window.addEventListener("storage", onStorage)
	media.addEventListener("change", onSystemChange)
	return () => {
		window.removeEventListener(CHANGE_EVENT, onChange)
		window.removeEventListener("storage", onStorage)
		media.removeEventListener("change", onSystemChange)
	}
}

export function useTheme(): [Theme, (theme: Theme) => void] {
	const theme = useSyncExternalStore(subscribe, read, () => "light" as Theme)
	const setTheme = useCallback((next: Theme) => {
		document.documentElement.dataset.theme = next
		try {
			window.localStorage.setItem(STORAGE_KEY, next)
		} catch { /* the choice lasts for this page only */ }
		window.dispatchEvent(new Event(CHANGE_EVENT))
	}, [])
	return [theme, setTheme]
}

/** Inlined into <head>: runs before paint so a dark-mode visitor never sees a white flash. */
export const THEME_BOOT_SCRIPT = `(function(){try{var t=localStorage.getItem("${STORAGE_KEY}");if(t!=="light"&&t!=="dark"){t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"}document.documentElement.dataset.theme=t}catch(e){document.documentElement.dataset.theme="light"}})()`
