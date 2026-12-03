// Public-page copy outside joining and payments: the hero and the feature strip.
// Every claim describes something the board or the co-op actually does today, or
// says plainly that it opens later.

export const hero = {
  eyebrow: "A producer co-op for businesses",
  title: "Run your work together, on boards you co-own",
  lede: "Workflo gives member businesses shared boards for orders, jobs and group buys, plus dispatch, logistics and purchasing at cost as each service opens.",
  primary: { label: "Open your boards", href: "/board" },
  secondary: { label: "How joining works", href: "#joining" },
} as const;

export const features = [
  {
    title: "Boards for every workflow",
    body: "Items grouped by workflow, with status, due dates and subitems. Switch between a table and a kanban view.",
  },
  {
    title: "Signed by you, recorded for good",
    body: "Every status change is signed on your own device and written to the co-op's ledger. Nobody can quietly edit history.",
  },
  {
    title: "Suggestions you approve",
    body: "Assistants and teammates can suggest new items. Nothing joins your board until you accept it.",
  },
  {
    title: "Built to be member-owned",
    body: "Once it's formed, the co-op will belong to the businesses that use it, with its services priced at cost, not for profit.",
  },
] as const;

// The hero's sample board: illustrative rows, rendered with the app's own status
// labels and colours (src/board/model.ts), so the preview can't drift from the app.
export const sampleBoard = {
  name: "Eastside pallet co",
  group: "Pallet orders",
  rows: [
    { title: "Quote the pallet order", state: "in_progress", todos: "1/2" },
    { title: "Book the truck", state: "queued", todos: "—" },
    { title: "Invoice the bakery", state: "completed", todos: "3/3" },
    { title: "Join the packing-tape group buy", state: "proposed", todos: "—" },
  ],
} as const;
