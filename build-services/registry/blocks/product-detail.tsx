/**
 * @category commerce
 * @description A product page: pictures, name, price, option choices, quantity, the add-to-cart button and the details.
 * @uses button, commerce, item-image, separator
 */
import { useState } from "react"
import { Minus, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { cn } from "@/lib/utils"
import { formatPrice, type Product } from "./commerce"
import { ItemImage } from "./item-image"

export interface ProductOption {
	name: string
	values: string[]
}

export interface ProductDetailProps {
	product: Product & { images?: (string | undefined)[]; details?: string[]; options?: ProductOption[] }
	currency?: string
	onAdd?: (product: Product, choice: Record<string, string>, quantity: number) => void
}

export function ProductDetail({ product, currency = "USD", onAdd }: ProductDetailProps) {
	const pictures = product.images?.length ? product.images : [product.image]
	const [picture, setPicture] = useState(0)
	const [choice, setChoice] = useState<Record<string, string>>(() =>
		Object.fromEntries((product.options ?? []).map((option) => [option.name, option.values[0] ?? ""]))
	)
	const [quantity, setQuantity] = useState(1)
	const [added, setAdded] = useState(false)

	const add = () => {
		onAdd?.(product, choice, quantity)
		setAdded(true)
	}

	return (
		<section className="py-12 md:py-16">
			<div className="mx-auto grid max-w-6xl gap-10 px-6 lg:grid-cols-2">
				<div className="flex flex-col gap-3">
					<ItemImage src={pictures[picture]} alt={product.name} icon={product.icon} ratio="square" eager />
					{pictures.length > 1 ? (
						<div className="grid grid-cols-4 gap-3">
							{pictures.map((src, index) => (
								<button
									key={index}
									type="button"
									onClick={() => setPicture(index)}
									aria-label={`Picture ${index + 1} of ${product.name}`}
									aria-pressed={picture === index}
									className={cn("rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none", picture === index && "ring-2 ring-foreground/30")}
								>
									<ItemImage src={src} alt="" icon={product.icon} ratio="square" />
								</button>
							))}
						</div>
					) : null}
				</div>
				<div className="flex flex-col gap-6">
					<div className="flex flex-col gap-2">
						{product.category ? <p className="text-sm text-muted-foreground">{product.category}</p> : null}
						<h1 className="text-3xl font-semibold tracking-tight text-balance">{product.name}</h1>
						<p className="font-mono text-xl tabular-nums">{formatPrice(product.price, currency)}</p>
					</div>
					{product.description ? <p className="text-base text-pretty text-muted-foreground">{product.description}</p> : null}
					{(product.options ?? []).map((option) => (
						<fieldset key={option.name} className="flex flex-col gap-2">
							<legend className="mb-2 text-sm font-medium">{option.name}</legend>
							<div className="flex flex-wrap gap-2">
								{option.values.map((value) => (
									<Button
										key={value}
										type="button"
										size="sm"
										variant={choice[option.name] === value ? "default" : "outline"}
										aria-pressed={choice[option.name] === value}
										onClick={() => setChoice((current) => ({ ...current, [option.name]: value }))}
									>
										{value}
									</Button>
								))}
							</div>
						</fieldset>
					))}
					<div className="flex flex-wrap items-center gap-3">
						<div className="flex items-center rounded-md border">
							<Button type="button" variant="ghost" size="icon" onClick={() => setQuantity((value) => Math.max(1, value - 1))} aria-label="One fewer">
								<Minus aria-hidden="true" />
							</Button>
							<span className="w-8 text-center font-mono text-sm tabular-nums" aria-live="polite">
								{quantity}
							</span>
							<Button type="button" variant="ghost" size="icon" onClick={() => setQuantity((value) => Math.min(99, value + 1))} aria-label="One more">
								<Plus aria-hidden="true" />
							</Button>
						</div>
						<Button size="lg" onClick={add}>
							Add to cart
						</Button>
						<p role="status" className="text-sm text-muted-foreground">
							{added ? "Added to your cart." : ""}
						</p>
					</div>
					{product.details?.length ? (
						<>
							<Separator />
							<ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-muted-foreground">
								{product.details.map((detail) => (
									<li key={detail}>{detail}</li>
								))}
							</ul>
						</>
					) : null}
				</div>
			</div>
		</section>
	)
}
