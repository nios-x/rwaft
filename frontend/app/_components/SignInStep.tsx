"use client"

import { useState } from "react"
import { inAppBrowser } from "../../lib/inAppBrowser"
import type { AccountState } from "../../lib/useAccount"
import type { Theme } from "../../lib/useTheme"
import { GoogleButton } from "./Account"

export const SIGN_IN_STEP_ID = "sign-in-step"

interface SignInStepProps {
	auth: AccountState
	theme: Theme
	/**
	 * What signing in leads to: "start" sends the waiting request by itself,
	 * "resend" needs one more press (GitHub's window only opens from a click),
	 * and "account" is the header's plain sign-in.
	 */
	next: "start" | "resend" | "account"
	/** Credits the waiting request costs. */
	cost: number
	/** Opens rwaft with the same request in the box, for leaving an in-app browser. */
	resumeUrl: string
	onClose: () => void
}

/**
 * Sign-in, asked for once there is something to sign in for. It opens under
 * the prompt box, which stays on screen with the visitor's words in it.
 */
export function SignInStep({ auth, theme, next, cost, resumeUrl, onClose }: SignInStepProps) {
	const [copied, setCopied] = useState<"yes" | "failed" | null>(null)
	const { config } = auth
	if (!config?.googleClientId) return null

	// Only ever rendered after a click, so there is no server markup to disagree with.
	const app = inAppBrowser(navigator.userAgent)
	const weekly = config.weeklyTokens ?? 0

	const copy = async () => {
		try {
			await navigator.clipboard.writeText(resumeUrl)
			setCopied("yes")
		} catch {
			setCopied("failed")
		}
	}

	return (
		<section id={SIGN_IN_STEP_ID} className="signin-step" tabIndex={-1} aria-labelledby="signin-step-title">
			<h2 id="signin-step-title">{next === "account" ? "Sign in to rwaft" : "Sign in to start this build"}</h2>
			{app ? (
				<>
					<p>
						Google doesn&apos;t allow sign-in inside {app === "this app" ? "an app's built-in browser" : `${app}'s built-in browser`}. Copy
						this link and open it in Chrome or Safari{next === "account" ? "." : ". Your request comes with it."}
					</p>
					<button type="button" className="pill-btn pill-btn--ink" onClick={copy}>{copied === "yes" ? "Link copied" : "Copy link"}</button>
					{copied === "failed" && <input className="signin-link" readOnly value={resumeUrl} aria-label="Link to open in your browser" onFocus={(event) => event.currentTarget.select()} />}
				</>
			) : (
				<>
					<p>
						New here? You get <strong>{config.signupTokens} free credits</strong>
						{weekly > 0 && <>, topped back up to {weekly} every week</>}.
						{next !== "account" && cost > 0 && <> This build uses {cost}.</>}
						{next === "start" && <> It starts as soon as you&apos;re signed in.</>}
						{next === "resend" && <> Then press send again, and GitHub asks for access.</>}
					</p>
					<GoogleButton auth={auth} theme={theme} width={260} />
				</>
			)}
			<button type="button" className="text-btn" onClick={onClose}>Not now</button>
		</section>
	)
}
