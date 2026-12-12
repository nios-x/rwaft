"use client"

import { useSyncExternalStore } from "react"

/**
 * The prompt box's "shadcn components" toggle: whether a new app's pages may
 * pull default shadcn/ui components (build-services/lib/components.ts). Off
 * unless this browser turned it on; sent with every new app as
 * `componentTools`. A per-viewer preference: losing it (private window,
 * cleared storage) only turns it back off.
 */
const STORAGE_KEY = "rwaft:component-tools"
const CHANGE_EVENT = "rwaft:component-tools-change"

/** When storage is blocked, the choice lives here for this tab. */
let fallback = false

const read = (): boolean => {
	try {
		return window.localStorage.getItem(STORAGE_KEY) === "on"
	} catch {
		return fallback
	}
}

const subscribe = (onChange: () => void) => {
	window.addEventListener("storage", onChange)
	window.addEventListener(CHANGE_EVENT, onChange)
	return () => {
		window.removeEventListener("storage", onChange)
		window.removeEventListener(CHANGE_EVENT, onChange)
	}
}

export const useComponentTools = (): boolean => useSyncExternalStore(subscribe, read, () => false)

export function setComponentTools(on: boolean): void {
	try {
		if (on) window.localStorage.setItem(STORAGE_KEY, "on")
		else window.localStorage.removeItem(STORAGE_KEY)
	} catch {
		fallback = on
	}
	window.dispatchEvent(new Event(CHANGE_EVENT))
}
