/**
 * @internal
 * @category internal
 * @description The cart every commerce page shares, kept across visits: useCart() gives the items and the ways to change them.
 * @uses commerce
 */
import { useSyncExternalStore } from "react"
import type { CartItem, Product } from "./commerce"

const KEY = "cart"
const listeners = new Set<() => void>()

function load(): CartItem[] {
	try {
		const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]")
		return Array.isArray(saved) ? (saved as CartItem[]).filter((item) => typeof item?.id === "string" && item.quantity > 0) : []
	} catch {
		return []
	}
}

let items: CartItem[] = typeof window === "undefined" ? [] : load()

function save(next: CartItem[]) {
	items = next
	try {
		// Icons are components: they stay in memory and are left out of storage.
		localStorage.setItem(KEY, JSON.stringify(next.map(({ icon: _icon, ...item }) => item)))
	} catch {
		// Storage blocked: the cart lasts for this visit.
	}
	for (const listener of listeners) listener()
}

export function addToCart(product: Product, quantity = 1, variant?: string) {
	const id = variant ? `${product.id}:${variant}` : product.id
	const existing = items.find((item) => item.id === id)
	save(existing
		? items.map((item) => (item.id === id ? { ...item, quantity: item.quantity + quantity } : item))
		: [...items, { id, name: product.name, price: product.price, quantity, image: product.image, icon: product.icon, variant }])
}

export const setCartQuantity = (id: string, quantity: number) => save(items.map((item) => (item.id === id ? { ...item, quantity: Math.max(1, quantity) } : item)))
export const removeFromCart = (id: string) => save(items.filter((item) => item.id !== id))
export const clearCart = () => save([])

const subscribe = (listener: () => void) => {
	listeners.add(listener)
	return () => listeners.delete(listener)
}

/** The shared cart: { items, add, setQuantity, remove, clear }. */
export function useCart() {
	const current = useSyncExternalStore(subscribe, () => items, () => items)
	return { items: current, add: addToCart, setQuantity: setCartQuantity, remove: removeFromCart, clear: clearCart }
}
