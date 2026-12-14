/**
 * @category marketing
 * @description A heading and three to six features in a three-column grid, each an icon, a short title and one sentence.
 * @uses section
 */
import type { LucideIcon } from "lucide-react"
import { Section, SectionHeading } from "./section"

export interface Feature {
	icon?: LucideIcon
	title: string
	description: string
}

export interface FeatureGrid3Props {
	eyebrow?: string
	title: string
	description?: string
	features: Feature[]
	tone?: "default" | "muted"
	id?: string
}

export function FeatureGrid3({ eyebrow, title, description, features, tone, id }: FeatureGrid3Props) {
	return (
		<Section id={id} tone={tone}>
			<SectionHeading eyebrow={eyebrow} title={title} description={description} />
			<ul className="mt-12 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
				{features.map((feature) => {
					const Icon = feature.icon
					return (
						<li key={feature.title} className="flex flex-col gap-2">
							{Icon ? (
								<span className="mb-2 flex size-10 items-center justify-center rounded-lg border bg-background">
									<Icon className="size-5" aria-hidden="true" />
								</span>
							) : null}
							<h3 className="text-lg font-medium tracking-tight">{feature.title}</h3>
							<p className="text-base text-muted-foreground">{feature.description}</p>
						</li>
					)
				})}
			</ul>
		</Section>
	)
}
