/**
 * @category content
 * @description Posts as a list, newest first: date, title, one-line summary, with a small picture when the post has one.
 * @uses item-image, section, smart-link
 */
import type { LucideIcon } from "lucide-react"
import { ItemImage } from "./item-image"
import { SectionHeading } from "./section"
import { SmartLink } from "./smart-link"

export interface Post {
	title: string
	excerpt: string
	/** As shown: "3 Dec 2026". */
	date: string
	href: string
	author?: string
	tag?: string
	image?: string
	icon?: LucideIcon
}

export interface BlogListProps {
	title?: string
	description?: string
	posts: Post[]
	id?: string
}

export function BlogList({ title, description, posts, id }: BlogListProps) {
	return (
		<section id={id} className="py-16 md:py-20">
			<div className="mx-auto flex max-w-4xl flex-col gap-10 px-6">
				{title ? <SectionHeading title={title} description={description} /> : null}
				<ul className="flex flex-col">
					{posts.map((post) => (
						<li key={post.href} className="border-t first:border-t-0">
							<article className="flex gap-6 py-6">
								<div className="flex min-w-0 flex-1 flex-col gap-2">
									<p className="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
										<time className="font-mono tabular-nums">{post.date}</time>
										{post.tag ? <span>{post.tag}</span> : null}
										{post.author ? <span>{post.author}</span> : null}
									</p>
									<h3 className="text-lg font-medium tracking-tight">
										<SmartLink href={post.href} className="hover:underline hover:underline-offset-4">
											{post.title}
										</SmartLink>
									</h3>
									<p className="text-base text-pretty text-muted-foreground">{post.excerpt}</p>
								</div>
								{post.image || post.icon ? <ItemImage src={post.image} alt="" icon={post.icon} ratio="4/3" className="hidden w-40 shrink-0 sm:block" /> : null}
							</article>
						</li>
					))}
				</ul>
			</div>
		</section>
	)
}
