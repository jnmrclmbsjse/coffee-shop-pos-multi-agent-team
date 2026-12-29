# End-to-end tests

QA-owned Playwright specifications belong in this directory. The root
`playwright.config.ts` starts both the NestJS API and Vite web app and runs the
suite against Chromium. No product behavior is asserted by the bootstrap.

## Browser checks on every pull request

The `browsers` job in `.github/workflows/ci.yml` runs the tests tagged
`@browsers` in Chromium and in WebKit, the engine of Safari, at the size of the
shop's iPad Air held sideways: 1180 × 734, with touch. They cover taking a
payment, reading the Charge button, the brand green staying green, and the focus
ring of a date or time field.

The job does not run after a merge, so a browser test can never stop a release.
A failed run keeps its traces for 7 days, as `browser-checks-<engine>` on the
page of the run.

To run the same set here, with the root `.env` made from `.env.example` and the
database migrated and seeded:

```bash
pnpm --filter @coffee-shop/shared build
pnpm exec playwright install chromium webkit
export E2E_STAFF_PASSWORD='<SEED_STAFF_PASSWORD from .env>'
export E2E_ADMIN_PASSWORD='<SEED_ADMIN_PASSWORD from .env>'
pnpm e2e:browsers                    # both engines, one after the other
pnpm e2e:browsers --project=webkit   # one engine
```

- Use a database you can lose: the tests delete every business day and order.
- Stop any app already on ports 3000 and 5173, or the tests use that one.
- Keep `AUTH_COOKIE_SECURE=false` from `.env.example`. WebKit refuses a Secure
  cookie on `http://localhost`, so without it nobody can sign in.
- To add a test, tag it: `test.describe('…', { tag: '@browsers' }, …)`. Keep the
  set small. If its file sets a viewport, use `tillViewport` from
  `fixtures/till-viewport.ts`, because the file's own size wins.
