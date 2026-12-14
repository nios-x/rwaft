/**
 * @category commerce
 * @description One product: its picture (or the category icon), name, category, price and an add-to-cart button.
 * @uses badge, button, commerce, item-image, smart-link
 */
import { Plus } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { formatPrice, type Product } from "./commerce"
import { ItemImage } from "./item-image"
import { SmartLink } from "./smart-link"

export interface ProductCardProps {
	product: Product
	currency?: string
	onAdd?: (product: Product) => void
	addLabel?: string
	className?: string
}

export function ProductCard({ product, currency = "USD", onAdd, addLabel = "Add to cart", className }: ProductCardProps) {
	const image = <ItemImage src={product.image} alt={product.name} icon={product.icon} ratio="square" />
	return (
		<article className={cn("flex flex-col gap-3", className)}>
			<div className="relative">
				{product.href ? (
					<SmartLink href={product.href} aria-label={product.name} className="block rounded-lg">
						{image}
					</SmartLink>
				) : (
					image
				)}
				{product.badge ? (
					<Badge variant="secondary" className="absolute top-2 left-2">
						{product.badge}
					</Badge>
				) : null}
			</div>
			<div className="flex items-start justify-between gap-3">
				<div className="flex min-w-0 flex-col gap-0.5">
					<h3 className="truncate text-base font-medium">
						{product.href ? (
							<SmartLink href={product.href} className="hover:underline hover:underline-offset-4">
								{product.name}
							</SmartLink>
						) : (
							product.name
						)}
					</h3>
					{product.category ? <p className="text-sm text-muted-foreground">{product.category}</p> : null}
				</div>
				<p className="shrink-0 font-mono text-sm tabular-nums">{formatPrice(product.price, currency)}</p>
			</div>
			{onAdd ? (
				<Button variant="outline" size="sm" onClick={() => onAdd(product)} aria-label={`${addLabel}: ${product.name}`}>
					<Plus aria-hidden="true" />
					{addLabel}
				</Button>
			) : null}
		</article>
	)
}
