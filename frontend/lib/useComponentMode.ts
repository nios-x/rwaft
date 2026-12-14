"use client"

import { useSyncExternalStore } from "react"

/**
 * The prompt box's design choice for a new app (build-services/lib/components.ts):
 *   minimalist  the locked neutral design system built from blocks (the default)
 *   shadcn      shadcn/ui components on a design the planner picks
 *   orza        orza's components only, on a design the planner picks
 * Remembered by this browser and sent with every new app as `components`. A
 * per-viewer preference: losing it (private window, cleared storage) only
 * brings back the default.
 */
export type ComponentMode = "minimalist" | "shadcn" | "orza"
export const COMPONENT_MODES: readonly ComponentMode[] = ["minimalist", "shadcn", "orza"]
export const DEFAULT_COMPONENT_MODE: ComponentMode = "minimalist"

const STORAGE_KEY = "rwaft:component-mode"
/** The checkbox this replaced stored "on" here for shadcn. */
const OLD_KEY = "rwaft:component-tools"
const CHANGE_EVENT = "rwaft:component-mode-change"

/** When storage is blocked, the choice lives here for this tab. */
let fallback: ComponentMode = DEFAULT_COMPONENT_MODE

const read = (): ComponentMode => {
	try {
		const saved = window.localStorage.getItem(STORAGE_KEY)
		if (COMPONENT_MODES.includes(saved as ComponentMode)) return saved as ComponentMode
		return window.localStorage.getItem(OLD_KEY) === "on" ? "shadcn" : DEFAULT_COMPONENT_MODE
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

export const useComponentMode = (): ComponentMode => useSyncExternalStore(subscribe, read, () => DEFAULT_COMPONENT_MODE)

export function setComponentMode(mode: ComponentMode): void {
	try {
		window.localStorage.setItem(STORAGE_KEY, mode)
		window.localStorage.removeItem(OLD_KEY)
	} catch {
		fallback = mode
	}
	window.dispatchEvent(new Event(CHANGE_EVENT))
}
