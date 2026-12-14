/**
 * @internal
 * @category internal
 * @description Links and action buttons for the other blocks: a "/path" becomes a router Link, anything else an <a>.
 * @uses button
 */
import type { ComponentProps } from "react"
import { Link } from "react-router-dom"
import type { LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** A link a visitor follows: a page ("/menu"), a section ("#faq") or another site. */
export interface NavItem {
	label: string
	href: string
}

/** A button that goes somewhere. The first of a group is the primary one unless it names a variant. */
export interface Action {
	label: string
	href: string
	variant?: "default" | "outline" | "secondary" | "ghost" | "link"
	icon?: LucideIcon
}

export const isInternal = (href: string) => href.startsWith("/") && !href.startsWith("//")

export function SmartLink({ href, children, ...props }: ComponentProps<"a"> & { href: string }) {
	if (isInternal(href)) {
		return (
			<Link to={href} {...props}>
				{children}
			</Link>
		)
	}
	const external = /^https?:\/\//.test(href)
	return (
		<a href={href} {...(external ? { target: "_blank", rel: "noreferrer" } : {})} {...props}>
			{children}
		</a>
	)
}

export function Actions({ actions = [], size = "lg", className }: { actions?: Action[]; size?: "sm" | "default" | "lg"; className?: string }) {
	if (actions.length === 0) return null
	return (
		<div className={cn("flex flex-wrap items-center gap-3", className)}>
			{actions.map((action, index) => {
				const Icon = action.icon
				return (
					<Button key={action.label} asChild size={size} variant={action.variant ?? (index === 0 ? "default" : "outline")}>
						<SmartLink href={action.href}>
							{action.label}
							{Icon ? <Icon aria-hidden="true" /> : null}
						</SmartLink>
					</Button>
				)
			})}
		</div>
	)
}
