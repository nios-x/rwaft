/**
 * @category content
 * @description One article: a back link, the title and its facts, then the text set in readable prose (headings, lists, quotes, code).
 * @uses smart-link
 */
import type { ReactNode } from "react"
import { ArrowLeft } from "lucide-react"
import { SmartLink } from "./smart-link"

export interface ArticleLayoutProps {
	title: string
	description?: string
	date?: string
	author?: string
	readingTime?: string
	tag?: string
	backHref?: string
	backLabel?: string
	/** The article as plain <p>, <h2>, <ul>, <blockquote>, <pre>: prose styles them. */
	children: ReactNode
}

export function ArticleLayout({ title, description, date, author, readingTime, tag, backHref, backLabel = "All posts", children }: ArticleLayoutProps) {
	const facts = [date, author, readingTime, tag].filter(Boolean)
	return (
		<article className="mx-auto max-w-3xl px-6 py-12 md:py-16">
			{backHref ? (
				<SmartLink href={backHref} className="mb-8 inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground">
					<ArrowLeft className="size-4" aria-hidden="true" />
					{backLabel}
				</SmartLink>
			) : null}
			<header className="flex flex-col gap-3 border-b pb-8">
				{facts.length > 0 ? <p className="font-mono text-xs text-muted-foreground">{facts.join(" · ")}</p> : null}
				<h1 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">{title}</h1>
				{description ? <p className="text-lg text-pretty text-muted-foreground">{description}</p> : null}
			</header>
			<div className="prose prose-neutral mt-8 max-w-none dark:prose-invert prose-headings:font-semibold prose-headings:tracking-tight prose-a:underline-offset-4">{children}</div>
		</article>
	)
}
