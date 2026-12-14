/**
 * @internal
 * @category internal
 * @description A product, article or person picture at a fixed aspect ratio. Without a src it is a muted box with the item's icon, never a random photo.
 */
import { ImageIcon, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

const RATIOS = {
	square: "aspect-square",
	"4/3": "aspect-[4/3]",
	video: "aspect-video",
} as const

export interface ItemImageProps {
	/** photo("the item's name"), which is undefined when no matching photo was found. */
	src?: string
	/** What the picture shows: "Stoneware teapot in sage glaze". */
	alt: string
	/** The fallback's icon, for the item's category (Lamp, Armchair, CupSoda). */
	icon?: LucideIcon
	ratio?: keyof typeof RATIOS
	/** The first large image of a page loads eagerly; the rest lazily. */
	eager?: boolean
	className?: string
}

export function ItemImage({ src, alt, icon: Icon = ImageIcon, ratio = "square", eager = false, className }: ItemImageProps) {
	const frame = cn("overflow-hidden rounded-lg border bg-muted", RATIOS[ratio], className)
	if (!src) {
		return (
			<div className={cn(frame, "flex items-center justify-center")} role="img" aria-label={alt}>
				<Icon className="size-6 text-muted-foreground" aria-hidden="true" />
			</div>
		)
	}
	return (
		<div className={frame}>
			<img src={src} alt={alt} loading={eager ? "eager" : "lazy"} decoding="async" className="size-full object-cover" />
		</div>
	)
}
