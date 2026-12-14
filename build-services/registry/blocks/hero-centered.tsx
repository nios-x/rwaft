/**
 * @category marketing
 * @description Centred headline, a one-sentence lead and up to two actions, with the product itself shown under them.
 * @uses smart-link
 */
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { Actions, type Action } from "./smart-link"

export interface HeroCenteredProps {
	/** One small mono label above the headline, or none. */
	eyebrow?: string
	/** What the product does, in at most 8 words. */
	title: string
	/** One sentence, at most 25 words, with a concrete noun or number. */
	description: string
	actions?: Action[]
	/** The product: a live component, a PreviewFrame mock or a code sample. Never a mood photo. */
	preview?: ReactNode
	/** At most one quiet backdrop. */
	backdrop?: "none" | "grid" | "brand-fade"
	id?: string
}

export function HeroCentered({ eyebrow, title, description, actions = [], preview, backdrop = "none", id }: HeroCenteredProps) {
	return (
		<section id={id} className="relative isolate overflow-hidden">
			{backdrop !== "none" ? <div aria-hidden="true" className={cn("absolute inset-0 -z-10", backdrop === "grid" ? "bg-grid" : "bg-brand-fade")} /> : null}
			<div className="mx-auto flex max-w-6xl flex-col items-center gap-6 px-6 pt-20 pb-16 text-center md:pt-28">
				{eyebrow ? <p className="font-mono text-xs uppercase tracking-wide text-muted-foreground">{eyebrow}</p> : null}
				<h1 className="max-w-3xl text-4xl font-semibold tracking-tighter text-balance sm:text-5xl md:text-6xl">{title}</h1>
				<p className="max-w-2xl text-lg text-pretty text-muted-foreground">{description}</p>
				<Actions actions={actions} className="justify-center" />
				{preview ? <div className="mt-8 w-full max-w-4xl text-left">{preview}</div> : null}
			</div>
		</section>
	)
}
