"use client"

import Link from "next/link"
import type { ReactNode } from "react"
import { STATE_LABEL, relativeTime, type BuildView } from "../../lib/builds"
import { buildTitle } from "../../lib/recentBuilds"
import { PromptBox, type PromptBoxProps } from "./PromptBox"

/** Real starting points for someone who has never written a spec. */
const EXAMPLES = [
	"A menu page for a small café",
	"A habit tracker with streaks",
	"A birthday page for a friend",
	"A portfolio for a photographer",
]

interface HomeProps {
	prompt: PromptBoxProps
	/** Builds a new account gets free, shown to signed-out visitors; 0 shows nothing. */
	freeBuilds: number
	builds: BuildView[]
	onOpen: (id: string) => void
	/** Server-rendered content after the builds: the feature cards. */
	children?: ReactNode
}

export function Home({ prompt, freeBuilds, builds, onOpen, children }: HomeProps) {
	return (
		<main className="home">
			<section className="hero" id="start" aria-labelledby="hero-title">
				{/* The subline names what rwaft is; the title tag and the sections below carry the search terms. */}
				<h1 id="hero-title">What should we build?</h1>
				<p className="hero-sub">rwaft is an AI app and website builder. Describe what you want in plain words, and it writes it, builds it and hosts it at its own link while you watch the real build.</p>
				<PromptBox {...prompt} size="hero" />
				{prompt.mode === "prompt" && !prompt.blocked && (
					<div className="examples" aria-label="Example prompts">
						{EXAMPLES.map((example) => (
							<button
								key={example}
								type="button"
								className="example"
								onClick={() => { prompt.setValue(example); prompt.inputRef.current?.focus() }}
							>
								{example}
							</button>
						))}
					</div>
				)}
				{freeBuilds > 0 && !prompt.signIn && (
					<p className="hero-note">Your first {freeBuilds === 1 ? "build is" : `${freeBuilds} builds are`} free. You sign in with Google when you send it.</p>
				)}
			</section>

			{builds.length > 0 && (
				<section className="projects" aria-labelledby="projects-title">
					<div className="projects-head">
						<h2 id="projects-title">Your builds</h2>
						<Link href="/dashboard" className="text-btn">All projects</Link>
					</div>
					<ul className="project-grid">
						{builds.map((build) => (
							<li key={build.id}>
								<button type="button" className="project" onClick={() => onOpen(build.id)}>
									<span className="project-title">{buildTitle(build)}</span>
									<span className="project-meta">
										<span className="status" data-state={build.state}>
											{build.state === "line" && build.position ? `#${build.position} in line` : STATE_LABEL[build.state]}
										</span>
										<span>{build.kind === "prompt" ? "Prompt" : build.kind === "pr" ? `PR · ${build.repo ?? "GitHub"}` : "Repo"} · {relativeTime(build.at)}</span>
									</span>
								</button>
							</li>
						))}
					</ul>
				</section>
			)}

			{children}
		</main>
	)
}
