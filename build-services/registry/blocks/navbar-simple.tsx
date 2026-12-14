/**
 * @category navigation
 * @description Sticky top bar: the site name, links to the places a visitor goes, a theme toggle, and a menu sheet on phones.
 * @uses button, sheet, smart-link, theme-toggle
 */
import { useState, type ReactNode } from "react"
import { NavLink } from "react-router-dom"
import { Menu } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { cn } from "@/lib/utils"
import { SmartLink, isInternal, type Action, type NavItem } from "./smart-link"
import { ThemeToggle } from "./theme-toggle"

export interface NavbarSimpleProps {
	brand: string
	/** Destinations a visitor chooses ("Shop", "About"), never internal page names. */
	links: NavItem[]
	/** Controls before the theme toggle, such as a cart sheet. */
	actions?: ReactNode
	/** One call to action at the right (navbar-with-cta). */
	cta?: Action
}

function NavbarLink({ item, onNavigate, mobile = false }: { item: NavItem; onNavigate?: () => void; mobile?: boolean }) {
	const base = mobile ? "rounded-md px-3 py-2.5 text-base font-medium" : "rounded-md px-3 py-2 text-sm font-medium"
	if (!isInternal(item.href)) {
		return (
			<SmartLink href={item.href} onClick={onNavigate} className={cn(base, "text-muted-foreground transition-colors hover:text-foreground")}>
				{item.label}
			</SmartLink>
		)
	}
	return (
		<NavLink
			to={item.href}
			end={item.href === "/"}
			onClick={onNavigate}
			className={({ isActive }) => cn(base, "transition-colors hover:text-foreground", isActive ? "text-foreground" : "text-muted-foreground")}
		>
			{item.label}
		</NavLink>
	)
}

export function NavbarSimple({ brand, links, actions, cta }: NavbarSimpleProps) {
	const [open, setOpen] = useState(false)
	const hasMenu = links.length > 0 || Boolean(cta)

	return (
		<header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur">
			<div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-6">
				<SmartLink href="/" className="text-sm font-semibold tracking-tight">
					{brand}
				</SmartLink>
				{links.length > 0 ? (
					<nav aria-label="Main" className="hidden items-center gap-1 md:flex">
						{links.map((item) => (
							<NavbarLink key={item.href} item={item} />
						))}
					</nav>
				) : null}
				<div className="ml-auto flex items-center gap-1">
					{actions}
					{cta ? (
						<Button asChild size="sm" variant={cta.variant ?? "default"} className="hidden md:inline-flex">
							<SmartLink href={cta.href}>{cta.label}</SmartLink>
						</Button>
					) : null}
					<ThemeToggle />
					{hasMenu ? (
						<Sheet open={open} onOpenChange={setOpen}>
							<SheetTrigger asChild>
								<Button variant="ghost" size="icon" className="md:hidden" aria-label="Open menu">
									<Menu aria-hidden="true" />
								</Button>
							</SheetTrigger>
							<SheetContent side="right" className="w-72" aria-describedby={undefined}>
								<SheetHeader>
									<SheetTitle>{brand}</SheetTitle>
								</SheetHeader>
								<nav aria-label="Main" className="flex flex-col gap-1 px-4">
									{links.map((item) => (
										<NavbarLink key={item.href} item={item} onNavigate={() => setOpen(false)} mobile />
									))}
								</nav>
								{cta ? (
									<div className="px-4">
										<Button asChild className="w-full">
											<SmartLink href={cta.href} onClick={() => setOpen(false)}>
												{cta.label}
											</SmartLink>
										</Button>
									</div>
								) : null}
							</SheetContent>
						</Sheet>
					) : null}
				</div>
			</div>
		</header>
	)
}
