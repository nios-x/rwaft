/**
 * @category app
 * @description The app shell: a collapsible sidebar of destinations with the page beside it, a top bar with the sidebar toggle and the theme toggle.
 * @uses separator, sidebar, theme-toggle
 */
import type { LucideIcon } from "lucide-react"
import type { ReactNode } from "react"
import { Link, useLocation } from "react-router-dom"
import { Separator } from "@/components/ui/separator"
import {
	Sidebar,
	SidebarContent,
	SidebarFooter,
	SidebarGroup,
	SidebarGroupContent,
	SidebarGroupLabel,
	SidebarHeader,
	SidebarInset,
	SidebarMenu,
	SidebarMenuBadge,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarProvider,
	SidebarRail,
	SidebarTrigger,
} from "@/components/ui/sidebar"
import { ThemeToggle } from "./theme-toggle"

export interface AppNavItem {
	label: string
	href: string
	icon?: LucideIcon
	/** A live count from the app's state, such as open tasks. */
	badge?: string | number
}

export interface AppSidebarProps {
	brand: string
	nav: AppNavItem[]
	/** More labelled groups under the main one. */
	groups?: { label: string; items: AppNavItem[] }[]
	/** Under the menu: the signed-in user, a plan, a help link. */
	footer?: ReactNode
	children: ReactNode
}

function NavItems({ items, pathname }: { items: AppNavItem[]; pathname: string }) {
	return (
		<SidebarMenu>
			{items.map((item) => {
				const Icon = item.icon
				const active = item.href === "/" ? pathname === "/" : pathname === item.href || pathname.startsWith(`${item.href}/`)
				return (
					<SidebarMenuItem key={item.href}>
						<SidebarMenuButton asChild isActive={active} tooltip={item.label}>
							<Link to={item.href}>
								{Icon ? <Icon aria-hidden="true" /> : null}
								<span>{item.label}</span>
							</Link>
						</SidebarMenuButton>
						{item.badge !== undefined ? <SidebarMenuBadge className="font-mono tabular-nums">{item.badge}</SidebarMenuBadge> : null}
					</SidebarMenuItem>
				)
			})}
		</SidebarMenu>
	)
}

export function AppSidebar({ brand, nav, groups = [], footer, children }: AppSidebarProps) {
	const { pathname } = useLocation()
	const current = [...nav, ...groups.flatMap((group) => group.items)].find((item) =>
		item.href === "/" ? pathname === "/" : pathname === item.href || pathname.startsWith(`${item.href}/`)
	)

	return (
		<SidebarProvider>
			<Sidebar collapsible="icon">
				<SidebarHeader>
					<SidebarMenu>
						<SidebarMenuItem>
							<SidebarMenuButton asChild size="lg">
								<Link to="/">
									<span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-sm font-semibold text-primary-foreground" aria-hidden="true">
										{brand.charAt(0).toUpperCase()}
									</span>
									<span className="truncate font-semibold tracking-tight">{brand}</span>
								</Link>
							</SidebarMenuButton>
						</SidebarMenuItem>
					</SidebarMenu>
				</SidebarHeader>
				<SidebarContent>
					<SidebarGroup>
						<SidebarGroupContent>
							<NavItems items={nav} pathname={pathname} />
						</SidebarGroupContent>
					</SidebarGroup>
					{groups.map((group) => (
						<SidebarGroup key={group.label}>
							<SidebarGroupLabel>{group.label}</SidebarGroupLabel>
							<SidebarGroupContent>
								<NavItems items={group.items} pathname={pathname} />
							</SidebarGroupContent>
						</SidebarGroup>
					))}
				</SidebarContent>
				{footer ? <SidebarFooter>{footer}</SidebarFooter> : null}
				<SidebarRail />
			</Sidebar>
			<SidebarInset>
				<header className="sticky top-0 z-10 flex h-12 shrink-0 items-center gap-2 border-b bg-background px-4">
					<SidebarTrigger className="-ml-1" />
					<Separator orientation="vertical" className="mr-1 data-[orientation=vertical]:h-4" />
					<span className="truncate text-sm font-medium">{current?.label ?? brand}</span>
					<div className="ml-auto">
						<ThemeToggle />
					</div>
				</header>
				<div className="mx-auto w-full max-w-screen-xl flex-1 p-4 md:p-6">{children}</div>
			</SidebarInset>
		</SidebarProvider>
	)
}
