/**
 * @category navigation
 * @description navbar-simple with one call-to-action button at the right: "Book a table", "Start free", "Play now".
 * @uses navbar-simple, smart-link
 */
import { NavbarSimple, type NavbarSimpleProps } from "./navbar-simple"
import type { Action } from "./smart-link"

export interface NavbarWithCtaProps extends Omit<NavbarSimpleProps, "cta"> {
	cta: Action
}

export function NavbarWithCta(props: NavbarWithCtaProps) {
	return <NavbarSimple {...props} />
}
