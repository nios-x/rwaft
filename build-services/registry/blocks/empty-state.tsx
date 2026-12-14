/**
 * @category app
 * @description What a list shows before it has anything in it: an icon, one line, what to do next and the action that does it.
 * @uses button, empty, smart-link
 */
import type { LucideIcon } from "lucide-react"
import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { SmartLink, type Action } from "./smart-link"

export interface EmptyStateProps {
	icon: LucideIcon
	title: string
	description: string
	/** A link action, or your own button (one that opens a dialog, say). */
	action?: Action | ReactNode
	className?: string
}

const isAction = (value: unknown): value is Action =>
	typeof value === "object" && value !== null && "href" in value && "label" in value

export function EmptyState({ icon: Icon, title, description, action, className }: EmptyStateProps) {
	return (
		<Empty className={className ?? "border border-dashed"}>
			<EmptyHeader>
				<EmptyMedia variant="icon">
					<Icon aria-hidden="true" />
				</EmptyMedia>
				<EmptyTitle>{title}</EmptyTitle>
				<EmptyDescription>{description}</EmptyDescription>
			</EmptyHeader>
			{action ? (
				<EmptyContent>
					{isAction(action) ? (
						<Button asChild size="sm" variant={action.variant ?? "default"}>
							<SmartLink href={action.href}>{action.label}</SmartLink>
						</Button>
					) : (
						action
					)}
				</EmptyContent>
			) : null}
		</Empty>
	)
}
