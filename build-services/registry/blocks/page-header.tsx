/**
 * @category app
 * @description The top of an app page: its title, one line on what it shows, and the page's actions at the right.
 */
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

export interface PageHeaderProps {
	title: string
	description?: string
	/** Buttons for this page: "New task", "Export". */
	actions?: ReactNode
	className?: string
}

export function PageHeader({ title, description, actions, className }: PageHeaderProps) {
	return (
		<div className={cn("flex flex-col gap-4 pb-6 sm:flex-row sm:items-end sm:justify-between", className)}>
			<div className="flex min-w-0 flex-col gap-1">
				<h1 className="text-2xl font-semibold tracking-tight text-balance">{title}</h1>
				{description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
			</div>
			{actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
		</div>
	)
}
