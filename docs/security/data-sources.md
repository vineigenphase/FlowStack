# Data sources and the basis for using them (SECURITY-BUILD Phase 4)

Written 14 Dec 2026. Covers data we didn't create ourselves and that isn't the customer's own ledger (that's in `data-inventory.md`). The **terms basis** column says why we think we may use it; items marked *to confirm* need the owner or a lawyer before certification.

| Source | What we take | How | Where it lives | Terms basis |
|---|---|---|---|---|
| **Customer's Xero ledger** | reports, accounts, contacts, bills/bank totals | Xero API, read-only scopes, per connected business | tenant tables (`data-inventory.md`) | Xero Developer Platform Terms (2 Mar 2026). No AI/ML training (CLAUDE.md §2); inference only, with the business's `ask_ai` consent before anything goes to an AI provider (terms 7(b)(ii)). |
| **Xero App Store listing pages** (apps.xero.com) | app name, description, categories, ratings and review counts, published prices, awards, regions | `scripts/catalogue/fetch_xero_listings.py`: public pages, read-only, robots.txt allows them, 1 s between requests. The listing pricing endpoint was **not** used (blocked by the permission check, 18 Nov) | `data/xero-apps/`, `xero_app_listings` | Owner decision 18 Nov 2026 (collect from public listing pages) and 23 Nov (descriptions and ratings OK to use). *To confirm:* the Xero App Store terms on reuse of listing content, ideally in writing from Xero's partner team before certification. |
| **Vendor websites** (pricing, integrations, security pages) | published prices, plan names, integrations, certifications, with a quote and source URL | `pnpm crawl` / `crawl:probe` (`lib/crawl`), FlowStackBot User-Agent, robots.txt respected; extraction by Tavily Extract or our parser, then Claude extracts facts from the page text | `crawl_pages`, `app_facts` (each fact keeps `source_url` and `checked_at`) | Public pages, facts only (prices, features), shown with the source and date, no copying of vendor text beyond a short quote. Vendors may claim and correct their listing (CLAUDE.md §6). |
| **Companies House** | vendor company age, status, ownership changes | Public data API with our key (`lib/vendors/companies-house.ts`) | `app_facts` (`checked_by = companies_house`) | Open Government Licence v3.0 (Companies House public data). Attribution: "Contains public sector information licensed under the Open Government Licence v3.0", *to add* to the vendor dossier page. |
| **ECB euro reference rates** | daily FX rates to convert non-£ prices | Fetched by hand into `catalog/fx-rates.yaml` (source URL and date inside) | repo | ECB reference rates are free to reuse with the source credited (the file names it). |
| **Mayday CFO Techstack map** | a checklist of app **names** only | Read by a person; nothing fetched or copied | `catalog/apps.yaml` (79 apps) | Reference only. **No scraping** of Mayday or G2 (CLAUDE.md §2 rule 4). |
| **Sample data** | invented businesses, reviews and prices for demos | Written by us | `sample = true` rows, fixtures | Labelled "sample" wherever shown (CLAUDE.md §2 rule 7). |
| **Fonts** | Inter, IBM Plex Mono | `next/font/google` (self-hosted at build) | build output | SIL OFL 1.1 (`third-party-licences.md`). |

## Not used
- Xero logos and the "Sign in with Xero" button are used only as Xero's brand guidelines allow; checked in Phase 7.
- No other images or icons from third parties (the UI has no icon set; CLAUDE.md visual system).
