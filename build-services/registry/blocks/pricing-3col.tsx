/**
 * @category marketing
 * @description The plans the business really has, side by side: price, who it is for, what is included and one action each.
 * @uses badge, button, card, section, smart-link
 */
import { Check } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import { Section, SectionHeading } from "./section"
import { SmartLink, type Action } from "./smart-link"

export interface Plan {
	name: string
	/** As shown: "$12", "Free", "€40". */
	price: string
	/** "per month", "per person", "one-off". */
	period?: string
	description: string
	features: string[]
	action: Action
	/** The one plan to point people at. Its label comes from featuredLabel. */
	featured?: boolean
}

export interface Pricing3ColProps {
	eyebrow?: string
	title: string
	description?: string
	plans: Plan[]
	/** The featured plan's badge, e.g. "Recommended". Leave out for none. */
	featuredLabel?: string
	/** A line under the plans: taxes, trials, refunds. */
	note?: string
	tone?: "default" | "muted"
	id?: string
}

export function Pricing3Col({ eyebrow, title, description, plans, featuredLabel, note, tone, id }: Pricing3ColProps) {
	return (
		<Section id={id} tone={tone}>
			<SectionHeading eyebrow={eyebrow} title={title} description={description} align="center" />
			<div className={cn("mt-12 grid gap-4", plans.length >= 3 ? "lg:grid-cols-3" : plans.length === 2 ? "mx-auto max-w-3xl md:grid-cols-2" : "mx-auto max-w-md")}>
				{plans.map((plan) => (
					<Card key={plan.name} className={cn(plan.featured && "border-foreground/25 shadow-sm")}>
						<CardHeader>
							<div className="flex items-center justify-between gap-2">
								<CardTitle className="text-lg font-medium tracking-tight">{plan.name}</CardTitle>
								{plan.featured && featuredLabel ? <Badge variant="secondary">{featuredLabel}</Badge> : null}
							</div>
							<CardDescription>{plan.description}</CardDescription>
						</CardHeader>
						<CardContent className="flex flex-1 flex-col gap-6">
							<p className="flex items-baseline gap-1">
								<span className="font-mono text-4xl font-semibold tracking-tight tabular-nums">{plan.price}</span>
								{plan.period ? <span className="text-sm text-muted-foreground">{plan.period}</span> : null}
							</p>
							<ul className="flex flex-col gap-2.5">
								{plan.features.map((feature) => (
									<li key={feature} className="flex gap-2 text-sm">
										<Check className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
										{feature}
									</li>
								))}
							</ul>
						</CardContent>
						<CardFooter>
							<Button asChild className="w-full" variant={plan.action.variant ?? (plan.featured ? "default" : "outline")}>
								<SmartLink href={plan.action.href}>{plan.action.label}</SmartLink>
							</Button>
						</CardFooter>
					</Card>
				))}
			</div>
			{note ? <p className="mt-8 text-center text-sm text-muted-foreground">{note}</p> : null}
		</Section>
	)
}
