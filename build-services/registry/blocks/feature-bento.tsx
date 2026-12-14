/**
 * @category marketing
 * @description Features in a bento grid: cards of different widths, each with a small live visual of the feature at work.
 * @uses card, section
 */
import type { LucideIcon } from "lucide-react"
import type { ReactNode } from "react"
import { Card } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import { Section, SectionHeading } from "./section"

export interface BentoItem {
	title: string
	description: string
	icon?: LucideIcon
	/** A small working piece of the product: a list, a chart, a control. */
	visual?: ReactNode
	/** Spans two of the three columns. One or two wide items per grid. */
	wide?: boolean
}

export interface FeatureBentoProps {
	eyebrow?: string
	title: string
	description?: string
	items: BentoItem[]
	tone?: "default" | "muted"
	id?: string
}

export function FeatureBento({ eyebrow, title, description, items, tone, id }: FeatureBentoProps) {
	return (
		<Section id={id} tone={tone}>
			<SectionHeading eyebrow={eyebrow} title={title} description={description} />
			<div className="mt-12 grid gap-4 md:grid-cols-3">
				{items.map((item) => {
					const Icon = item.icon
					return (
						<Card key={item.title} className={cn("gap-0 overflow-hidden p-0", item.wide && "md:col-span-2")}>
							{item.visual ? <div className="flex min-h-40 items-center justify-center border-b bg-muted/40 p-6">{item.visual}</div> : null}
							<div className="flex flex-col gap-2 p-6">
								<div className="flex items-center gap-2">
									{Icon ? <Icon className="size-5 text-muted-foreground" aria-hidden="true" /> : null}
									<h3 className="text-lg font-medium tracking-tight">{item.title}</h3>
								</div>
								<p className="text-base text-muted-foreground">{item.description}</p>
							</div>
						</Card>
					)
				})}
			</div>
		</Section>
	)
}
