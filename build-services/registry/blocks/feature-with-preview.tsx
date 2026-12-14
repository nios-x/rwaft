/**
 * @category marketing
 * @description One capability explained beside the product doing it: a heading, a list of points and a preview, sides swappable.
 * @uses section
 */
import type { LucideIcon } from "lucide-react"
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { Section, SectionHeading } from "./section"

export interface FeaturePoint {
	title: string
	description: string
	icon?: LucideIcon
}

export interface FeatureWithPreviewProps {
	eyebrow?: string
	title: string
	description?: string
	points: FeaturePoint[]
	preview: ReactNode
	/** Preview on the left. Alternate it when two of these follow each other with another block between. */
	reverse?: boolean
	tone?: "default" | "muted"
	id?: string
}

export function FeatureWithPreview({ eyebrow, title, description, points, preview, reverse = false, tone, id }: FeatureWithPreviewProps) {
	return (
		<Section id={id} tone={tone}>
			<div className="grid items-center gap-12 lg:grid-cols-2">
				<div className={cn("flex flex-col gap-8", reverse && "lg:order-2")}>
					<SectionHeading eyebrow={eyebrow} title={title} description={description} />
					<ul className="flex flex-col gap-5">
						{points.map((point) => {
							const Icon = point.icon
							return (
								<li key={point.title} className="flex gap-3">
									{Icon ? <Icon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" /> : null}
									<div className="flex flex-col gap-1">
										<h3 className="text-base font-medium">{point.title}</h3>
										<p className="text-base text-muted-foreground">{point.description}</p>
									</div>
								</li>
							)
						})}
					</ul>
				</div>
				<div className="min-w-0">{preview}</div>
			</div>
		</Section>
	)
}
