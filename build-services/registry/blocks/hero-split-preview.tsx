/**
 * @category marketing
 * @description Copy and actions on the left, the product working on the right: a live component, a mock or a code sample.
 * @uses smart-link
 */
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { Actions, type Action } from "./smart-link"

export interface HeroSplitPreviewProps {
	eyebrow?: string
	/** What the product does, in at most 8 words. */
	title: string
	/** One sentence, at most 25 words. */
	description: string
	actions?: Action[]
	/** Required: the product itself. A store may use one featured product image. */
	preview: ReactNode
	/** Small print under the actions: "Free for 3 projects", "Ships in 2 days". */
	note?: string
	backdrop?: "none" | "grid" | "brand-fade"
	id?: string
}

export function HeroSplitPreview({ eyebrow, title, description, actions = [], preview, note, backdrop = "none", id }: HeroSplitPreviewProps) {
	return (
		<section id={id} className="relative isolate overflow-hidden">
			{backdrop !== "none" ? <div aria-hidden="true" className={cn("absolute inset-0 -z-10", backdrop === "grid" ? "bg-grid" : "bg-brand-fade")} /> : null}
			<div className="mx-auto grid max-w-6xl items-center gap-12 px-6 pt-16 pb-16 md:pt-24 lg:grid-cols-2">
				<div className="flex flex-col gap-6">
					{eyebrow ? <p className="font-mono text-xs uppercase tracking-wide text-muted-foreground">{eyebrow}</p> : null}
					<h1 className="text-4xl font-semibold tracking-tighter text-balance sm:text-5xl md:text-6xl">{title}</h1>
					<p className="max-w-xl text-lg text-pretty text-muted-foreground">{description}</p>
					<Actions actions={actions} />
					{note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
				</div>
				<div className="min-w-0">{preview}</div>
			</div>
		</section>
	)
}
