/**
 * @category commerce
 * @description A cart button with its item count that opens the cart in a side sheet: lines, quantities, subtotal and checkout.
 * @uses badge, button, commerce, item-image, separator, sheet, smart-link
 */
import { useState } from "react"
import { Minus, Plus, ShoppingBag, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { cartTotal, formatPrice, type CartItem } from "./commerce"
import { ItemImage } from "./item-image"
import { SmartLink } from "./smart-link"

export interface CartSheetProps {
	items: CartItem[]
	currency?: string
	onQuantityChange?: (id: string, quantity: number) => void
	onRemove?: (id: string) => void
	checkoutHref: string
}

export function CartSheet({ items, currency = "USD", onQuantityChange, onRemove, checkoutHref }: CartSheetProps) {
	const [open, setOpen] = useState(false)
	const count = items.reduce((sum, item) => sum + item.quantity, 0)

	return (
		<Sheet open={open} onOpenChange={setOpen}>
			<SheetTrigger asChild>
				<Button variant="ghost" size="icon" className="relative" aria-label={`Cart, ${count} item${count === 1 ? "" : "s"}`}>
					<ShoppingBag aria-hidden="true" />
					{count > 0 ? (
						<Badge className="absolute -top-1 -right-1 h-5 min-w-5 justify-center rounded-full px-1 font-mono text-xs tabular-nums">{count}</Badge>
					) : null}
				</Button>
			</SheetTrigger>
			<SheetContent className="flex w-full flex-col sm:max-w-md">
				<SheetHeader>
					<SheetTitle>Your cart</SheetTitle>
					<SheetDescription>{count === 0 ? "Nothing in it yet." : `${count} item${count === 1 ? "" : "s"}`}</SheetDescription>
				</SheetHeader>
				<ul className="flex flex-1 flex-col gap-4 overflow-y-auto px-4">
					{items.map((item) => (
						<li key={item.id} className="flex gap-3">
							<ItemImage src={item.image} alt={item.name} icon={item.icon} className="w-16 shrink-0" />
							<div className="flex min-w-0 flex-1 flex-col gap-1">
								<div className="flex items-start justify-between gap-2">
									<p className="truncate text-sm font-medium">{item.name}</p>
									<p className="shrink-0 font-mono text-sm tabular-nums">{formatPrice(item.price * item.quantity, currency)}</p>
								</div>
								{item.variant ? <p className="text-xs text-muted-foreground">{item.variant}</p> : null}
								<div className="mt-auto flex items-center gap-1">
									<Button variant="outline" size="icon" className="size-7" onClick={() => onQuantityChange?.(item.id, Math.max(1, item.quantity - 1))} aria-label={`One fewer ${item.name}`}>
										<Minus aria-hidden="true" />
									</Button>
									<span className="w-7 text-center font-mono text-sm tabular-nums">{item.quantity}</span>
									<Button variant="outline" size="icon" className="size-7" onClick={() => onQuantityChange?.(item.id, item.quantity + 1)} aria-label={`One more ${item.name}`}>
										<Plus aria-hidden="true" />
									</Button>
									<Button variant="ghost" size="icon" className="ml-auto size-7" onClick={() => onRemove?.(item.id)} aria-label={`Remove ${item.name}`}>
										<X aria-hidden="true" />
									</Button>
								</div>
							</div>
						</li>
					))}
				</ul>
				<SheetFooter className="gap-3">
					<Separator />
					<div className="flex items-center justify-between text-sm">
						<span className="text-muted-foreground">Subtotal</span>
						<span className="font-mono font-medium tabular-nums">{formatPrice(cartTotal(items), currency)}</span>
					</div>
					{count > 0 ? (
						<Button asChild>
							<SmartLink href={checkoutHref} onClick={() => setOpen(false)}>
								Check out
							</SmartLink>
						</Button>
					) : (
						<Button disabled>Check out</Button>
					)}
				</SheetFooter>
			</SheetContent>
		</Sheet>
	)
}
