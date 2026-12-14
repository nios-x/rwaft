/**
 * @category marketing
 * @description Releases or updates in date order: a date and version on the left, what changed on the right.
 * @uses badge, section
 */
import { Badge } from "@/components/ui/badge"
import { Section, SectionHeading } from "./section"

export interface ChangelogEntry {
	/** As shown: "12 Dec 2026". */
	date: string
	version?: string
	title: string
	changes: string[]
}

export interface ChangelogListProps {
	title: string
	description?: string
	entries: ChangelogEntry[]
	tone?: "default" | "muted"
	id?: string
}

export function ChangelogList({ title, description, entries, tone, id }: ChangelogListProps) {
	return (
		<Section id={id} tone={tone}>
			<SectionHeading title={title} description={description} />
			<ol className="mt-12 flex flex-col">
				{entries.map((entry) => (
					<li key={`${entry.date}-${entry.title}`} className="grid gap-4 border-t py-8 md:grid-cols-[12rem_1fr]">
						<div className="flex items-center gap-2 md:flex-col md:items-start">
							<time className="font-mono text-sm text-muted-foreground tabular-nums">{entry.date}</time>
							{entry.version ? <Badge variant="outline" className="font-mono">{entry.version}</Badge> : null}
						</div>
						<div className="flex flex-col gap-3">
							<h3 className="text-lg font-medium tracking-tight">{entry.title}</h3>
							<ul className="flex list-disc flex-col gap-1.5 pl-5 text-base text-muted-foreground">
								{entry.changes.map((change) => (
									<li key={change}>{change}</li>
								))}
							</ul>
						</div>
					</li>
				))}
			</ol>
		</Section>
	)
}
