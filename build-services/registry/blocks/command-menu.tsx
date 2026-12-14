/**
 * @category app
 * @description A search button that opens a command palette (also on Ctrl+K or ⌘K) to jump to pages and run actions.
 * @uses button, command, kbd
 */
import { useEffect, useState } from "react"
import type { LucideIcon } from "lucide-react"
import { Search } from "lucide-react"
import { useNavigate } from "react-router-dom"
import { Button } from "@/components/ui/button"
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from "@/components/ui/command"
import { Kbd } from "@/components/ui/kbd"

export interface CommandEntry {
	label: string
	icon?: LucideIcon
	/** Shown at the right, e.g. "N". */
	shortcut?: string
	/** A page to open; or use onSelect. */
	href?: string
	onSelect?: () => void
}

export interface CommandMenuProps {
	groups: { heading: string; items: CommandEntry[] }[]
	placeholder?: string
	/** The button's text. */
	label?: string
}

export function CommandMenu({ groups, placeholder = "Type a command or search…", label = "Search" }: CommandMenuProps) {
	const [open, setOpen] = useState(false)
	const navigate = useNavigate()

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
				event.preventDefault()
				setOpen((value) => !value)
			}
		}
		window.addEventListener("keydown", onKey)
		return () => window.removeEventListener("keydown", onKey)
	}, [])

	const run = (entry: CommandEntry) => {
		setOpen(false)
		if (entry.onSelect) entry.onSelect()
		else if (entry.href?.startsWith("/")) navigate(entry.href)
		else if (entry.href) window.location.assign(entry.href)
	}

	return (
		<>
			<Button variant="outline" size="sm" className="w-full justify-start gap-2 text-muted-foreground sm:w-56" onClick={() => setOpen(true)}>
				<Search aria-hidden="true" />
				<span className="flex-1 text-left">{label}</span>
				<Kbd>Ctrl K</Kbd>
			</Button>
			<CommandDialog open={open} onOpenChange={setOpen} title={label} description={placeholder}>
				<CommandInput placeholder={placeholder} />
				<CommandList>
					<CommandEmpty>No results.</CommandEmpty>
					{groups.map((group) => (
						<CommandGroup key={group.heading} heading={group.heading}>
							{group.items.map((entry) => {
								const Icon = entry.icon
								return (
									<CommandItem key={entry.label} onSelect={() => run(entry)}>
										{Icon ? <Icon aria-hidden="true" /> : null}
										<span>{entry.label}</span>
										{entry.shortcut ? <CommandShortcut>{entry.shortcut}</CommandShortcut> : null}
									</CommandItem>
								)
							})}
						</CommandGroup>
					))}
				</CommandList>
			</CommandDialog>
		</>
	)
}
