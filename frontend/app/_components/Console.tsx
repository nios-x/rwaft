"use client"

import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react"
import type { FormEvent, ReactNode } from "react"
import { BACKEND_URL, MISSING_BACKEND_MESSAGE, isBackendConfigured, readApiJson } from "../../lib/config"
import { useUserId } from "../../lib/useUserId"
import { useBuildLogs } from "../../lib/useBuildLogs"
import { useAccount } from "../../lib/useAccount"
import { useLine } from "../../lib/useLine"
import { useTheme } from "../../lib/useTheme"
import { addRecentBuild, buildTitle, setRecentBuildPreview, settleRecentBuild, useRecentBuilds } from "../../lib/recentBuilds"
import { deriveProgress, type BuildKind } from "../../lib/stages"
import { repositoryLabel, usePullRequest, type PullRequestInput } from "../../lib/usePullRequest"
import { useRepoBranches } from "../../lib/useRepoBranches"
import { rememberRepo, useRecentRepos } from "../../lib/recentRepos"
import { setComponentMode, useComponentMode } from "../../lib/useComponentMode"
import { STATE_LABEL, viewOf } from "../../lib/builds"
import { SITE_URL } from "../../lib/site"
import { TokenShop, openTokenShop } from "./Account"
import { Header } from "./Header"
import { Home } from "./Home"
import { Workspace } from "./Workspace"
import { FluidBackground } from "./FluidBackground"
import { ChevronLeft } from "./Icons"
import { hasIssueLink, type PromptBoxProps } from "./PromptBox"
import { SIGN_IN_STEP_ID, SignInStep } from "./SignInStep"

interface ConsoleProps {
  /**
   * The server-rendered footer. Passed in rather than imported so it stays a
   * server component: its links are in the first response for crawlers, and
   * none of it ships as client JavaScript. Shown on the home screen only.
   */
  footer?: ReactNode
  /** Server-rendered like the footer, and shown below the home screen's builds. */
  features?: ReactNode
}

