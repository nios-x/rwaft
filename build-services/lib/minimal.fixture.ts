import { CUSTOM } from "./minimal-site.ts"

/** What a planner might answer for a home-goods store. */
export const STORE_ANSWER = {
	name: "Kiln & Co",
	tagline: "Stoneware thrown in Leith",
	kind: "website",
	layout: "site",
	navbar: "navbar-with-cta",
	cta: { label: "Visit the studio", path: "/visit" },
	currency: "GBP",
	pages: [
		{ name: "Home", nav: "Home", path: "/", purpose: "Show this week's pots", blocks: [
			{ block: "hero-split-preview", content: "The teapot of the week, with its price" },
			{ block: "hero-centered", content: "A second hero, which must go" },
			{ block: "product-grid", content: "Eight pieces: teapots, cups, bowls" },
			{ block: "product-grid", content: "The same block twice in a row" },
			{ block: "navbar-simple", content: "Layout blocks never sit in a page" },
			{ block: "made-up-block", content: "Unknown names are dropped" },
			{ block: "faq", content: "Shipping, returns and glazes" },
		] },
		{ name: "Teapot", nav: "Product Detail", path: "/shop/teapot", purpose: "One product", blocks: [{ block: "product-detail", content: "The sage teapot" }] },
		{ name: "Checkout", nav: null, path: "/checkout", purpose: "Pay", blocks: [{ block: "checkout-form", content: "Delivery in the UK" }] },
		{ name: "Visit", nav: "Visit", path: "/visit", purpose: "Opening hours", blocks: [{ block: CUSTOM, content: "Opening hours and a map link" }] },
	],
	design: { mode: "light", brand: { hue: 25, use: "accent" }, density: "comfortable" },
	notes: "Products have id, name, price, category.",
}
