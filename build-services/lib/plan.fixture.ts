import type { AppPlan } from "./plan.ts"

/** A fixed plan for tests: what planApp returns for a small two-page site, without a model call. */
export function testPlan(mode: "light" | "dark" = "light"): AppPlan {
	return {
		name: "Juniper Studio",
		tagline: "Yoga classes in the old mill",
		kind: "website",
		layout: "site",
		pages: [
			{ name: "Home", component: "Home", path: "/", purpose: "Introduce the studio", sections: ["Hero", "Classes"] },
			{ name: "Book", component: "Book", path: "/book", purpose: "Book a class", sections: ["Calendar", "Confirm"] },
		],
		design: {
			mood: "calm, earthy",
			mode,
			palette: {
				background: "#fafaf9", foreground: "#1c1917",
				card: "#ffffff", cardForeground: "#1c1917",
				primary: "#3f6212", primaryForeground: "#ffffff",
				secondary: "#f5f5f4", secondaryForeground: "#292524",
				muted: "#f5f5f4", mutedForeground: "#57534e",
				accent: "#fde68a", accentForeground: "#422006",
				border: "#e7e5e4", ring: "#3f6212",
			},
			fonts: { heading: "Fraunces", body: "Inter" },
			radius: "md",
		},
		notes: "",
	}
}
