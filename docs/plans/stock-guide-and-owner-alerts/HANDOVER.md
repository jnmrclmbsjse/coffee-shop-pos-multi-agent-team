# Handover: stock guide and owner alerts

Created: 28 Dec 2026 · Updated: 28 Dec 2026 · Verified against: `origin/master` at `8f2bba9`

Read this first, then [PLAN.md](PLAN.md). Its progress table says what is open and what is being built. This is a personal project: nothing about it goes to shared work tools. No AI attribution in commits or pull requests. The repository is public: never commit `shop-records.private.md` or the `proof/` folder.

## How the work continues

1. The owner merges. Agents never merge and never turn on auto-merge.
2. Stock pull requests are a chain: 523, then 524, then storage, then spare stock. Each one starts from the one before. Merge them in that order with "Create a merge commit".
3. New working folders could not be created on 28 Dec, so branches share the folders `coffee-shop-pos-v2-wt-count-saving` (the stock chain) and `coffee-shop-pos-v2-wt-real-migrations` (dashboard).
4. When a screen file belongs to the other session, the new part is its own component file. It is placed after that session's branch is merged.

## Agreements with the "Project audit and fixes" session

- It holds `App.tsx`, `styles.css`, the shared parts in `ui/`, and the screens for products, items, journal, reports, dashboard, orders, cash and the trading day, on `feat/admin-pages`, `feat/take-order-ipad` and `feat/pos-menu`.
- It is building a request id for cash movements, journal entries and pay changes on `fix/safe-retries`. GCash swaps, the GCash suggestion and expense categories start after that is committed.
- This work owns `apps/api/src/inventory`, `StaffInventoryPages.tsx`, `packages/shared/src/domain.ts`, `ci.yml` and migrations from `20261228000000` onwards.

## Waiting for the owner

- Salary taken from the drawer: link to the pay record, expense only, or not offered.
- Is the daily "rent" expense the same money as the Chair ledger's suggestion?

## Test database

Docker container `ucm-counts-pg`, port 55441. Create an empty database, set `DATABASE_URL` and `TEST_DATABASE_URL` to `postgresql://postgres:postgres@127.0.0.1:55441/<name>?schema=public` and run `prisma migrate deploy`. For Playwright: load `.env.example`, build `packages/shared`, seed, and use free ports. Remove the container when the branches are merged. `scripts/tests/db-backup.test.sh` could fail by chance before pull request 520.
