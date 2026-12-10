# Xero import templates (download them; don't type them)

`pnpm scenarios:build` copies the header row of each template here into the scenario CSVs and fills the columns it
knows by name. A required (`*`) column it can't fill stops that file, so a change to Xero's template is caught
instead of silently producing a file Xero rejects. ENGINE-V2 §4.2: **headers must come from Xero's current
templates, never guessed.**

Download each from a Xero trial organisation (UK) and save it here under this exact name:

| Save as | Where in Xero |
|---|---|
| `chart-of-accounts.csv` | Accounting → Chart of accounts → Import → "Download template file" |
| `contacts.csv` | Contacts → All contacts → Import → "Download template file" |
| `bills.csv` | Business → Bills to pay → Import → "Download template file" |
| `sales-invoices.csv` | Business → Invoices → Import → "Download template file" |
| `manual-journals.csv` | Accounting → Advanced → Manual journals → Import → "Download template file" |

(Menu names move around; if one isn't where the table says, search Xero Central for "import <thing>".)

Then run `pnpm scenarios:build`; each `scenarios/<id>/xero-import/` gets numbered files in import order.
If it reports a required column it can't fill, tell Claude the column name; the mapping lives in
`lib/scenarios/xero-import.ts` (fields are matched by name, e.g. `*Tax Code` → `taxcode`).
