# workflo-co-op

Public site for Workflo, a producer co-op for businesses. Built with [Astro](https://astro.build) as a static site.

```sh
npm install
npm run dev     # local preview
npm test        # build, then check the built page
```

## Layout

| Path | What it holds |
| --- | --- |
| `src/data/membership.ts` | All joining and payments copy, and every figure the page may show |
| `src/components/` | `JoinSteps`, `Payments`, and `PointList` (the shared headed-list block) |
| `src/pages/index.astro` | The page: header, launch notice, sections |
| `tests/page.test.ts` | Checks on the built HTML |

## The rule the tests enforce

Copy lives in `src/data/membership.ts`; components only render it. Every dollar figure on
the page has to be listed in `declaredAmounts`, percentages never appear, the launch
notice is always shown, and every capital item that isn't on offer is labelled
"not offered". To change a term, edit the data file and nothing else.
