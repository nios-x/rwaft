/**
 * The app whose built-in browser this page is open in, or null in a real one.
 *
 * Google refuses sign-in inside embedded web views ("disallowed_useragent"),
 * so a visitor who taps a rwaft link in one of these apps can't get past the
 * Google button. Knowing it's one of them lets the page say so, and hand over
 * a link to open elsewhere, instead of leaving them on Google's error page.
 */
const APPS: Array<[pattern: RegExp, name: string]> = [
	[/Instagram/i, "Instagram"],
	[/FBAN|FBAV|FB_IAB/, "Facebook"],
	[/LinkedInApp/i, "LinkedIn"],
	[/musical_ly|BytedanceWebview|TikTok/i, "TikTok"],
	[/Snapchat/i, "Snapchat"],
	[/Pinterest\//i, "Pinterest"],
	[/Twitter for|TwitterAndroid/i, "X"],
	// Any other Android app's web view marks itself with "; wv)".
	[/; wv\)/, "this app"],
]

export const inAppBrowser = (userAgent: string): string | null =>
	APPS.find(([pattern]) => pattern.test(userAgent))?.[1] ?? null
