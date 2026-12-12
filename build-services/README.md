# builder-worker

Consumes deployment IDs from the Redis queue `rwaft:deploy`, downloads the
repository files from Cloudinary, and runs `npm install` followed by
`npm run build`. Projects and their generated `dist` folders are saved under
`builds/<deployment-id>`.

Set `REDIS_URL` before starting the worker:

```powershell
$env:REDIS_URL="redis://localhost:6379"
$env:CLOUDINARY_CLOUD_NAME="your-cloud-name"
$env:CLOUDINARY_API_KEY="your-api-key"
$env:CLOUDINARY_API_SECRET="your-api-secret"
```

## Skills

`skills/*.md` hold instruction blocks that get appended to the AI's system
prompt. They are plain markdown with YAML frontmatter; the frontmatter is
stripped before the body is sent to the model, so it is there for readers, not
for the AI.

A pass opts in by name:

```ts
await generateToolCalls(prompt, projectDir, { skills: ["frontend-design"] })
```

The prompt worker attaches `frontend-design` and `tailwind-design-system` to
the first generation pass. Repair passes attach none — design guidance is
tokens a build-error fix has no use for, and every iteration resends the whole
system prompt.

Adding a skill is just dropping a file in `skills/` and naming it in that
array; nothing else needs to change. A skill that cannot be read logs a warning
and the build continues without it.

Edit them freely, but keep them honest about the scaffold: each one ends with a
section describing what is actually installed and which files are off limits.
Guidance that contradicts the scaffold costs a build.

## Component tools (shadcn/ui)

Each build decides for itself. The console's **Use shadcn** checkbox (next to
"Describe an app"; off by default and remembered by the browser) is sent with a
new app as `componentTools`. A job without the field (an older client, or one
queued before a deploy) falls back to `ENABLE_COMPONENT_TOOLS`. With the tools
on, each page call (`lib/pages.ts`) gets two tools (`lib/components.ts`) and an
appended prompt section asking it to use them for standard primitives (dialog,
select, tabs, ...) instead of writing its own. Comparison runs showed that when
the tools were only optional, the model browsed the list and wrote its own
anyway.

- `list_components()` returns `[{ name, description }]`.
- `get_component({ name, path? })` copies a default shadcn/ui component, and
  every component it depends on, into the site. The default location is
  `src/components/shadcn/<name>.tsx`, not `src/components/ui/`, which is the
  site's own kit. The model gets back the import line, the exports and the cva
  variants, never the source.

The files are written exactly as the registry has them. Only `@/...` imports
change, to relative paths, because generated sites have no `@` alias. Missing
npm packages go into `package.json` at pinned versions. The first call adds
one marked block to `src/index.css`, right after the Tailwind import; no
existing line changes. The block imports `tw-animate-css`, shadcn's
`tailwind.css` (custom variants, accordion keyframes) and
`src/components/shadcn/theme.css`. That file holds only the colour tokens the
site lacks: `popover`, `input` and `sidebar-*` alias the site's palette, while
`destructive` and `chart-*` are shadcn's stock values. shadcn's base layer, its
radius scale and its `.dark` block are left out, because each would restyle the
site's own pages.

With the tools off, page generation is the same single `complete()` call as
before, with the same prompt. Follow-up changes never use them.

**The registry** is a pinned copy in `registry/shadcn/` (style `new-york-v4`,
Tailwind v4 + React 19). `meta.json` records where it came from and when. To
update it, run this and review the diff like code:

```bash
bun scripts/sync-shadcn-registry.ts
```

shadcn/ui is MIT licensed; see `registry/shadcn/LICENSE.md`.

**Offline installs.** The worker images install
`registry/shadcn/prefetch/package.json` into bun's npm cache at build time, so a
site's `npm install --prefer-offline` finds those packages without the
registry. docker-compose mounts the `npm-cache` volume over that cache, and
Docker only fills a volume from the image when the volume is new. On an
existing stack, run `docker volume rm rwaft_npm-cache` once (or let the first
builds fetch).

**Tests.**

```bash
bun test lib/components.test.ts                                     # unit
RUN_INTEGRATION=1 bun test lib/components.integration.test.ts       # installs and builds a site
```

**Metrics.** Every generation logs one `[metrics] generation:` line: model
calls, input and output tokens, `get_component` calls and the components
pulled. To compare average output tokens with the tools off and on, over five
fixed prompts (this calls the model, so it costs quota):

```bash
bun scripts/compare-component-tools.ts
```
To install dependencies:

```bash
bun install
```

To run:

```bash
bun run index.ts
```

This project was created using `bun init` in bun v1.3.14. [Bun](https://bun.com) is a fast all-in-one JavaScript runtime.
