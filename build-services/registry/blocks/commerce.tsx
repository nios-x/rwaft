/**
 * @internal
 * @category internal
 * @description The product and cart shapes the commerce blocks share, and price formatting.
 */
import type { LucideIcon } from "lucide-react"

export interface Product {
	id: string
	name: string
	/** In the currency's main unit: 24.5 is $24.50. */
	price: number
	category?: string
	description?: string
	/** photo("the product's name"); undefined shows the muted icon. */
	image?: string
	/** The category's icon for the image fallback: Lamp, Armchair, CupSoda. */
	icon?: LucideIcon
	/** The product's own page, e.g. "/shop/oak-stool". */
	href?: string
	/** A fact, not a claim: "New", "Last 3". */
	badge?: string
}

export interface CartItem {
	id: string
	name: string
	price: number
	quantity: number
	image?: string
	icon?: LucideIcon
	/** The chosen options: "Sage, Large". */
	variant?: string
}

export function formatPrice(value: number, currency = "USD") {
	try {
		return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(value)
	} catch {
		return value.toFixed(2)
	}
}

export const cartTotal = (items: CartItem[]) => items.reduce((sum, item) => sum + item.price * item.quantity, 0)
