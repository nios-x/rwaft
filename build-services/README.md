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

## Design modes

Each new app chooses its design system. The console's **Design** choice
(Minimalist by default, remembered by the browser) is sent as `components`:

| Mode | What the site gets |
|---|---|
| `minimalist` (default) | The locked neutral design system below, built from blocks |
| `shadcn` | The planner's own fonts and palette, with shadcn/ui components (next section) |
| `orza` | The same, with orza's components only (orza.rwaft.live, pinned in `registry/orza/`) |
| `off` | The planner's design, every component written by the model (older clients' `componentTools: false`) |

A job without a choice gets `COMPONENT_MODE`, then the older
`ENABLE_COMPONENT_TOOLS=true` (shadcn), then Minimalist. Follow-up changes keep
the site's own mode: a Minimalist site is one with a `design.json`.

## Minimalist

Every Minimalist site wears the same neutral shadcn/Vercel look; its identity
comes from its content. Instrument Serif and every other font but Geist are
out, and so are colours other than one brand hue and the status colours.

- **Plan** (`lib/minimal-site.ts`): one call chooses pages, the blocks each
  page is built from (with their content), nav labels a visitor would click,
  and `design.json`: `mode` (light, dark, system), `brand` (`hue` 0–360 or
  null, `use` none, accent or primary), `density` (compact, comfortable),
  `blocks`. Layouts are `site` (navbar and footer), `app` (sidebar shell) and
  `bare` (a game or tool on the whole screen).
- **Locked theme** (`lib/minimal.ts`): `src/index.css` is shadcn's neutral
  base on Tailwind v4, Geist and Geist Mono from fontsource (no Google Fonts),
  `--brand` from the hue (`oklch(0.55 0.2 h)`, dark `oklch(0.7 0.17 h)`), the
  `bg-grid` and `bg-brand-fade` backdrops. It is written again from
  `design.json` before every build, so no edit to it survives.
- **Blocks** (`lib/blocks.ts`, `registry/blocks/`): 31 page sections written
  once from shadcn primitives and token classes, taking their content as
  props. The planned ones are copied in before the pages are written; the page
  writer also has `list_blocks`, `add_block`, `list_components` and
  `get_component`. Primitives live at shadcn's own `src/components/ui/`.
- **Page rules**: the old styling guidance is not sent; the prompt ends with
  the fixed design section, after the tool descriptions.
- **Images**: `<ItemImage src={photo("stoneware teapot")} icon={CupSoda} />`.
  Before the build each `photo()` name is searched on Pexels by that name
  (`lib/photos.ts`); no key or no match shows a muted box with the item's icon.
- **Design lint** (`lib/designlint.ts`): raw colours, arbitrary values, font
  overrides, banned fonts, glow, random images (errors); emoji, banned copy
  words, internal nav labels (warnings); `design.json`'s schema. Errors go back
  to the model as up to `DESIGN_FIX_TURNS` (2) fix-up turns per file, then the
  build proceeds and the rest is logged as `[design-lint] review`. A line opts
  out with `// design-lint-ignore <rule>`. As JSON:

```bash
bun scripts/design-lint.ts <projectDir>
```

**Tests.**

```bash
bun test lib/minimal.test.ts lib/minimal-site.test.ts lib/blocks.test.ts lib/designlint.test.ts
RUN_INTEGRATION=1 bun test lib/blocks.integration.test.ts lib/minimal-site.integration.test.ts   # installs and builds
```

The worker images cache `registry/blocks/prefetch/package.json` next to the
shadcn packages (see Offline installs below).

## orza

The `orza` mode is the shadcn mode with orza's registry: the page writer gets
`list_components` and `get_component` over `registry/orza/` and a prompt asking
for orza's component wherever orza has one, its button, badge and inputs
included. Files land in `src/components/orza/` (blocks in `blocks/`, libs in
`src/lib/orza-*.ts`).

orza's theme reuses names the site defines with other meanings (its `primary`
is ink, `secondary` grey text), so every copied file has its theme variables
renamed `--orza-*` and its colour classes `bg-orza-*`, `text-orza-*`, ... The
first call adds `src/components/orza/orza.css`, imported once from
`src/index.css` in a marked block: orza's colours come from the site's palette
(ink is the foreground, the accent `sail` is the site's primary, `flare` the
focus ring), while status colours, shaders, the type scale, shadows and motion
stay orza's. The site's radius and fonts are untouched. To update the copy:
`bun scripts/sync-orza-registry.ts`. Tests: `bun test lib/orza.test.ts`,
`RUN_INTEGRATION=1 bun test lib/orza.integration.test.ts`.

## Component tools (shadcn/ui)

Each build decides for itself: this is the `shadcn` design mode (above). Older
clients send `componentTools: true`. A job without a choice falls back to
`COMPONENT_MODE` and `ENABLE_COMPONENT_TOOLS`. With the tools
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
