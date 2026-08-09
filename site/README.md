# The landing page

Live at [anurieli.github.io/snagboard](https://anurieli.github.io/snagboard/).
Deployed by [`.github/workflows/pages.yml`](../.github/workflows/pages.yml) on
every push to `main`, behind the test suite and the e2e run.

**Moving it to a custom domain** takes three steps in this order, and skipping
the last one leaves every asset 404ing: point the domain's DNS at GitHub Pages,
set the custom domain in the repo's Pages settings, then delete the `SITE_BASE`
repository variable. `SITE_BASE` is `/snagboard/` only because the site is
currently served from a project path rather than a domain root.

```bash
npm ci --prefix site
npm run dev --prefix site
```

## What makes this page different from a marketing site

It runs the library. snagboard's server has no Node dependencies:
`createSnagHandler` takes a Web `Request` and returns a `Response`, and
`memoryStore` is two Maps. So [`src/demo.ts`](src/demo.ts) starts the real
handler in the browser tab and hands the adapter an injected `fetch` that calls
it directly. Nothing goes to a network. Every report a visitor files is triaged,
held, and deduplicated by the same code an installed copy runs.

Two consequences worth knowing before you change anything here:

**The page compiles `../src`, not the npm build.** The Vite aliases point at
source, so the demo can never show a stale version, and a type error anywhere in
the library fails the site build. React is deliberately absent from
`package.json` and resolved from the repo root, because two React copies in one
tree means every hook throws.

**The copy makes testable promises.** The page tells visitors to type a specific
sentence and watch it get linked to an earlier report. That is a claim about the
0.62 similarity threshold in `core/dedupe.ts`, and the first draft of it was
wrong: the seeded report was long enough that the suggested phrase scored 0.443
and filed as a fresh bug in front of the reader. So the sentences and the seed
data both live in [`src/promises.ts`](src/promises.ts), and
[`tests/site.test.ts`](../tests/site.test.ts) asserts they still behave as
advertised. If you reword a seed or retune a threshold, that test tells you the
demo started lying.

## Theming

The widget is pinned to snagboard's dark palette in `src/site.css`. Note the
selector is `:root .sb` and not `:root`: the defaults are declared on `.sb`
itself, and a custom property set on an element always beats one inherited from
an ancestor. See the Styling section of
[`docs/configuration.md`](../docs/configuration.md).
