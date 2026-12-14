/**
 * @category commerce
 * @description A shop grid of product cards with category filters above it.
 * @uses button, commerce, product-card, section
 */
import { useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { Product } from "./commerce"
import { ProductCard } from "./product-card"
import { SectionHeading } from "./section"

export interface ProductGridProps {
	title?: string
	description?: string
	products: Product[]
	currency?: string
	onAdd?: (product: Product) => void
	/** Filter buttons from the products' categories. */
	filters?: boolean
	columns?: 3 | 4
	id?: string
}

export function ProductGrid({ title, description, products, currency, onAdd, filters = true, columns = 4, id }: ProductGridProps) {
	const categories = useMemo(
		() => [...new Set(products.map((product) => product.category).filter((category): category is string => Boolean(category)))],
		[products]
	)
	const [category, setCategory] = useState<string | null>(null)
	const shown = category ? products.filter((product) => product.category === category) : products

	return (
		<section id={id} className="py-16 md:py-20">
			<div className="mx-auto flex max-w-6xl flex-col gap-8 px-6">
				{title ? <SectionHeading title={title} description={description} /> : null}
				{filters && categories.length > 1 ? (
					<div className="flex flex-wrap gap-2" role="group" aria-label="Filter by category">
						<Button size="sm" variant={category === null ? "secondary" : "ghost"} aria-pressed={category === null} onClick={() => setCategory(null)}>
							All
						</Button>
						{categories.map((name) => (
							<Button key={name} size="sm" variant={category === name ? "secondary" : "ghost"} aria-pressed={category === name} onClick={() => setCategory(name)}>
								{name}
							</Button>
						))}
					</div>
				) : null}
				<div className={cn("grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-3", columns === 4 && "lg:grid-cols-4")}>
					{shown.map((product) => (
						<ProductCard key={product.id} product={product} currency={currency} onAdd={onAdd} />
					))}
				</div>
			</div>
		</section>
	)
}
