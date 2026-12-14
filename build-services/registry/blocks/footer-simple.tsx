/**
 * @category navigation
 * @description One quiet row at the foot of every page: the site name, a few links and a short note.
 * @uses smart-link
 */
import type { ReactNode } from "react"
import { SmartLink, type NavItem } from "./smart-link"

export interface FooterSimpleProps {
	brand: string
	links?: NavItem[]
	/** A short line after the name: the tagline, a year, a photo credit. */
	note?: ReactNode
}

export function FooterSimple({ brand, links = [], note }: FooterSimpleProps) {
	return (
		<footer className="border-t">
			<div className="mx-auto flex max-w-6xl flex-col gap-4 px-6 py-8 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
				<p>
					<span className="font-medium text-foreground">{brand}</span>
					{note ? <> · {note}</> : null}
				</p>
				{links.length > 0 ? (
					<nav aria-label="Footer" className="flex flex-wrap gap-x-5 gap-y-2">
						{links.map((link) => (
							<SmartLink key={link.href} href={link.href} className="transition-colors hover:text-foreground">
								{link.label}
							</SmartLink>
						))}
					</nav>
				) : null}
			</div>
		</footer>
	)
}
