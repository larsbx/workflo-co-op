// Single source for the joining and payments copy. Components render this; they
// don't add claims of their own. Every figure must be listed in declaredAmounts
// (tests/page.test.ts enforces it), so changing a term is one edit here.
//
// Source: the co-op's capital and at-cost decisions (2026-11-07, 2026-11-13).

export const annualContribution = 250;
export const declaredAmounts = [annualContribution] as const;

export const launchNotice =
  "Workflo is still forming. It isn't a legal cooperative yet, and nothing on this page is an offer of shares, investment, financing or any other financial product.";

export const joinSteps = [
  {
    title: "Tell us about your business",
    body: "Workflo is for producing businesses: you join as a business, not as an individual shopper.",
  },
  {
    title: "We verify the business",
    body: "We check that it's a real, operating legal business, and record who can act for it. Each person gets only the authority you give them.",
  },
  {
    title: "You're admitted as a member",
    body: "One business, one membership. Voting rights are set in the co-op's charter.",
  },
  {
    title: "Pay the annual contribution",
    body: `$${annualContribution} a year. What it does and doesn't buy is below.`,
  },
  {
    title: "Start using the services",
    body: "Post what you need, get quotes from other members, buy together, and book dispatch and logistics as each service opens.",
  },
] as const;

export const contribution = {
  headline: `$${annualContribution} a year`,
  points: [
    "It's how members build the co-op's shared capital. The plan is for it to buy co-op shares priced at net asset value, once the charter and legal paperwork are in place. Until then, no shares are issued.",
    "It isn't a deposit or a loan, and it isn't refundable as cash. Shares can lose value as well as gain it.",
    "No dividend is promised, and the co-op doesn't promise to buy shares back.",
    "You decide each year whether to renew. What happens to your shares when you leave is set in the charter.",
  ],
} as const;

export const atCost = {
  headline: "Services at what they actually cost",
  points: [
    "Dispatch, logistics, marketplace access, group purchasing and goods are priced at full cost: the direct cost plus a fair share of staff, insurance, maintenance, equipment replacement, compliance and technology.",
    "No commission, and no markup to make the co-op money.",
    "If the real cost comes in under what you paid, the difference is settled up under a published cost policy. An overcharge never funds unrelated projects.",
    "When you buy goods from another member, you pay that member, on their terms. That money is theirs, not co-op revenue.",
  ],
} as const;

export const separateBooks = {
  headline: "Each kind of money has its own books",
  items: [
    "Annual contributions",
    "Payments for services",
    "Shared equipment the co-op owns",
    "Reserves for replacing equipment and covering risk",
    "Any member financing",
    "Any payments back to members",
  ],
  note: "These are never pooled into one balance, and nothing is paid out to members until the legal, tax and solvency checks for it are done.",
} as const;

export const notYetOffered = [
  {
    title: "Interest-free business financing",
    body: "Being looked at. Not offered.",
  },
  {
    title: "Co-owning equipment with your business",
    body: "Being designed. Not offered.",
  },
  {
    title: "Extra investment in the co-op",
    body: "Not offered.",
  },
] as const;

export const notYetNote =
  "None of these is offered, and we take no applications or commitments for them. Each would need its own legal review and its own documents first.";
