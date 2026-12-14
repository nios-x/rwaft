/**
 * @category interactive
 * @description The stage for a game or a tool: a centred card with the title and live numbers on top, the board in the middle, controls below.
 * @uses card
 */
import type { ReactNode } from "react"
import { Card } from "@/components/ui/card"
import { cn } from "@/lib/utils"

export interface StageStat {
	label: string
	value: string | number
}

export interface CanvasStageProps {
	title: string
	/** Score, level, time: live from the game's state. */
	stats?: StageStat[]
	/** Buttons at the top right: pause, restart, settings. */
	toolbar?: ReactNode
	/** The row under the board: start, on-screen arrows, keyboard hints. */
	controls?: ReactNode
	/** Laid over the board for start, paused and game-over states; read out to screen readers. */
	status?: ReactNode
	/** The board itself: a <canvas>, a grid of cells, the tool's main control. */
	children: ReactNode
	className?: string
}

export function CanvasStage({ title, stats = [], toolbar, controls, status, children, className }: CanvasStageProps) {
	return (
		<div className={cn("mx-auto flex min-h-dvh w-full max-w-3xl flex-col justify-center px-4 py-8", className)}>
			<Card className="gap-0 overflow-hidden p-0">
				<div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b px-4 py-3">
					<h1 className="text-base font-semibold tracking-tight">{title}</h1>
					{stats.length > 0 ? (
						<dl className="flex flex-wrap gap-x-5 gap-y-1">
							{stats.map((stat) => (
								<div key={stat.label} className="flex items-baseline gap-1.5">
									<dt className="text-xs text-muted-foreground">{stat.label}</dt>
									<dd className="font-mono text-sm font-medium tabular-nums">{stat.value}</dd>
								</div>
							))}
						</dl>
					) : null}
					{toolbar ? <div className="ml-auto flex items-center gap-1">{toolbar}</div> : null}
				</div>
				<div className="relative bg-muted/40 p-4">
					{children}
					{status ? (
						<div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background/85 p-6 text-center">
							{status}
						</div>
					) : null}
				</div>
				{controls ? <div className="flex flex-wrap items-center justify-center gap-3 border-t px-4 py-3">{controls}</div> : null}
			</Card>
		</div>
	)
}
