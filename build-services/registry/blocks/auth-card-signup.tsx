/**
 * @category auth
 * @description A centred sign-up card: name, email and password with errors under each field, and a link to sign in.
 * @uses button, card, input, label, smart-link
 */
import { useState, type FormEvent } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SmartLink } from "./smart-link"

export interface AuthCardSignupProps {
	title?: string
	description?: string
	/** Runs with valid input. Throw an Error to show its message on the form. */
	onSubmit?: (values: { name: string; email: string; password: string }) => void | Promise<void>
	successMessage?: string
	loginHref?: string
	/** Small print under the button: terms, what happens next. */
	note?: string
}

type Errors = { name?: string; email?: string; password?: string; form?: string }

export function AuthCardSignup({ title = "Create an account", description, onSubmit, successMessage, loginHref, note }: AuthCardSignupProps) {
	const [errors, setErrors] = useState<Errors>({})
	const [status, setStatus] = useState<"idle" | "busy" | "done">("idle")

	const submit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault()
		const data = new FormData(event.currentTarget)
		const name = String(data.get("name") ?? "").trim()
		const email = String(data.get("email") ?? "").trim()
		const password = String(data.get("password") ?? "")
		const next: Errors = {}
		if (name.length < 2) next.name = "Enter your name."
		if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) next.email = "Enter an email address like name@example.com."
		if (password.length < 8) next.password = "Use at least 8 characters."
		setErrors(next)
		if (next.name || next.email || next.password) return
		setStatus("busy")
		try {
			await onSubmit?.({ name, email, password })
			setStatus("done")
		} catch (error) {
			setErrors({ form: error instanceof Error ? error.message : "That didn't work. Try again." })
			setStatus("idle")
		}
	}

	const field = (id: "name" | "email" | "password", label: string, type: string, autoComplete: string) => (
		<div className="flex flex-col gap-2">
			<Label htmlFor={`signup-${id}`}>{label}</Label>
			<Input id={`signup-${id}`} name={id} type={type} autoComplete={autoComplete} aria-invalid={Boolean(errors[id])} aria-describedby={errors[id] ? `signup-${id}-error` : undefined} />
			{errors[id] ? <p id={`signup-${id}-error`} className="text-sm text-destructive">{errors[id]}</p> : null}
		</div>
	)

	return (
		<div className="flex min-h-[70dvh] items-center justify-center px-6 py-16">
			<Card className="w-full max-w-sm">
				<CardHeader>
					<CardTitle className="text-xl font-semibold tracking-tight">{title}</CardTitle>
					{description ? <CardDescription>{description}</CardDescription> : null}
				</CardHeader>
				<CardContent>
					<form onSubmit={submit} noValidate className="flex flex-col gap-4">
						{field("name", "Name", "text", "name")}
						{field("email", "Email", "email", "email")}
						{field("password", "Password", "password", "new-password")}
						{errors.form ? <p role="alert" className="text-sm text-destructive">{errors.form}</p> : null}
						<Button type="submit" disabled={status === "busy"}>
							{status === "busy" ? "Creating account…" : "Create account"}
						</Button>
						{note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
						<p role="status" className="text-sm text-muted-foreground">
							{status === "done" && successMessage ? successMessage : ""}
						</p>
					</form>
				</CardContent>
				{loginHref ? (
					<CardFooter className="justify-center text-sm text-muted-foreground">
						Have an account?&nbsp;
						<SmartLink href={loginHref} className="text-foreground underline-offset-4 hover:underline">
							Sign in
						</SmartLink>
					</CardFooter>
				) : null}
			</Card>
		</div>
	)
}
