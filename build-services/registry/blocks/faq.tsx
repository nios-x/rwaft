/**
 * @category marketing
 * @description Questions visitors really ask, answered in an accordion beside the section heading.
 * @uses accordion, section
 */
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Section, SectionHeading } from "./section"

export interface FaqItem {
	question: string
	answer: string
}

export interface FaqProps {
	title: string
	description?: string
	items: FaqItem[]
	tone?: "default" | "muted"
	id?: string
}

export function Faq({ title, description, items, tone, id }: FaqProps) {
	return (
		<Section id={id} tone={tone}>
			<div className="grid gap-10 lg:grid-cols-[1fr_2fr]">
				<SectionHeading title={title} description={description} />
				<Accordion type="single" collapsible className="w-full">
					{items.map((item, index) => (
						<AccordionItem key={item.question} value={`item-${index}`}>
							<AccordionTrigger className="text-base">{item.question}</AccordionTrigger>
							<AccordionContent className="text-base text-muted-foreground">{item.answer}</AccordionContent>
						</AccordionItem>
					))}
				</Accordion>
			</div>
		</Section>
	)
}
