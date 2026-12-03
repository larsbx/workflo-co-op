# workflo-co-op

Workflo, a producer co-op for businesses: the public site, and **boards** for the
member businesses' work, a table-and-kanban view over biz-kit's task host.
Built with [Astro](https://astro.build) as a static site.

```sh
npm install
npm run dev        # site at /, boards at /board (proxied to TASK_HOST_URL)
npm run check      # type check
npm test           # build, then unit and page tests
npm run test:e2e   # the board in Chromium against a mock task host
```

## Boards: a lens on the biz-kit ledger

`/board` reads and writes biz-kit's task host (`apps/task_host`). It keeps no data of its own.

| Board | Task host |
| --- | --- |
| Board | Project (`/api/v1/projects`) |
| Group | Workflow the tasks came from; ad-hoc tasks go under "Other tasks" |
| Item | Task, live from the project's change feed |
| Status | The signed task lifecycle: New → Proposed → Queued → Ready → Working on it → Done (or Cancelled) |
| Subitems | Task todos |
| Suggested items | Pending "create" suggestions, accepted or declined |
| New item | A task created directly (`TaskCreatedV1`) in the inbox, under "Other tasks" |

Status isn't a free field. The status menu offers only what the host says comes
next (its own `nextStep` / `otherSteps`), and steps that need an upload or
evidence link out to the task host. Every move is prepared by the server,
decoded and checked to be exactly the command asked for, including the task
version you were looking at, and then signed with this browser's non-extractable
Ed25519 device key. A device key has to be enrolled in the task host before the
ledger accepts what it signs.

Adding items is for operators only. **New item** and the **+ Add item** row
appear only when you hold an operator grant on the board and this browser's key
is enrolled, since that's exactly what the ledger checks. The item's ID comes
from its title (`order-shipping-labels`, then `-2`…), and a due date means the
end of that day in local time. The host needs biz-kit's `create` command
action, which landed with this feature. Without it the host answers
`bad_action` and nothing is signed.

### biz-kit's browser modules, vendored

The feed view, lifecycle steps, CBOR decoding and device signing are biz-kit's
own (`apps/task_host/priv/static/app/{view,device,cbor}.js`), copied unchanged
into `src/board/bizkit/` so there's one implementation and the repo builds on
its own. `manifest.json` there records the biz-kit commit and each file's
SHA-256; the `.d.ts` files type only what the board uses.

```sh
npm run vendor:bizkit -- ../biz-kit/apps/task_host/priv/static/app   # update the copies
node scripts/vendor-bizkit.mjs --check                                # exit 1 on drift
```

`tests/vendor.test.ts` fails if a copy was edited here, and, when a biz-kit
checkout sits next to this repo (or `BIZKIT_APP_DIR` points at one), if the
copies are behind it. Change them in biz-kit, then re-vendor.

### Same origin

The board uses the task host's sign-in cookie, and the same device key as the
host's own page (IndexedDB `bizkit`), so a key enrolled there signs here too.
Both only work when the site and the task host share an origin:

- **Development:** `TASK_HOST_URL=http://127.0.0.1:4001 npm run dev`. Vite proxies `/api`, `/auth` and `/app` (the full host page the board links to).
- **Production:** serve `dist/` and the task host behind one reverse proxy, for example with Caddy:

  ```caddy
  workflo.example {
    @host path /api/* /auth/* /app /app/*
    reverse_proxy @host 127.0.0.1:4001
    root * /srv/workflo/dist
    file_server
  }
  ```

The public page (`/`) works on any static host. `/board` needs the proxy.

## Layout

| Path | What it holds |
| --- | --- |
| `src/board/model.ts` | Pure board logic: grouping, rows, filters, kanban, status menu |
| `src/board/host.ts` | The task host adapter: session, projects, feed, signed commands |
| `src/board/bizkit/` | biz-kit's browser modules, vendored unchanged, with types and a manifest |
| `scripts/vendor-bizkit.mjs` | Copies them from a biz-kit checkout, or checks for drift |
| `src/board/ui.ts` | The board's DOM |
| `src/data/membership.ts`, `src/data/site.ts` | All public-page copy, and every figure it may show |
| `src/styles/tokens.css` | Shared palette and status colours |
| `tests/board.test.ts` | Model tests on feed-shaped fixtures |
| `tests/page.test.ts` | Honesty checks on the built public page |
| `tests/vendor.test.ts` | The vendored modules are unedited and current |
| `tests/e2e/` | A mock task host (preparing commands with biz-kit's CBOR) and the Playwright run |

## Public-page rule

Copy lives in `src/data/`, and components only render it. Every dollar figure has
to be listed in `declaredAmounts`, percentages never appear, the launch notice is
always shown, and every capital item that isn't on offer is labelled "not offered".
