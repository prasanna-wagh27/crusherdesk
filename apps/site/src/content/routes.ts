// Every public page, as an English/Marathi pair. Base.astro writes hreflang links from this
// and src/pages/sitemap.xml.ts builds the sitemap from it, so a new page only needs adding here.
// `updated` is the date the page's content last changed meaningfully (sitemap <lastmod>).
export interface Route {
  en: string;
  mr: string;
  updated: string;
}

export const ROUTES = {
  home: { en: "/", mr: "/mr/", updated: "2026-12-11" },
  pune: { en: "/pune/", mr: "/mr/pune/", updated: "2026-12-11" },
  nashik: { en: "/nashik/", mr: "/mr/nashik/", updated: "2026-12-11" },
  ahilyanagar: { en: "/ahilyanagar/", mr: "/mr/ahilyanagar/", updated: "2026-12-11" },
  satara: { en: "/satara/", mr: "/mr/satara/", updated: "2026-12-11" },
  kolhapur: { en: "/kolhapur/", mr: "/mr/kolhapur/", updated: "2026-12-11" },
  sambhajinagar: {
    en: "/chhatrapati-sambhajinagar/",
    mr: "/mr/chhatrapati-sambhajinagar/",
    updated: "2026-12-11",
  },
  mumbai: { en: "/mumbai/", mr: "/mr/mumbai/", updated: "2026-12-11" },
  challan: { en: "/challan-software/", mr: "/mr/challan-software/", updated: "2026-12-11" },
  billing: { en: "/billing-software/", mr: "/mr/billing-software/", updated: "2026-12-11" },
  trip: { en: "/trip-entry-software/", mr: "/mr/trip-entry-software/", updated: "2026-12-11" },
  ledger: { en: "/customer-ledger/", mr: "/mr/customer-ledger/", updated: "2026-12-11" },
  cashbook: { en: "/cash-book/", mr: "/mr/cash-book/", updated: "2026-12-11" },
  royalty: { en: "/royalty-register/", mr: "/mr/royalty-register/", updated: "2026-12-11" },
  challanFormat: { en: "/challan-format/", mr: "/mr/challan-format/", updated: "2026-12-11" },
  billFormat: { en: "/bill-format/", mr: "/mr/bill-format/", updated: "2026-12-11" },
  brass: { en: "/brass-calculator/", mr: "/mr/brass-calculator/", updated: "2026-12-11" },
} satisfies Record<string, Route>;

export type RouteKey = keyof typeof ROUTES;
