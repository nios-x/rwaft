/**
 * @category navigation
 * @description A fuller footer: the site name and one line about it, then columns of links, then a short note.
 * @uses smart-link
 */
import type { ReactNode } from "react"
import { SmartLink, type NavItem } from "./smart-link"

export interface FooterColumn {
	title: string
	links: NavItem[]
}

export interface FooterColumnsProps {
	brand: string
	tagline?: string
	columns: FooterColumn[]
	note?: ReactNode
}

export function FooterColumns({ brand, tagline, columns, note }: FooterColumnsProps) {
	return (
		<footer className="border-t">
			<div className="mx-auto grid max-w-6xl gap-10 px-6 py-12 md:grid-cols-[1fr_2fr]">
				<div className="flex flex-col gap-2">
					<p className="text-sm font-semibold tracking-tight">{brand}</p>
					{tagline ? <p className="max-w-xs text-sm text-muted-foreground">{tagline}</p> : null}
				</div>
				<nav aria-label="Footer" className="grid grid-cols-2 gap-8 sm:grid-cols-3">
					{columns.map((column) => (
						<div key={column.title} className="flex flex-col gap-3">
							<p className="text-sm font-medium">{column.title}</p>
							<ul className="flex flex-col gap-2">
								{column.links.map((link) => (
									<li key={link.href}>
										<SmartLink href={link.href} className="text-sm text-muted-foreground transition-colors hover:text-foreground">
											{link.label}
										</SmartLink>
									</li>
								))}
							</ul>
						</div>
					))}
				</nav>
			</div>
			{note ? (
				<div className="border-t">
					<p className="mx-auto max-w-6xl px-6 py-6 text-sm text-muted-foreground">{note}</p>
				</div>
			) : null}
		</footer>
	)
}