export function Console({ footer, features }: ConsoleProps) {
  const [theme, setTheme] = useTheme()
  const [mode, setMode] = useState<BuildKind>("prompt")
  const [promptText, setPromptText] = useState("")
  const [repositoryUrl, setRepositoryUrl] = useState("")
  // The pull request tab: a repository (or issue), the change to make in it, and its options.
  const [prRepo, setPrRepo] = useState("")
  const [prText, setPrText] = useState("")
  const [prBase, setPrBase] = useState("")
  const [prDraft, setPrDraft] = useState(false)
  const [prWatchChecks, setPrWatchChecks] = useState(true)
  const recentRepos = useRecentRepos()
  // The repository's branches, and whether it's private: rwaft can't list a
  // private one before GitHub access, so that is what decides the access asked for.
  const repoLookup = useRepoBranches(prRepo)
  const prPrivate = repoLookup.branches.state === "unlisted"
  // A base branch belongs to the repository it was picked for.
  const changePrRepo = (next: string) => {
    if (repositoryLabel(next).toLowerCase() !== repositoryLabel(prRepo).toLowerCase()) setPrBase("")
    setPrRepo(next)
  }
  // What was sent, for the build the GitHub callback queues.
  const pendingPr = useRef<{ input: PullRequestInput; repo: string; parentId?: string } | null>(null)
  const [error, setError] = useState("")
  const [isSubmitting, setIsSubmitting] = useState(false)
  // null = the home screen; an id = that build's workspace.
  const [openId, setOpenId] = useState<string | null>(null)
  const [view, setView] = useState<"chat" | "preview">("chat")
  // Signing in is asked for when a build is sent, or from the header; never before.
  const [signInFor, setSignInFor] = useState<"build" | "account" | null>(null)
  const startAfterSignIn = useRef(false)
  const [checkoutNotice, setCheckoutNotice] = useState<"success" | "cancelled" | null>(null)
  const heroInput = useRef<HTMLTextAreaElement | null>(null)
  const chatInput = useRef<HTMLTextAreaElement | null>(null)

  const auth = useAccount()
  const anonymousId = useUserId()
  // Wait for a stored session to resolve before attaching, so a signed-in
  // reload does not briefly stream the anonymous channel.
  const logUserId = auth.account?.id ?? (auth.checking ? null : anonymousId)
  const { lines, connected, status, statusJobId, failure } = useBuildLogs(logUserId, auth.account ? auth.token : null)

  const recent = useRecentBuilds()
  const line = useLine(recent.filter((item) => !item.outcome).map((item) => item.id))
  const builds = useMemo(
    () => recent.map((item) => viewOf(item, statusJobId === item.id ? status : null, line[item.id])),
    [recent, status, statusJobId, line]
  )
  const build = openId ? builds.find((item) => item.id === openId) ?? null : null
  const buildLines = useMemo(() => (build ? lines.filter((item) => item.jobId === build.id) : []), [lines, build])
  const stages = useMemo(() => {
    if (!build) return []
    const status = build.state === "live" ? "ready" : build.state === "failed" ? "failed" : build.state === "building" ? "building" : "queued"
    return deriveProgress(build.kind, buildLines, status, build.position).stages
  }, [build, buildLines])
  // Every queue reply carries the line's totals; any fresh one will do.
  const totals = Object.values(line)[0]
  const running = totals?.running ?? 0
  const waiting = totals?.waiting ?? 0

  // Record outcomes once known, and re-read the balance: a failed build is refunded.
  const { refresh } = auth
  const billing = Boolean(auth.config?.billing)
  useEffect(() => {
    let settledAny = false
    for (const item of builds) {
      if (item.outcome) continue
      if (item.state === "live") { settleRecentBuild(item.id, "ready"); settledAny = true }
      if (item.state === "failed") { settleRecentBuild(item.id, "failed"); settledAny = true }
    }
    if (settledAny && billing) void refresh()
  }, [builds, billing, refresh])

  // Dodo returns here with ?checkout=… plus its own payment status; the
  // webhook may land a moment after the browser does, so the balance is
  // re-read a few times. A declined or expired payment comes back on the
  // success URL too, so its status decides.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const checkout = params.get("checkout")
    if (checkout !== "success" && checkout !== "cancelled") return
    const status = params.get("status")
    const result = checkout === "cancelled" || status === "failed" || status === "cancelled" || status === "expired" ? "cancelled" : "success"
    window.history.replaceState(null, "", window.location.pathname)
    let attempts = 0
    const timer = setInterval(() => {
      attempts++
      if (attempts === 1) setCheckoutNotice(result)
      if (result === "success") void refresh()
      if (attempts >= 5 || result === "cancelled") clearInterval(timer)
    }, 1_500)
    return () => clearInterval(timer)
  }, [refresh])

  // The /make pages link here with #prompt=<text>, #deploy for the repo box,
  // or #pr / #pr=<repo or issue link> for the pull request tab, so a visitor
  // lands with the box ready; the dashboard opens a build with #build=<id>. A fragment never reaches the server, so these
  // links add no URLs for search engines to crawl.
  useEffect(() => {
    let frame = 0
    const take = () => {
      const hash = window.location.hash
      if (hash.startsWith("#build=")) {
        // The dashboard's "Open in rwaft": it writes the build into this
        // browser's list first, so the workspace has it to open.
        const id = hash.slice("#build=".length)
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => {
          window.history.replaceState(null, "", window.location.pathname + window.location.search)
          if (!/^[a-z0-9]{8}$/.test(id)) return
          setOpenId(id)
          setView("chat")
        })
        return
      }
      if (hash !== "#deploy" && hash !== "#pr" && !hash.startsWith("#prompt=") && !hash.startsWith("#pr=")) return
      // After the next paint, so the box it fills is there to focus. The URL
      // is only cleaned up in here: Strict Mode cancels the first run's frame.
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        window.history.replaceState(null, "", window.location.pathname + window.location.search)
        if (hash === "#deploy") setMode("deploy")
        else if (hash === "#pr" || hash.startsWith("#pr=")) {
          setMode("pr")
          if (hash.startsWith("#pr=")) {
            try { setPrRepo(decodeURIComponent(hash.slice("#pr=".length)).slice(0, 500)) } catch { /* a mangled link just opens empty */ }
          }
        } else {
          let text = ""
          try { text = decodeURIComponent(hash.slice("#prompt=".length)) } catch { /* a mangled link just opens empty */ }
          setMode("prompt")
          // The API's default MAX_PROMPT_CHARS.
          setPromptText(text.slice(0, 8_000))
        }
        // A new app, never a change to the build that happens to be open.
        setOpenId(null)
        setTimeout(() => heroInput.current?.focus(), 0)
      })
    }
    take()
    // Such a link opened while already on the console only changes the hash.
    window.addEventListener("hashchange", take)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("hashchange", take)
    }
  }, [])

  // Opens the build as soon as the GitHub callback has queued its job.
  const pullRequest = usePullRequest({
    headers: () => ({ ...(logUserId ? { "X-User-Id": logUserId } : {}), ...auth.authHeaders() }),
    onQueued: ({ jobId, repoUrl, charged, issue }) => {
      const sent = pendingPr.current
      const repo = sent?.repo ?? repositoryLabel(prRepo)
      addRecentBuild({
        id: jobId,
        kind: "pr",
        url: repoUrl || `https://github.com/${repo}`,
        at: Date.now(),
        charged,
        source: sent?.input.prompt || (issue ? `Issue #${issue}` : ""),
        repo,
        private: sent?.input.private ?? false,
        ...(sent?.parentId ? { parentId: sent.parentId } : {}),
      })
      if (!sent?.parentId) rememberRepo(repo)
      pendingPr.current = null
      setOpenId(jobId)
      setView("chat")
      setPrText("")
      if (charged && auth.account) auth.setBalance(auth.account.tokens - charged)
    },
    onFailed: (message) => {
      pendingPr.current = null
      setError(message)
    },
  })
  const prBusy = pullRequest.phase.step !== "idle"

  const signedIn = Boolean(auth.account)
  const cost = auth.config?.costs[mode] ?? 0
  const needsSignIn = billing && !signedIn
  const balance = auth.account?.tokens ?? 0
  const short = billing && signedIn && balance < cost
  const value = mode === "deploy" ? repositoryUrl : mode === "pr" ? prText : promptText
  // Inside a finished app, the chat box changes that app. A failed change
  // retries against the same version it was changing.
  const editTarget = build?.kind === "prompt" && mode === "prompt"
    ? build.state === "live" ? build.id : build.state === "failed" ? build.parentId : undefined
    : undefined
  // The design choice (Minimalist or shadcn), remembered by this browser. A new app sends it; a change keeps the app's own.
  const componentMode = useComponentMode()
  // Inside an open pull request, the PR tab adds a commit to it. A failed
  // follow-up retries against the pull request it was adding to.
  const prTargetId = build?.kind === "pr" && mode === "pr"
    ? build.state === "live" ? build.id : build.state === "failed" ? build.parentId : undefined
    : undefined
  const prTargetBuild = prTargetId ? builds.find((item) => item.id === prTargetId) ?? (build?.id === prTargetId ? build : undefined) : undefined
  const prTarget = prTargetId
    ? { id: prTargetId, repo: prTargetBuild?.repo ?? build?.repo ?? "the pull request", number: prTargetBuild?.pr?.number ?? null }
    : null

  /** Opens the sign-in step under the box. A build that was sent starts by itself afterwards. */
  const askToSignIn = (reason: "build" | "account") => {
    // GitHub's window for a pull request only opens from a click, so that one is sent again by hand.
    startAfterSignIn.current = reason === "build" && mode !== "pr"
    setSignInFor(reason)
    setView("chat")
    setTimeout(() => document.getElementById(SIGN_IN_STEP_ID)?.focus(), 0)
  }
  const closeSignIn = () => {
    startAfterSignIn.current = false
    setSignInFor(null)
  }

  const handleSubmit = async (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault()
    setError("")
    if (!isBackendConfigured) return setError(MISSING_BACKEND_MESSAGE)
    if (needsSignIn) return askToSignIn("build")
    if (short) {
      openTokenShop()
      return setError(`You're out of credits: this costs ${cost} and you have ${balance}. Buy more to keep building.`)
    }
    const userId = logUserId
    if (!userId) return setError("Still setting up your session. Try again in a moment.")

    // A pull request goes through GitHub's consent window first; the hook opens
    // it before any await, which is why nothing above this awaits.
    if (mode === "pr") {
      const input: PullRequestInput = prTarget
        ? { prompt: value.trim(), watchChecks: prWatchChecks, from: prTarget.id }
        : { repo: prRepo.trim(), prompt: value.trim(), private: prPrivate, base: prBase.trim() || undefined, draft: prDraft, watchChecks: prWatchChecks }
      pendingPr.current = { input, repo: prTarget?.repo ?? repositoryLabel(prRepo), parentId: prTarget?.id }
      setIsSubmitting(true)
      const failure = await pullRequest.start(input)
      setIsSubmitting(false)
      if (!failure) return
      pendingPr.current = null
      if (failure.status === 402) {
        if (typeof failure.balance === "number") auth.setBalance(failure.balance)
        openTokenShop()
      }
      if (failure.status === 401 && failure.code === "sign_in_required") void refresh()
      setError(failure.message)
      return
    }

    const source = value.trim()
    setIsSubmitting(true)
    try {
      const response = await fetch(`${BACKEND_URL}/${mode === "deploy" ? "deploy" : "prompt"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-User-Id": userId, ...auth.authHeaders() },
        body: JSON.stringify(mode === "deploy" ? { url: source, userId } : { prompt: source, userId, ...(editTarget ? { from: editTarget } : { components: componentMode }) }),
      })
      const result = await readApiJson<{ id?: string; url?: string; siteUrl?: string; rootId?: string; firstUrl?: string; message?: string; code?: string; balance?: number; charged?: number }>(response)

      if (response.status === 402) {
        if (typeof result.balance === "number") auth.setBalance(result.balance)
        openTokenShop()
      }
      if (response.status === 401 && result.code === "sign_in_required") {
        // Sent before the API's settings had loaded, or with a session that has since ended.
        askToSignIn("build")
        void refresh()
        if (auth.account) setError("Your session has ended. Sign in again to carry on.")
        return
      }
      if (!response.ok || !result.id || !result.url) throw new Error(result.message || "The build could not be started")

      addRecentBuild({ id: result.id, kind: mode, url: result.siteUrl ?? result.url, ...(result.siteUrl ? { previewUrl: result.url } : {}), at: Date.now(), charged: result.charged ?? 0, source, ...(editTarget ? { parentId: editTarget } : {}) })
      setOpenId(result.id)
      setView("chat")
      if (result.rootId && result.firstUrl) setRecentBuildPreview(result.rootId, result.firstUrl)
      if (mode === "prompt") setPromptText("")
      else setRepositoryUrl("")
      if (result.charged && auth.account) auth.setBalance(auth.account.tokens - result.charged)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The build could not be started")
    } finally {
      setIsSubmitting(false)
    }
  }

  // Once signed in, send what was waiting, exactly as it now reads in the box.
  const startWaitingBuild = useEffectEvent(() => {
    const waiting = startAfterSignIn.current
    closeSignIn()
    if (waiting && value.trim()) void handleSubmit()
  })
  useEffect(() => {
    if (!signedIn) return
    const timer = setTimeout(startWaitingBuild, 0)
    return () => clearTimeout(timer)
  }, [signedIn])

  const blocked = needsSignIn && !auth.config?.googleClientId ? (
    <p className="signin">Sign-in isn&apos;t set up on this server yet, so builds are unavailable. Its operator needs to set GOOGLE_CLIENT_ID.</p>
  ) : short ? (
    // Out of credits: say so where the user is about to type, with the way out.
    <div className="signin">
      <p>You&apos;re out of credits. Each message costs <strong>{cost}</strong>; you have <strong>{balance}</strong>.</p>
      <button type="button" className="pill-btn pill-btn--ink" onClick={openTokenShop}>Recharge credits</button>
    </div>
  ) : null

  const freeBuilds = needsSignIn && cost > 0 ? Math.floor((auth.config?.signupTokens ?? 0) / cost) : 0
  const resumeHash = mode === "prompt" && value.trim() ? `#prompt=${encodeURIComponent(value.trim())}`
    : mode === "pr" && prRepo.trim() ? `#pr=${encodeURIComponent(prRepo.trim())}`
      : mode === "deploy" ? "#deploy" : ""

  const promptBase: Omit<PromptBoxProps, "inputRef"> = {
    mode,
    setMode: (next) => { setMode(next); setError(""); closeSignIn() },
    value,
    setValue: mode === "deploy" ? setRepositoryUrl : mode === "pr" ? setPrText : setPromptText,
    onSubmit: handleSubmit,
    submitting: isSubmitting || prBusy,
    canSubmit: !isSubmitting && !prBusy && (
      mode !== "pr" || prTarget ? value.trim().length > 0
        // A new pull request needs a repository, and a description unless an issue link gives one.
        : prRepo.trim().length > 0 && (value.trim().length > 0 || hasIssueLink(prRepo))
    ),
    costLabel: !auth.config ? "" : !billing ? "Free" : `${cost} credit${cost === 1 ? "" : "s"}${signedIn ? ` · ${balance} left` : ""}`,
    blocked,
    signIn: signInFor && !signedIn && !auth.checking ? (
      <SignInStep
        auth={auth}
        theme={theme}
        next={signInFor === "account" ? "account" : mode === "pr" ? "resend" : "start"}
        cost={cost}
        resumeUrl={`${SITE_URL}/${resumeHash}`}
        onClose={closeSignIn}
      />
    ) : null,
    error,
    pr: {
      available: Boolean(auth.config?.github),
      repo: prRepo,
      setRepo: changePrRepo,
      repoLabel: repoLookup.repo,
      branches: repoLookup.branches,
      base: prBase,
      setBase: setPrBase,
      draft: prDraft,
      setDraft: setPrDraft,
      watchChecks: prWatchChecks,
      setWatchChecks: setPrWatchChecks,
      target: prTarget ? { repo: prTarget.repo, number: prTarget.number } : null,
      recentRepos,
    },
    components: { available: !editTarget, mode: componentMode, set: setComponentMode },
    notice: pullRequest.phase.step === "authorizing" ? (
      <>
        <p className="gh-progress"><span className="gh-spinner" aria-hidden="true" />Approve access in the GitHub window…</p>
        <div className="gh-actions">
          <a className="text-btn" href={pullRequest.phase.authorizeUrl} target="rwaft-github">Window didn&apos;t open? Continue on GitHub</a>
          <button type="button" className="text-btn" onClick={() => { pendingPr.current = null; pullRequest.cancel() }}>Cancel</button>
        </div>
      </>
    ) : pullRequest.phase.step === "starting" ? (
      <p className="gh-progress"><span className="gh-spinner" aria-hidden="true" />Access approved. {prTarget ? "Starting your change…" : "Starting your pull request…"}</p>
    ) : null,
  }

  const goHome = () => {
    setOpenId(null)
    setError("")
    setTimeout(() => heroInput.current?.focus(), 0)
  }

  // Same prompt, same mode, back in the box: one tap from a failed build to another try.
  const retry = (failed: { kind: BuildKind; source?: string; url: string; repo?: string; private?: boolean }) => {
    setMode(failed.kind)
    if (failed.kind === "prompt") setPromptText(failed.source ?? "")
    else if (failed.kind === "pr") {
      setPrText(failed.source ?? "")
      changePrRepo(failed.repo ?? "")
    } else setRepositoryUrl(failed.source ?? "")
    setError("")
    setView("chat")
    setTimeout(() => chatInput.current?.focus(), 0)
  }

  const open = (id: string) => {
    setOpenId(id)
    setView("chat")
    setError("")
  }

  return (
    <div className="app" data-screen={build ? "build" : "home"}>
      <FluidBackground theme={theme} />
      <Header auth={auth} theme={theme} setTheme={setTheme} onHome={goHome} onSignIn={() => askToSignIn("account")} running={running} waiting={waiting}>
        {build && (
          <>
            <button type="button" className="icon-btn back" onClick={goHome} aria-label="Back to home">
              <ChevronLeft />
            </button>
            <span className="build-name" title={build.source}>{buildTitle(build)}</span>
            <span className="status" data-state={build.state}>
              <span className="status-long">{build.state === "line" && build.position ? `#${build.position} in line` : STATE_LABEL[build.state]}</span>
              <span className="status-short" aria-hidden="true">{build.state === "line" && build.position ? `#${build.position}` : STATE_LABEL[build.state]}</span>
            </span>
            <div className="view-switch" role="tablist" aria-label="Show">
              <button type="button" role="tab" aria-selected={view === "chat"} onClick={() => setView("chat")}>Chat</button>
              <button type="button" role="tab" aria-selected={view === "preview"} onClick={() => setView("preview")}>Preview</button>
            </div>
          </>
        )}
      </Header>

      {checkoutNotice && (
        <p className="banner" data-tone={checkoutNotice} role="status">
          {checkoutNotice === "success"
            ? "Payment received. Your credits are added as soon as the payment confirms, usually within a few seconds."
            : "The payment didn't go through. You were not charged."}
          <button type="button" className="text-btn" onClick={() => setCheckoutNotice(null)}>Dismiss</button>
        </p>
      )}

      {build ? (
        <Workspace
          view={view}
          build={build}
          lines={buildLines}
          stages={stages}
          connected={connected}
          running={running}
          failure={build.state === "failed" && statusJobId === build.id ? failure : null}
          billing={billing}
          prompt={{ ...promptBase, inputRef: chatInput }}
          editing={Boolean(editTarget || prTarget)}
          onOpen={open}
          onRetry={() => retry(build)}
          githubExport={Boolean(auth.config?.github)}
          requestHeaders={() => ({ ...(anonymousId ? { "X-User-Id": anonymousId } : {}), ...auth.authHeaders() })}
        />
      ) : (
        <>
          <Home prompt={{ ...promptBase, inputRef: heroInput }} freeBuilds={freeBuilds} builds={builds} onOpen={open}>{features}</Home>
          {footer}
        </>
      )}

      <TokenShop auth={auth} />
    </div>
  )
}
