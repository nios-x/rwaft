/**
 * @category app
 * @description Settings in titled cards: text fields, switches and selects, saved with one button that confirms it saved.
 * @uses button, card, input, label, select, switch, textarea
 */
import { useState, type FormEvent } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"

interface FieldBase {
	/** The key in the saved values. */
	name: string
	label: string
	description?: string
}

export type SettingsField =
	| (FieldBase & { type: "text" | "email" | "number"; placeholder?: string; defaultValue?: string })
	| (FieldBase & { type: "textarea"; placeholder?: string; defaultValue?: string })
	| (FieldBase & { type: "switch"; defaultChecked?: boolean })
	| (FieldBase & { type: "select"; options: { label: string; value: string }[]; defaultValue?: string })

export interface SettingsSection {
	title: string
	description?: string
	fields: SettingsField[]
}

export interface SettingsFormProps {
	sections: SettingsSection[]
	submitLabel?: string
	/** Called with every field's value when the form is saved. */
	onSave?: (values: Record<string, string | boolean>) => void
}

function initialValues(sections: SettingsSection[]) {
	const values: Record<string, string | boolean> = {}
	for (const field of sections.flatMap((section) => section.fields)) {
		values[field.name] = field.type === "switch" ? field.defaultChecked ?? false : field.defaultValue ?? ""
	}
	return values
}

export function SettingsForm({ sections, submitLabel = "Save changes", onSave }: SettingsFormProps) {
	const [values, setValues] = useState(() => initialValues(sections))
	const [saved, setSaved] = useState(false)
	const set = (name: string, value: string | boolean) => {
		setValues((current) => ({ ...current, [name]: value }))
		setSaved(false)
	}
	const submit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault()
		onSave?.(values)
		setSaved(true)
	}

	return (
		<form onSubmit={submit} className="flex flex-col gap-6">
			{sections.map((section) => (
				<Card key={section.title}>
					<CardHeader>
						<CardTitle className="text-base font-medium">{section.title}</CardTitle>
						{section.description ? <CardDescription>{section.description}</CardDescription> : null}
					</CardHeader>
					<CardContent className="flex flex-col gap-5">
						{section.fields.map((field) => {
							const id = `setting-${field.name}`
							const hint = field.description ? <p id={`${id}-hint`} className="text-sm text-muted-foreground">{field.description}</p> : null
							if (field.type === "switch") {
								return (
									<div key={field.name} className="flex items-start justify-between gap-4">
										<div className="flex flex-col gap-1">
											<Label htmlFor={id}>{field.label}</Label>
											{hint}
										</div>
										<Switch id={id} checked={Boolean(values[field.name])} onCheckedChange={(checked) => set(field.name, checked)} aria-describedby={hint ? `${id}-hint` : undefined} />
									</div>
								)
							}
							return (
								<div key={field.name} className="flex flex-col gap-2">
									<Label htmlFor={id}>{field.label}</Label>
									{field.type === "select" ? (
										<Select value={String(values[field.name] ?? "")} onValueChange={(value) => set(field.name, value)}>
											<SelectTrigger id={id} className="w-full sm:w-72">
												<SelectValue placeholder="Choose…" />
											</SelectTrigger>
											<SelectContent>
												{field.options.map((option) => (
													<SelectItem key={option.value} value={option.value}>
														{option.label}
													</SelectItem>
												))}
											</SelectContent>
										</Select>
									) : field.type === "textarea" ? (
										<Textarea id={id} value={String(values[field.name] ?? "")} placeholder={field.placeholder} onChange={(event) => set(field.name, event.target.value)} />
									) : (
										<Input id={id} type={field.type} value={String(values[field.name] ?? "")} placeholder={field.placeholder} onChange={(event) => set(field.name, event.target.value)} className="sm:max-w-md" />
									)}
									{hint}
								</div>
							)
						})}
					</CardContent>
				</Card>
			))}
			<div className="flex items-center gap-3">
				<Button type="submit">{submitLabel}</Button>
				<p role="status" className="text-sm text-muted-foreground">
					{saved ? "Saved." : ""}
				</p>
			</div>
		</form>
	)
}
