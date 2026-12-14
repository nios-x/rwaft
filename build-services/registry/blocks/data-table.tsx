/**
 * @category app
 * @description A table of the app's records with search, sortable columns and pages, on TanStack Table and shadcn's Table.
 * @uses button, input, table
 */
import { useMemo, useState, type ReactNode } from "react"
import {
	flexRender,
	getCoreRowModel,
	getFilteredRowModel,
	getPaginationRowModel,
	getSortedRowModel,
	useReactTable,
	type ColumnDef,
	type SortingState,
} from "@tanstack/react-table"
import { ArrowDown, ArrowUp, ArrowUpDown, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { cn } from "@/lib/utils"

export interface DataTableColumn<T> {
	/** The row field this column shows and sorts by. */
	key: keyof T & string
	header: string
	align?: "left" | "right"
	/** Numbers, codes, dates: Geist Mono with tabular figures. */
	mono?: boolean
	sortable?: boolean
	/** Custom cell content: a Badge, a status dot, a button. Sorting still uses the field. */
	render?: (row: T) => ReactNode
}

export interface DataTableProps<T> {
	columns: DataTableColumn<T>[]
	rows: T[]
	/** Fields the search box looks in. Leave out for no search box. */
	searchKeys?: (keyof T & string)[]
	searchPlaceholder?: string
	pageSize?: number
	/** Shown when there are no rows, or none match the search. */
	empty?: ReactNode
	/** Controls beside the search box: filters, "New task". */
	toolbar?: ReactNode
	className?: string
}

const field = (row: unknown, key: string) => (row as Record<string, unknown>)[key]

export function DataTable<T extends object>({ columns, rows, searchKeys, searchPlaceholder = "Search…", pageSize = 10, empty, toolbar, className }: DataTableProps<T>) {
	const [sorting, setSorting] = useState<SortingState>([])
	const [query, setQuery] = useState("")

	const definitions = useMemo<ColumnDef<T>[]>(
		() =>
			columns.map((column) => ({
				id: column.key,
				accessorFn: (row: T) => field(row, column.key) as unknown,
				header: column.header,
				enableSorting: column.sortable ?? false,
				cell: ({ row }) => (column.render ? column.render(row.original) : String(field(row.original, column.key) ?? "")),
			})),
		[columns]
	)

	const table = useReactTable({
		data: rows,
		columns: definitions,
		state: { sorting, globalFilter: query },
		onSortingChange: setSorting,
		onGlobalFilterChange: setQuery,
		globalFilterFn: (row, _columnId, value: string) => {
			const needle = String(value).trim().toLowerCase()
			if (!needle) return true
			return (searchKeys ?? []).some((key) => String(field(row.original, key) ?? "").toLowerCase().includes(needle))
		},
		getColumnCanGlobalFilter: () => true,
		getCoreRowModel: getCoreRowModel(),
		getSortedRowModel: getSortedRowModel(),
		getFilteredRowModel: getFilteredRowModel(),
		getPaginationRowModel: getPaginationRowModel(),
		initialState: { pagination: { pageSize } },
	})

	const byId = new Map(columns.map((column) => [column.key as string, column]))
	const visible = table.getRowModel().rows

	return (
		<div className={cn("flex flex-col gap-4", className)}>
			{searchKeys?.length || toolbar ? (
				<div className="flex flex-wrap items-center gap-2">
					{searchKeys?.length ? (
						<div className="relative w-full max-w-xs">
							<Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
							<Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={searchPlaceholder} aria-label={searchPlaceholder} className="pl-8" />
						</div>
					) : null}
					{toolbar ? <div className="ml-auto flex flex-wrap items-center gap-2">{toolbar}</div> : null}
				</div>
			) : null}
			<div className="overflow-hidden rounded-lg border">
				<Table>
					<TableHeader>
						{table.getHeaderGroups().map((group) => (
							<TableRow key={group.id}>
								{group.headers.map((header) => {
									const column = byId.get(header.column.id)
									const sorted = header.column.getIsSorted()
									const SortIcon = sorted === "asc" ? ArrowUp : sorted === "desc" ? ArrowDown : ArrowUpDown
									return (
										<TableHead key={header.id} className={cn(column?.align === "right" && "text-right")} aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}>
											{header.column.getCanSort() ? (
												<Button variant="ghost" size="sm" className={cn("-mx-2 h-8 px-2", column?.align === "right" && "ml-auto")} onClick={header.column.getToggleSortingHandler()}>
													{flexRender(header.column.columnDef.header, header.getContext())}
													<SortIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
												</Button>
											) : (
												flexRender(header.column.columnDef.header, header.getContext())
											)}
										</TableHead>
									)
								})}
							</TableRow>
						))}
					</TableHeader>
					<TableBody>
						{visible.length > 0 ? (
							visible.map((row) => (
								<TableRow key={row.id}>
									{row.getVisibleCells().map((cell) => {
										const column = byId.get(cell.column.id)
										return (
											<TableCell key={cell.id} className={cn(column?.align === "right" && "text-right", column?.mono && "font-mono tabular-nums")}>
												{flexRender(cell.column.columnDef.cell, cell.getContext())}
											</TableCell>
										)
									})}
								</TableRow>
							))
						) : (
							<TableRow>
								<TableCell colSpan={columns.length} className="h-24 text-center text-sm text-muted-foreground">
									{empty ?? (query ? "Nothing matches that search." : "Nothing here yet.")}
								</TableCell>
							</TableRow>
						)}
					</TableBody>
				</Table>
			</div>
			{table.getPageCount() > 1 ? (
				<div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
					<span className="font-mono tabular-nums">
						Page {table.getState().pagination.pageIndex + 1} of {table.getPageCount()}
					</span>
					<div className="flex gap-2">
						<Button variant="outline" size="sm" onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()}>
							Previous
						</Button>
						<Button variant="outline" size="sm" onClick={() => table.nextPage()} disabled={!table.getCanNextPage()}>
							Next
						</Button>
					</div>
				</div>
			) : null}
		</div>
	)
}
