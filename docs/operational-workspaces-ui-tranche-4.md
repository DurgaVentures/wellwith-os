# Modernize admin, CRM and return workspaces (tranche 4)

No changes to Firebase rules, data migration, sale cancellation, stock adjustment policy, invoice numbering, business permissions, or callable APIs. Each UI keeps the existing data sources and mutation endpoints.

- Expense Master: compact activity rail, counts, 12-category pages, search by category/subcategory, focused category editor. Switching activity clears the existing category selection so a draft cannot accidentally target the previous business unit. Existing category administration authorization is retained.
- Sales Returns: invoice search and filters remain; ten eligible invoices per page, card layout and focused allocation review. Recent 100 return records get local search and 12-record pages. Allocation, credit note, stock/restock, save and recovery logic unchanged.
- GST Invoice & Printer: compact responsive tabbed tools at narrow widths, desktop panels, search existing invoice list. Preserve selected invoice while filtering and keep pending company-save recovery visible. Printed invoice DOM and print styling remain unchanged; actual sale date and original issuance date stay separate.
- Super Admin: compact 12-user cards, searchable/paginated administrative audit, protected current account/root role preserved, existing manage modal/actions retained. No role-definition or authentication changes.
- CRM Leads: 12 visible leads per page in manager cards/table, telecaller list and calling workspace. Bulk select remains explicitly across *all filtered leads* (the old operation's exact scope), not merely the displayed page. Assignment and call outcomes remain unchanged.

Local checks: Svelte type checker 0 errors; source diff check. Browser fixtures must run on hosted Chromium before release; no production records used or mutated. Browser results pending.
