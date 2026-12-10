# Live test runbook (ENGINE-V2 Phase 4 §4.4)

Steps the owner does in Xero, one scenario at a time. All eight businesses are **invented sample data**; their
names end in "(sample)". Done when at least S1–S4 have been run live and recorded in `docs/live-test-results.md`.

## Before you start (once)
1. Download Xero's five import templates into `fixtures/xero-import-templates/` (see the README there), then run
   `pnpm scenarios:build`. Each `scenarios/<id>/xero-import/` now holds numbered CSV files.
2. Xero's free plan allows FlowStack **5 connected businesses in total**. In FlowStack → Settings (or Xero →
   Connected apps), disconnect old test businesses first.

## Per scenario
1. **Create a fresh Xero trial organisation** (UK, financial year end **31 March**), named like the scenario's
   business, e.g. "Brightside Homeware Ltd (sample)". Don't use the Demo Company: its own data mixes in (fine for a
   quick look, but results won't match exactly).
2. **Import, in this order** (file numbers match):
   1. `1-chart-of-accounts.csv` (Chart of accounts → Import)
   2. `2-contacts.csv`
   3. `3-opening-balances-journal.csv` (Manual journals → Import)
   4. `4-bills.csv`, then **approve the bills** if they arrive as drafts (Bills → Draft → select all → Approve)
   5. `5-sales-invoices.csv`, then approve them the same way
   6. `6-monthly-journals.csv`, then post the journals if they import as drafts
3. **Connect it in FlowStack** (invite code if `ACCESS_MODE=invite`), wait for the first refresh to finish.
4. **Run the check:** dev rail → **Checks** (`/admin/scenarios`), choose the scenario and the business →
   result table. Or from a terminal: `pnpm scenario:check <id> --org <orgId>`.
   Open the Engine panel on each flagged line ("Open line" in the table).
5. **Record** in `docs/live-test-results.md`: pass/fail per check, differences from offline (`pnpm scenario:offline <id> --verbose`),
   and screenshots of the Engine panel.
6. **Disconnect** the test business when done.

## Differences to expect between live and offline (not engine bugs)
- **No payments are imported**, so imported sales invoices and bills stay unpaid: live debtors and creditors are
  larger than offline, and the bank balance isn't the offline one. Checks on debtor/creditor lines may differ.
- **Manual journals can't use bank or system accounts** in Xero, so every journal balances against
  `9990 Scenario Clearing (sample)`, which appears on the live balance sheet only.
- Tax is "No VAT" on every line so amounts match offline.
- Other differences usually mean a parsing or mapping problem: record them.

## Scenarios
| ID | Business | What it tests |
|---|---|---|
| S1 `ecom-no-stock` | Brightside Homeware Ltd | stock building up, no inventory app; A2X / Link My Books offered |
| S2 `saas-debtors` | Lumenfold Software Ltd | debtor days 38 → 55, no collections app |
| S3 `payroll-journals` | Harbour & Hearth Ltd | payroll by journal, Deputy paid; payroll apps that work with Deputy first |
| S4 `well-covered` | Quillstone Consulting Ltd | Dext, Pleo, BrightPay: no flags on their lines |
| S5 `one-off-legal` | Fernmoor Design Studio Ltd | one £40k legal bill → one-off note, band drop |
| S6 `lapsing-pleo` | Tidewater Events Ltd | Pleo stops after September → "Still using Pleo?" |
| S7 `miscoded-software` | Ashgrove Analytics Ltd | software bills in General Expenses; nothing flagged high |
| S8 `unknown-supplier` | Pennant Robotics Ltd | unknown software vendor billed monthly → review queue |
