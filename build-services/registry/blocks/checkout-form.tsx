/**
 * @category commerce
 * @description Checkout: contact and delivery details with errors under each field, a delivery choice and the order summary. Takes no card details.
 * @uses button, card, commerce, input, label, radio-group, separator
 */
import { useState, type FormEvent } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Separator } from "@/components/ui/separator"
import { cartTotal, formatPrice, type CartItem } from "./commerce"

export interface DeliveryOption {
	id: string
	label: string
	/** "2–3 working days". */
	detail: string
	price: number
}

export interface CheckoutValues {
	email: string
	name: string
	address: string
	city: string
	postcode: string
	delivery: string
}

export interface CheckoutFormProps {
	items: CartItem[]
	currency?: string
	delivery: DeliveryOption[]
	onPlaceOrder?: (values: CheckoutValues) => void
	/** Shown in place of the form once the order is placed. */
	confirmation?: string
}

type AddressField = Exclude<keyof CheckoutValues, "delivery">

const FIELDS: { name: AddressField; label: string; type?: string; autoComplete: string; wide?: boolean }[] = [
	{ name: "email", label: "Email", type: "email", autoComplete: "email", wide: true },
	{ name: "name", label: "Full name", autoComplete: "name", wide: true },
	{ name: "address", label: "Street address", autoComplete: "street-address", wide: true },
	{ name: "city", label: "City", autoComplete: "address-level2" },
	{ name: "postcode", label: "Postcode", autoComplete: "postal-code" },
]

export function CheckoutForm({ items, currency = "USD", delivery, onPlaceOrder, confirmation = "Thanks, your order is placed. A confirmation is on its way to your inbox." }: CheckoutFormProps) {
	const [method, setMethod] = useState(delivery[0]?.id ?? "")
	const [errors, setErrors] = useState<Partial<Record<AddressField, string>>>({})
	const [placed, setPlaced] = useState(false)
	const shipping = delivery.find((option) => option.id === method)?.price ?? 0
	const subtotal = cartTotal(items)

	const submit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault()
		const data = new FormData(event.currentTarget)
		const read = (name: AddressField) => String(data.get(name) ?? "").trim()
		const values: CheckoutValues = { email: read("email"), name: read("name"), address: read("address"), city: read("city"), postcode: read("postcode"), delivery: method }
		const next: Partial<Record<AddressField, string>> = {}
		for (const field of FIELDS) if (!values[field.name]) next[field.name] = `Enter your ${field.label.toLowerCase()}.`
		if (values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) next.email = "Enter an email address like name@example.com."
		setErrors(next)
		if (Object.keys(next).length > 0) return
		onPlaceOrder?.(values)
		setPlaced(true)
	}

	if (placed) {
		return (
			<Card className="mx-auto max-w-xl">
				<CardHeader>
					<CardTitle className="text-xl font-semibold tracking-tight">Order placed</CardTitle>
				</CardHeader>
				<CardContent>
					<p role="status" className="text-base text-muted-foreground">
						{confirmation}
					</p>
				</CardContent>
			</Card>
		)
	}

	return (
		<form onSubmit={submit} noValidate className="grid gap-8 lg:grid-cols-[3fr_2fr]">
			<div className="flex flex-col gap-6">
				<Card>
					<CardHeader>
						<CardTitle className="text-base font-medium">Contact and delivery address</CardTitle>
					</CardHeader>
					<CardContent className="grid gap-4 sm:grid-cols-2">
						{FIELDS.map((field) => (
							<div key={field.name} className={field.wide ? "flex flex-col gap-2 sm:col-span-2" : "flex flex-col gap-2"}>
								<Label htmlFor={`checkout-${field.name}`}>{field.label}</Label>
								<Input
									id={`checkout-${field.name}`}
									name={field.name}
									type={field.type ?? "text"}
									autoComplete={field.autoComplete}
									aria-invalid={Boolean(errors[field.name])}
									aria-describedby={errors[field.name] ? `checkout-${field.name}-error` : undefined}
								/>
								{errors[field.name] ? (
									<p id={`checkout-${field.name}-error`} className="text-sm text-destructive">
										{errors[field.name]}
									</p>
								) : null}
							</div>
						))}
					</CardContent>
				</Card>
				<Card>
					<CardHeader>
						<CardTitle className="text-base font-medium">Delivery</CardTitle>
					</CardHeader>
					<CardContent>
						<RadioGroup value={method} onValueChange={setMethod} className="gap-3">
							{delivery.map((option) => (
								<Label key={option.id} htmlFor={`delivery-${option.id}`} className="flex cursor-pointer items-center gap-3 rounded-lg border p-4 font-normal">
									<RadioGroupItem id={`delivery-${option.id}`} value={option.id} />
									<span className="flex flex-1 flex-col gap-0.5">
										<span className="text-sm font-medium">{option.label}</span>
										<span className="text-sm text-muted-foreground">{option.detail}</span>
									</span>
									<span className="font-mono text-sm tabular-nums">{option.price === 0 ? "Free" : formatPrice(option.price, currency)}</span>
								</Label>
							))}
						</RadioGroup>
					</CardContent>
				</Card>
			</div>
			<Card className="h-fit">
				<CardHeader>
					<CardTitle className="text-base font-medium">Order summary</CardTitle>
				</CardHeader>
				<CardContent className="flex flex-col gap-4">
					<ul className="flex flex-col gap-3">
						{items.map((item) => (
							<li key={item.id} className="flex justify-between gap-3 text-sm">
								<span className="min-w-0 truncate">
									{item.name} <span className="text-muted-foreground">× {item.quantity}</span>
								</span>
								<span className="font-mono tabular-nums">{formatPrice(item.price * item.quantity, currency)}</span>
							</li>
						))}
					</ul>
					<Separator />
					<dl className="flex flex-col gap-2 text-sm">
						<div className="flex justify-between">
							<dt className="text-muted-foreground">Subtotal</dt>
							<dd className="font-mono tabular-nums">{formatPrice(subtotal, currency)}</dd>
						</div>
						<div className="flex justify-between">
							<dt className="text-muted-foreground">Delivery</dt>
							<dd className="font-mono tabular-nums">{shipping === 0 ? "Free" : formatPrice(shipping, currency)}</dd>
						</div>
						<div className="flex justify-between font-medium">
							<dt>Total</dt>
							<dd className="font-mono tabular-nums">{formatPrice(subtotal + shipping, currency)}</dd>
						</div>
					</dl>
					<Button type="submit" size="lg" disabled={items.length === 0}>
						Place order
					</Button>
					<p className="text-xs text-muted-foreground">You pay on delivery; nothing is charged online.</p>
				</CardContent>
			</Card>
		</form>
	)
}
