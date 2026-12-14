/**
 * @category auth
 * @description A centred sign-in card: email and password with errors under each field, a forgotten-password link and a link to sign up.
 * @uses button, card, input, label, smart-link
 */
import { useState, type FormEvent } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SmartLink } from "./smart-link"

export interface AuthCardLoginProps {
	title?: string
	description?: string
	/** Runs with valid input. Throw an Error to show its message on the form. */
	onSubmit?: (values: { email: string; password: string }) => void | Promise<void>
	/** Shown after a successful submit when the page stays put. */
	successMessage?: string
	forgotHref?: string
	signupHref?: string
}

type Errors = { email?: string; password?: string; form?: string }

export function AuthCardLogin({ title = "Sign in", description, onSubmit, successMessage, forgotHref, signupHref }: AuthCardLoginProps) {
	const [errors, setErrors] = useState<Errors>({})
	const [status, setStatus] = useState<"idle" | "busy" | "done">("idle")

	const submit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault()
		const data = new FormData(event.currentTarget)
		const email = String(data.get("email") ?? "").trim()
		const password = String(data.get("password") ?? "")
		const next: Errors = {}
		if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) next.email = "Enter an email address like name@example.com."
		if (!password) next.password = "Enter your password."
		setErrors(next)
		if (next.email || next.password) return
		setStatus("busy")
		try {
			await onSubmit?.({ email, password })
			setStatus("done")
		} catch (error) {
			setErrors({ form: error instanceof Error ? error.message : "That didn't work. Try again." })
			setStatus("idle")
		}
	}

	return (
		<div className="flex min-h-[70dvh] items-center justify-center px-6 py-16">
			<Card className="w-full max-w-sm">
				<CardHeader>
					<CardTitle className="text-xl font-semibold tracking-tight">{title}</CardTitle>
					{description ? <CardDescription>{description}</CardDescription> : null}
				</CardHeader>
				<CardContent>
					<form onSubmit={submit} noValidate className="flex flex-col gap-4">
						<div className="flex flex-col gap-2">
							<Label htmlFor="login-email">Email</Label>
							<Input id="login-email" name="email" type="email" autoComplete="email" aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? "login-email-error" : undefined} />
							{errors.email ? <p id="login-email-error" className="text-sm text-destructive">{errors.email}</p> : null}
						</div>
						<div className="flex flex-col gap-2">
							<div className="flex items-center justify-between">
								<Label htmlFor="login-password">Password</Label>
								{forgotHref ? (
									<SmartLink href={forgotHref} className="text-sm text-muted-foreground underline-offset-4 hover:underline">
										Forgot password?
									</SmartLink>
								) : null}
							</div>
							<Input id="login-password" name="password" type="password" autoComplete="current-password" aria-invalid={Boolean(errors.password)} aria-describedby={errors.password ? "login-password-error" : undefined} />
							{errors.password ? <p id="login-password-error" className="text-sm text-destructive">{errors.password}</p> : null}
						</div>
						{errors.form ? <p role="alert" className="text-sm text-destructive">{errors.form}</p> : null}
						<Button type="submit" disabled={status === "busy"}>
							{status === "busy" ? "Signing in…" : "Sign in"}
						</Button>
						<p role="status" className="text-sm text-muted-foreground">
							{status === "done" && successMessage ? successMessage : ""}
						</p>
					</form>
				</CardContent>
				{signupHref ? (
					<CardFooter className="justify-center text-sm text-muted-foreground">
						No account?&nbsp;
						<SmartLink href={signupHref} className="text-foreground underline-offset-4 hover:underline">
							Sign up
						</SmartLink>
					</CardFooter>
				) : null}
			</Card>
		</div>
	)
}
