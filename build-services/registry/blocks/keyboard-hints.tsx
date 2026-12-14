/**
 * @category interactive
 * @description The keys a game or tool listens to, as keyboard chips with what each does.
 * @uses kbd
 */
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import { cn } from "@/lib/utils"

export interface KeyHint {
	/** ["←", "→"] or ["Space"]. */
	keys: string[]
	label: string
}

export function KeyboardHints({ hints, className }: { hints: KeyHint[]; className?: string }) {
	return (
		<ul className={cn("flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm text-muted-foreground", className)} aria-label="Keyboard controls">
			{hints.map((hint) => (
				<li key={hint.label} className="flex items-center gap-2">
					<KbdGroup>
						{hint.keys.map((key) => (
							<Kbd key={key}>{key}</Kbd>
						))}
					</KbdGroup>
					<span>{hint.label}</span>
				</li>
			))}
		</ul>
	)
}
