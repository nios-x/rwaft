/**
 * @category marketing
 * @description The closing call to action: one line, one sentence and the action, in a quiet bordered band.
 * @uses smart-link
 */
import { Actions, type Action } from "./smart-link"

export interface CtaBannerProps {
	title: string
	description?: string
	actions: Action[]
	id?: string
}

export function CtaBanner({ title, description, actions, id }: CtaBannerProps) {
	return (
		<section id={id} className="py-20 md:py-28">
			<div className="mx-auto max-w-6xl px-6">
				<div className="flex flex-col items-start gap-6 rounded-xl border bg-muted/40 p-8 md:flex-row md:items-center md:justify-between md:p-12">
					<div className="flex max-w-xl flex-col gap-2">
						<h2 className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl">{title}</h2>
						{description ? <p className="text-lg text-pretty text-muted-foreground">{description}</p> : null}
					</div>
					<Actions actions={actions} className="shrink-0" />
				</div>
			</div>
		</section>
	)
}
