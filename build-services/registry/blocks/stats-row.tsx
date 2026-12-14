/**
 * @category app
 * @description Two to four figures from the app's own data in a row of cards: a label, the value in mono, an optional hint.
 * @uses card
 */
import type { LucideIcon } from "lucide-react"
import { Card } from "@/components/ui/card"
import { cn } from "@/lib/utils"

export interface Stat {
	label: string
	/** Computed from the app's state, never a made-up trend. */
	value: string | number
	hint?: string
	icon?: LucideIcon
}

export function StatsRow({ stats, className }: { stats: Stat[]; className?: string }) {
	return (
		<div className={cn("grid gap-4 sm:grid-cols-2", stats.length >= 4 ? "lg:grid-cols-4" : stats.length === 3 && "lg:grid-cols-3", className)}>
			{stats.map((stat) => {
				const Icon = stat.icon
				return (
					<Card key={stat.label} className="gap-2 p-4">
						<div className="flex items-center justify-between gap-2">
							<p className="text-sm text-muted-foreground">{stat.label}</p>
							{Icon ? <Icon className="size-4 text-muted-foreground" aria-hidden="true" /> : null}
						</div>
						<p className="font-mono text-2xl font-semibold tracking-tight tabular-nums">{stat.value}</p>
						{stat.hint ? <p className="text-xs text-muted-foreground">{stat.hint}</p> : null}
					</Card>
				)
			})}
		</div>
	)
}
