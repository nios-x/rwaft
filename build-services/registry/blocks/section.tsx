/**
 * @internal
 * @category internal
 * @description The band, heading and preview frame every marketing block shares, so they line up and space alike.
 */
import type { ComponentProps, ReactNode } from "react"
import { cn } from "@/lib/utils"

export interface SectionProps extends ComponentProps<"section"> {
	/** muted: the alternate band colour, for every other section at most. */
	tone?: "default" | "muted"
}

/** A full-width band with the marketing rhythm, its content in the 6xl container. */
export function Section({ tone = "default", className, children, ...props }: SectionProps) {
	return (
		<section className={cn("py-20 md:py-28", tone === "muted" && "bg-muted/50")} {...props}>
			<div className={cn("mx-auto max-w-6xl px-6", className)}>{children}</div>
		</section>
	)
}

export interface SectionHeadingProps {
	/** One small mono label, at most one per section. */
	eyebrow?: string
	title: string
	description?: string
	align?: "start" | "center"
	className?: string
}

export function SectionHeading({ eyebrow, title, description, align = "start", className }: SectionHeadingProps) {
	return (
		<div className={cn("flex max-w-2xl flex-col gap-3", align === "center" && "mx-auto items-center text-center", className)}>
			{eyebrow ? <p className="font-mono text-xs uppercase tracking-wide text-muted-foreground">{eyebrow}</p> : null}
			<h2 className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl">{title}</h2>
			{description ? <p className="text-lg text-pretty text-muted-foreground">{description}</p> : null}
		</div>
	)
}

/** A product preview in a quiet frame: a live component, a screenshot-style mock or a code sample. */
export function PreviewFrame({ label, className, children }: { label?: string; className?: string; children: ReactNode }) {
	return (
		<div className={cn("overflow-hidden rounded-xl border bg-card shadow-sm", className)}>
			{label ? <div className="border-b px-4 py-2 font-mono text-xs text-muted-foreground">{label}</div> : null}
			<div className="p-4 sm:p-6">{children}</div>
		</div>
	)
}
