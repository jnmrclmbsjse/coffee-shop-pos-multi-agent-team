# Deployment — AWS Go-Live Runbook

Status: **live**. The AWS resources exist since 3 August 2026, and releases go
through the Deploy workflow (§7). This is the living reference for running and
releasing the Coffee Shop POS on AWS. Update it in the same pull request as the
change it describes.

Reviewed against the code on 28 December 2026. The AWS console and
`pulumi stack output` are the source for the values themselves.

To release, go back a version, restore a backup or update the server, go
straight to §7.

Related: [ADR 0001](../docs/adr/0001-initial-stack.md) (hosting shape origin),
[ADR 0009](../docs/adr/0009-deployment-architecture.md) (this decision — accepted).

---

## 0. Status

**Working**
- The Pulumi program in `infra/` is applied. Changes go through
  `.github/workflows/infra.yml` (§5).
- `.github/workflows/deploy.yml` releases the website and the API (§7).
- Nightly backups, and a backup before every migration (§7).
- Three checks email the owner: Backup check, Uptime check, and any failed
  Deploy run.

**Practise now and then:** the restore drill and the drill of going back to an
earlier version (§7). Keep the results in your own notes.

---

## 1. Why this shape

The app is two deployables (NestJS API, static Vite SPA) plus Postgres, used by
**at most 3 people** (single shop, one more branch planned later). Every choice
below optimizes for lowest sane cost and maximum learning value over
best-practice-at-scale — load balancing, autoscaling, multi-AZ, and managed
HA are deliberately **not** done here; each section says what you'd do instead
if this ever needed to scale.

| Decision | Choice | Trade-off accepted |
|---|---|---|
| Compute | Single EC2 `t4g.small` (Graviton), Docker Compose | No HA/managed backups; we own OS patching + backups (both in §7). Single point of failure: acceptable for 3 internal users. |
| Region | `ap-southeast-1` (Singapore) | Chosen for a Philippines-based shop — lowest-latency mature AWS region for dynamic API calls from there. The WAF WebACL still pins to `us-east-1` regardless (a CloudFront-only AWS quirk), isolated behind its own provider alias in `infra/edge.ts` — unaffected by this choice. Set in `infra/Pulumi.prod.yaml`, not hardcoded in the Pulumi program. |
| Edge / TLS | CloudFront + AWS WAF | ~$5–10/mo for WAF. |
| IaC | Pulumi (TypeScript) | Less industry-ubiquitous than Terraform, but same language as the rest of the repo — least context-switch for this team. |
| Deploy trigger | Agent triggers GitHub Actions (OIDC) | One pipeline to build up front; gains reproducibility, audit trail, no long-lived AWS keys anywhere. |
| Domain | `ucm.junmarjose.dev` (`customDomain` in `infra/Pulumi.prod.yaml`) | ACM cert in `us-east-1`, attached as a CloudFront alias; DNS is hosted outside AWS, so records are added by hand. Replaced the expired `app.knostra.fun` — to change it again, follow the two-phase cutover documented on `attachCustomDomain` in `infra/config.ts`. |

**Cost estimate:** EC2 t4g.small ~$12/mo (or t4g.micro on free tier, RAM-tight)
+ EBS ~$2 + WAF ~$6 + CloudFront/S3/SSM pennies ≈ **$15–25/mo** (~$8–12/mo on
free tier). The usual AWS cost trap — a NAT Gateway (~$32/mo alone) — is
avoided entirely by using the default VPC's public subnet with a locked-down
security group instead of a private subnet.

---

## 2. Target architecture

```
Browser
  │  HTTPS (CloudFront's cert satisfies the Secure cookie flag)
  ▼
CloudFront (ucm.junmarjose.dev, ACM certificate)
  + AWS WAF WebACL: AWS managed common ruleset + rate-based rule (e.g. 1000 req / 5 min / IP)
  │  cache: SPA static assets = cached;  /api/* = CachingDisabled, forward Cookie + all methods
  ▼
EC2 t4g.small  (public subnet, DEFAULT VPC — no NAT gateway, no SSH inbound)
  Security Group: inbound :80 ONLY from the AWS-managed CloudFront prefix list; egress open
  Managed exclusively via AWS SSM Session Manager (instance role) — port 22 closed
  ├─ nginx        → serves the SPA at  /   ;  proxies  /api/*  → api:3000  (strips /api prefix)
  ├─ API container (:3000, `node dist/main.js`)
  └─ Postgres container (data in a Docker volume on the server's own disk)
```

**Why same-origin:** the SPA and API share one origin, the site's domain.
The SPA is built with `VITE_API_URL=/api` (a **relative** path, not baked to any
absolute host). This removes CORS entirely and lets the `ucm_admin_session`
auth cookie stay `SameSite=Lax; Secure; HttpOnly` — the strongest posture
achievable without extra work. Cross-origin (`SameSite=None`) is only needed if
SPA and API ever live on different hosts: avoid that scenario if possible. It
would also need a change in `apps/api/src/auth/cross-site.ts`, which refuses
changes sent from another site.

**SPA cache rule:** nginx sends `Cache-Control: no-cache` on `index.html`,
including when a client-side deep link falls back to that entry document. The
entry document must therefore be revalidated rather than reused at the edge;
otherwise CloudFront can retain a different stale build for every deep-link
path. Do not apply this rule to `/assets/`: Vite's content-hashed assets should
remain long-lived and cacheable. Each deployment also invalidates `/*` once to
clear entry documents cached under deep paths by older deployments.

**If this ever needs to scale past ~3 users:** move Postgres to RDS (managed
backups/patching), API to ECS Fargate behind an ALB (horizontal scaling, but
note the login throttle is in-memory per-instance — see §7), and add a NAT
gateway or VPC endpoints for private-subnet egress. None of that is needed today.

---

## 3. Secrets & configuration

All production secrets live in **AWS SSM Parameter Store** as `SecureString`
values (standard parameters are free — no Secrets Manager cost). The EC2
instance role has read access scoped to this app's parameter path only.
Nothing sensitive is committed to git or stored on any laptop.

| Parameter | Purpose | Source of truth |
|---|---|---|
| `/coffee-shop-pos/prod/JWT_SECRET` | JWT signing (≥32 chars, enforced by `apps/api/src/auth/auth.module.ts`) | generated once, stored only in SSM |
| `/coffee-shop-pos/prod/DATABASE_URL` | Postgres connection string | generated once (strong password — never `postgres:postgres`) |
| `/coffee-shop-pos/prod/SEED_ADMIN_USERNAME` / `SEED_ADMIN_PASSWORD` | first admin account (seed-only provisioning per ADR 0002) | operator-chosen, strong password |
| `/coffee-shop-pos/prod/SEED_STAFF_USERNAME` / `SEED_STAFF_PASSWORD` / `SEED_STAFF_PIN` | first staff account | operator-chosen; **do not use the default PIN `0000`** |
| `/coffee-shop-pos/prod/WEB_ORIGIN` | CORS allowlist (same-origin makes this moot, but the API still enforces it) | the site address, first in the list if there are several |
| `/coffee-shop-pos/prod/ORIGIN_VERIFY_SECRET` | optional: the secret header between CloudFront and nginx (§7), 32 to 128 letters and digits | `openssl rand -hex 32`, kept in SSM. While CloudFront sends it, it is also in the CloudFront settings and, encrypted, in the Pulumi state |
| `/coffee-shop-pos/prod/ORIGIN_VERIFY_ENFORCE` | optional: `on` or `off` (§7) | operator |
| `AUTH_COOKIE_SECURE` | must be unset/true in prod (defaults secure unless explicitly `false`) | compose env, not a secret |
| `AUTH_COOKIE_SAME_SITE` | `lax` (same-origin deploy) | compose env, not a secret |

At deploy time, the EC2 instance renders these into the compose env file by
reading SSM (`deploy/remote-deploy.sh`). The seed creates the first administrator and
the first staff account, and runs **once**, on an empty database. In production
it refuses to run when any account exists, because it would reset those
accounts' passwords and could open a business day. A run that fails changes
nothing and can be repeated. Add staff accounts and replace their passwords and
PINs on the Staff page (ADR 0012, ADR 0016).

To replace a lost **administrator** password, run this on the server as root, in
`/opt/coffee-shop-pos`. It asks for the new password (at least 12
characters) without showing it:

```bash
bash -c 'IFS= read -rsp "New password: " P; printf %s "$P" | docker compose exec -T api node dist/reset-admin-password.js "$1"' reset ADMIN_USERNAME
```

It does not end sessions that are already open (ADR 0016 §7), and it does not
lift a block after too many wrong passwords. Wait up to 15 minutes, or lift all
blocks at once with `docker compose restart api nginx`.

---

## 4. Go-live prerequisite checklist

### App-code prerequisites (route to Tech Lead → Dev; the deploy agent is read-only on app code)

**All satisfied as of 2026-08-16** (issue #235, closed). The Release/Deploy role
re-verifies these in the checked-out repo before every deploy, so keep this list
accurate — a stale entry here is a tripwire in an automated lane, not just a
stale document.

- [x] `apps/api/Dockerfile` copies `prisma/` into the runtime image
  and `apps/api/package.json` defines
  `db:migrate:deploy` = `prisma migrate deploy`. Migrations
  run in the container.
- [x] `helmet()` applied in `apps/api/src/configure-app.ts`.
- [x] `app.set('trust proxy', 2)` in `apps/api/src/configure-app.ts`: CloudFront
  and nginx each add an address to `X-Forwarded-For`. Sign-in limits use the
  visitor's own address, so change this number if a proxy is added or removed.
- [x] Every sensitive controller declares `@UseGuards(...)`.
  `apps/api/src/auth/route-access.spec.ts` lists who may use each route and
  fails for a new route that is not in the list.
- [x] The SPA build passes `VITE_API_URL=/api` explicitly
  (`build-spa` in `.github/workflows/deploy.yml`): Vite does **not** read the repo-root
  `.env` (only `apps/web/.env*`), so this must never be assumed from the root.

### Ops/config prerequisites (for a new server)

- [ ] Strong `JWT_SECRET` (≥32 chars), Postgres password, `SEED_ADMIN_PASSWORD`
  and staff PIN (not `0000`) in SSM (§3).
- [ ] Do not set `AUTH_COOKIE_SECURE=false`; keep `AUTH_COOKIE_SAME_SITE=lax`;
  `WEB_ORIGIN` = the site address.
- [ ] Run the first-boot seed once after migrations (`prisma/seed.ts`; it
  refuses a second run).

---

## 5. Infrastructure as code (`infra/`, Pulumi TypeScript)

Pulumi project provisioning, in the default VPC (no custom networking needed
at this scale):

- EC2 `t4g.small` + an IAM instance profile granting: SSM managed-instance core
  (for Session Manager — no SSH), read access to this app's SSM parameter path,
  S3 read on the SPA bucket, and S3 read and write (no delete) on the backup
  bucket.
- Security group: inbound `:80` only from the **AWS-managed CloudFront prefix
  list** (`com.amazonaws.global.cloudfront.origin-facing`); no inbound `:22`.
  All administration is via SSM Session Manager.
- S3 buckets: one for the SPA static build and the deploy files (private; the
  server copies them to its own disk), one for Postgres backups.
- CloudFront distribution: one origin (the EC2/nginx), cache
  policy caching SPA assets and bypassing `/api/*` (forward `Cookie` header +
  all HTTP methods to preserve auth + writes).
- AWS WAF WebACL attached to the CloudFront distribution: AWS Managed Common
  Rule Set + a rate-based rule (start at ~1000 req/5min/IP; tune down if abuse
  is observed — this is the primary defense against cost-ramp from an exploit
  or crawler).
- SSM `SecureString` parameters (see §3) are created by hand, not by Pulumi.
- GitHub OIDC identity provider + **two** scoped IAM roles, both trusted only
  for this repo + the `master` branch, holding no long-lived AWS keys:
  - `deployRole` — narrow, used by `.github/workflows/deploy.yml` for every
    app deploy (upload the SPA build, run one SSM command).
  - `infraRole` — broader, used by `.github/workflows/infra.yml` for every
    infra change after the bootstrap apply below (it needs to create/modify
    EC2, IAM, S3, CloudFront, and WAF resources, since that's what standing
    up or changing this stack means). See `infra/oidc.ts` for the accepted
    trade-off note on this role's IAM scope.

### 5a. Bootstrap (one-time, not repeatable through CI)

`infra.yml` can only assume `infraRole` via GitHub OIDC if that OIDC provider
already exists in AWS — but creating it is itself one of the things the very
first `pulumi up` does. Something has to authenticate that one bootstrap run
differently.

**Chosen approach: a throwaway local Docker container** (`infra/Dockerfile.bootstrap`),
built and run once on the operator's machine, using a short-lived IAM access
key that's deleted right after. We tried AWS CloudShell first — it kept
hitting that environment's tiny (~1 GB) persistent-storage quota (see the
superseded troubleshooting log at the bottom of this section for the full
trail) — so this replaced it. The container is ephemeral (`docker run --rm`)
and the only thing that persists afterward is what actually lands in AWS and
Pulumi Cloud; nothing is installed on the host beyond Docker itself, which was
already there.

**A. Create a dedicated IAM admin user (one-time, do not use root day-to-day)**

1. Sign in to the AWS Console as the **root user** (only for this step).
2. Go to **IAM → Users → Create user**. Name: `bootstrap-admin`. Check
   "Provide user access to the AWS Management Console" and set a password
   (console access isn't strictly needed for the Docker path, but is handy
   for looking at the account in a browser).
3. Permissions: attach the AWS-managed policy **`AdministratorAccess`**
   directly (this is a solo-operator account, not a shared enterprise one —
   see the accepted trade-off note in `infra/oidc.ts`).
4. Finish creating the user. **Turn on MFA for this user** (IAM → Users →
   `bootstrap-admin` → Security credentials → Assign MFA device — an
   authenticator app on your phone is the quickest option).
5. **Sign out of the root user.** Root stays locked away from here on.
6. On the same user, go to **Security credentials → Access keys → Create
   access key**, use case "Command Line Interface (CLI)", acknowledge the
   warning, create it, and copy both the **Access Key ID** and **Secret
   Access Key** (shown once). This key is used only as an env var for the
   container run in step D — never written to a file, never committed — and
   gets deleted in step G once bootstrap succeeds.

**B. Get a Pulumi Cloud account + token**

1. Sign up free at [app.pulumi.com](https://app.pulumi.com) (or log in with
   GitHub).
2. Go to **Account (your avatar, top right) → Personal Access Tokens → Create
   token** (NOT "OIDC issuers" — that's a different feature, for letting
   Pulumi Cloud trust other systems via OIDC). Name it e.g.
   `coffee-shop-pos-bootstrap`, copy the value — you'll use it in step D, and
   again later as a GitHub Actions secret (§7).

**C. Build the bootstrap image**

```sh
cd infra
docker build -f Dockerfile.bootstrap -t coffee-shop-pos-bootstrap .
```

This installs Node (from the `node:24-bookworm` base), Pulumi CLI, and AWS CLI
into a throwaway image — nothing here touches the host.

**D. Run it, mounting `infra/` straight from your machine**

```sh
docker run -it --rm \
  -v "$(pwd):/workspace" \
  -e AWS_ACCESS_KEY_ID=<paste from step A.6> \
  -e AWS_SECRET_ACCESS_KEY=<paste from step A.6> \
  -e AWS_DEFAULT_REGION=ap-southeast-1 \
  -e PULUMI_ACCESS_TOKEN=<paste from step B> \
  coffee-shop-pos-bootstrap bash
```

You're now in a shell inside the container, with `infra/` mounted at
`/workspace` (so `npm install` there also updates the lockfile on your host —
that's expected and fine to commit afterward).

**E. Verify identity, then apply**

```sh
aws sts get-caller-identity     # confirm this is bootstrap-admin, not root
pulumi login                   # picks up PULUMI_ACCESS_TOKEN — no interactive prompt
npm ci
pulumi stack init prod
pulumi up                      # review the full diff, then type "yes" to confirm
```

`pulumi up` shows everything it's about to create before creating anything —
read it once before confirming. This is also the point real AWS cost starts
accruing (~$15–25/mo, §1).

**F. Wire the outputs into GitHub**

```sh
pulumi stack output
```

In **Settings → Secrets and variables → Actions**, set two **variables**:
`AWS_REGION` and `SITE_URL` (= `siteUrl`). Set these as **secrets**:
`AWS_DEPLOY_ROLE_ARN` (= `githubDeployRoleArn`), `AWS_INFRA_ROLE_ARN` (=
`githubInfraRoleArn`), `EC2_INSTANCE_ID` (= `ec2InstanceId`), `SPA_BUCKET` (=
`spaBucketName`), `API_REPOSITORY_URL` (= `apiRepositoryUrl`),
`CLOUDFRONT_DISTRIBUTION_ID` (= `cloudfrontDistributionId`), `BACKUPS_BUCKET`
(= `backupsBucketName`) and `PULUMI_ACCESS_TOKEN` (the same token from step B).

**G. Tear down the bootstrap credential**

Exit the container (`exit` — it's `--rm`, so it's already gone). Back in the
AWS Console: **IAM → Users → `bootstrap-admin` → Security credentials →
Access keys → Delete** the key created in step A.6. It was only ever needed
for this one run — every infra change from now on authenticates via OIDC
through `.github/workflows/infra.yml`, not this key. (Keep the
`bootstrap-admin` *user* itself — it's your one standing console-login admin
account, protected by its password + MFA, not something to delete.)

**After this one run, never install anything locally again** — every future
infra change goes through `.github/workflows/infra.yml`
(`workflow_dispatch`, `preview`/`up`), and every app deploy through
`.github/workflows/deploy.yml`, both via OIDC.

**State backend note:** `pulumi login` with a Pulumi Cloud token is the state
store — no S3 bucket to bootstrap, no locking to manage by hand. The
trade-off (state lives with a third party, not inside your AWS account) is
accepted for this scale; a self-managed S3 backend is the AWS-native
alternative if that's ever revisited.

**Troubleshooting note — the real root cause of the whole earlier CloudShell
mystery, found once Docker actually surfaced the real error:**
`error: Missing required configuration variable
'coffee-shop-pos-infra:region'`. A genuine bug in `infra/config.ts`: it had
`const config = new pulumi.Config();` — with **no** namespace argument,
`pulumi.Config()` defaults to the **current project's own** namespace
(`coffee-shop-pos-infra`, from `Pulumi.yaml`'s `name:`), not the `aws:`
namespace. So `config.require("region")` was looking for a
`coffee-shop-pos-infra:region` key that was never set — only `aws:region` was
ever set (a completely different namespace), and the AWS provider already
resolves `aws:region` on its own for every resource, so this export served no
purpose. This is almost certainly the exact same crash that produced
CloudShell's generic `Program exited with non-zero exit code: -1` all along —
CloudShell's `pulumi up` just never surfaced the real message the way Docker
did. Fix applied: deleted the dead `awsRegion` export from `config.ts`
entirely.

**Troubleshooting note — invalid GitHub OIDC thumbprint:**
`error: ... expected length of thumbprint_list.0 to be in the range (40 -
40), got 6938fd4d98bab03faadb97b34396831e3780aea` — that hardcoded value in
`infra/oidc.ts` was hand-transcribed from memory and turned out to be only 39
characters (a SHA-1 thumbprint must be exactly 40 hex chars) — exactly the
"verify it is still current" risk the code comment had already flagged, just
realized as a length error instead of a content one. Rather than guess a
corrected value for a security trust anchor, fixed properly: added
`@pulumi/tls` and now fetch the live certificate's thumbprint at apply time
via `tls.getCertificateOutput({ url: "https://token.actions.githubusercontent.com" })`
— the same method AWS's docs describe doing manually via `openssl`, done as
code instead of a hardcoded string. This also means it self-updates if
GitHub ever rotates the certificate again.

**Troubleshooting note — non-ASCII character in a security group description:**
`error: ... Value (Coffee Shop POS origin — HTTP from CloudFront only, no
SSH) for parameter GroupDescription is invalid. Character sets beyond ASCII
are not supported.` — the em dash (`—`) in `infra/network.ts`'s security
group `description` field tripped this; several other files use the same
character but only in code comments (harmless) — this was the one place it
ended up inside an actual AWS resource argument. Fixed by using a plain
hyphen instead. Swept every `.ts` file afterward for any other non-ASCII
character inside a string literal (not just em dashes) — none found.

**Bootstrap log** — fill in after running the steps above:

| Item | Value | Date |
|---|---|---|
| `bootstrap-admin` IAM user created | done | 2026-08-03 |
| Pulumi Cloud account / token created | done | 2026-08-03 |
| `pulumi up` applied successfully | done — via `infra/Dockerfile.bootstrap` | 2026-08-03 |
| Existing GitHub repo variables set | done — `AWS_REGION`, `AWS_DEPLOY_ROLE_ARN`, `AWS_INFRA_ROLE_ARN`, `EC2_INSTANCE_ID`, `SPA_BUCKET`, `SITE_URL` | 2026-08-03 |
| `API_REPOSITORY_URL` repo variable set | done (deploys need it) | before 2026-10-27 |
| `CLOUDFRONT_DISTRIBUTION_ID` repo variable set | done (deploys need it) | before 2026-10-27 |
| `PULUMI_ACCESS_TOKEN` secret set | done | 2026-08-03 |
| Bootstrap access key deleted (step G) | done | 2026-08-03 |

<details>
<summary>Superseded: AWS CloudShell troubleshooting trail (kept for the record)</summary>

The original approach was AWS CloudShell (signed in as `bootstrap-admin`, a
browser shell with no local install). It surfaced several real, worth-keeping
gotchas before we hit a wall that motivated switching to Docker:

- `could not unmarshal '.../Pulumi.yaml': Configuration key 'aws:region' is
  not namespaced by the project and should not define a default value` — a
  provider-namespaced key (like `aws:region`) can't declare a project-level
  `default:` in `Pulumi.yaml`, and a project-level `value:` can't be
  overridden per stack either. Fix applied (still true today): `aws:region`
  is set only in `infra/Pulumi.prod.yaml`, not in `infra/Pulumi.yaml` at all.
- The Pulumi Cloud access-token page is **Account → Personal Access
  Tokens**, not "OIDC issuers" (a different feature).
- `npm error code ENOSPC` and a generic `pulumi up` crash (`Program exited
  with non-zero exit code: -1`), traced via `df -h` to
  **`/home/cloudshell-user` being its own separate, fixed ~1 GB loopback
  volume** — the `pulumi` CLI (~344 MB) and `@pulumi/aws` plugin (~350 MB)
  alone nearly fill it, and once it hits 0 bytes free, even
  `npm config set --global` silently fails to persist (it needs to write
  `~/.npmrc`). Redirecting both tools via `PULUMI_HOME=/tmp/...` and
  `NPM_CONFIG_CACHE=/tmp/...` worked around it.
- After the storage fix, `pulumi up` still crashed identically. We ruled out,
  in order: missing stack config (`pulumi config` showed it was all present),
  no default VPC in `ap-southeast-1` (confirmed present via
  `aws ec2 describe-vpcs --filters Name=is-default,Values=true`), and a
  CLI/SDK version mismatch (both were `3.255.0`, in sync). The real cause was
  never conclusively found — `pulumi up --debug` was the next step when we
  switched to Docker instead, both to escape the storage ceiling and to stop
  burning time on an environment-specific mystery rather than the actual
  infrastructure.

</details>

---

## 6. `docker-compose.yml` + nginx (on the box)

Three services: `api` (the published image, reads env from the rendered file),
`db` (Postgres, EBS-backed volume), and `nginx` (serves the SPA static files at
`/`, reverse-proxies `/api/*` to `api:3000` stripping the `/api` prefix). Compose
file lives at repo root; nginx config at `deploy/nginx.conf`, with the page
headers in `deploy/nginx-security-headers.inc`.

Each service has a memory limit and keeps at most 50 MB of logs. A deploy also
creates 1 GB of swap once (`/swapfile`), when the disk has room.

**Image versions are fixed** by version and digest, so a deploy never changes
Postgres or nginx by itself. To update one (agent may prepare; the release is
owner only): read its release notes, look up the new
digest with `docker buildx imagetools inspect <image>:<version>`, change the
line in `docker-compose.yml` in its own pull request, and release after closing.
Stay on Postgres 16: a new main version needs a dump and restore. Check for
updates with the monthly server update (§7).

---

## 7. GitHub Actions deploy pipeline (`.github/workflows/deploy.yml`)

Each step in this section and in §8 has one of two labels:

- **Owner only:** runs a workflow, uses the server or the AWS console, or
  changes GitHub settings.
- **Agent may prepare:** an agent may write the pull request, the text or the
  exact commands. The owner still merges it or runs them.

**Release (owner only):** **Actions → Deploy → Run workflow**.

**When:** after closing. A deploy restarts the API and sometimes the database,
so the tills stop working for a short time. Reload every till afterwards.

**Settings (owner only):** `deploy.yml` lists the repository variables and
secrets it needs. Account details are secrets. When a name changes from a
variable to a secret:

1. Create the secret with the same name and value.
2. Test it: run Backup check, then Infra with `preview`, and at the next release
   Deploy.
3. Delete the old variable.

What it does:

1. Stops if a setting is missing. Then it decides the version: the newest commit,
   or the one in the `version` field.
   It must be on `master`, and its CI run after the merge must have passed. If
   CI is still running, the deploy waits.
2. Builds the API image and the website from that version, in jobs that have no
   access to AWS. An API image that already exists is used again.
3. One job then signs in to AWS through **GitHub OIDC** (no stored keys), pushes
   the image under its commit SHA, and uploads the website and the deploy files
   to S3.
4. Runs `deploy/remote-deploy.sh` on the server through **AWS SSM Run Command**.
   Its steps, by the names in the log:

   | Step | What happens |
   |---|---|
   | `prepare`, `download`, `render-settings`, `validate`, `pull-images` | Fetches everything, before anything changes for the tills. Stops if the website is not the version of this release |
   | `test-web-server` | Tests the new nginx settings beside the running nginx |
   | `swap` | Turns on swap. A problem here does not stop the release |
   | `backup`, `schedule-backups` | Backs up the database, and stops the deploy if that fails. It restarts the database when its settings changed, so **the tills can stop from here on** |
   | `migrate` | Applies new database migrations |
   | `start-api`, `start-web-server` | Starts the new API and reloads nginx. If the new API does not start, the old one starts again |
   | `publish-website`, `verify` | Switches the website and checks both |
   | `finish` | Last settings. With `deploy_warning=read-server-log` the release is live, but the run fails at its last step: look for `WARNING` in the log on the server |

5. Clears the CloudFront cache and checks `<site-url>/api/health`.

Only one deploy can run at a time, in GitHub and on the server.

**Open a shell on the server (owner only).** In the AWS console, in the Singapore
region: **EC2 → Instances**, select the server, **Connect**, the **Session
Manager** tab, **Connect**. Then type `sudo -i`. Every command below that says
"on the server" or "as root" is for this shell.

**When a deploy fails (owner only)**, the log of the run ends with
`deploy_failed_step=<step>`. It is public, so the full output stays on the
server for 90 days. Read it in a shell on the server:

```bash
cat "$(ls -1t /opt/coffee-shop-pos/logs/deploy-*.log | head -1)"
```

If the run says that the server is still deploying, repeat this command until the
log says `remote_deployment=passed` or `deploy_failed_step=`. Only then start
another deploy.

What to do next depends on that step:

- **Before `backup`:** nothing changed for the tills. Fix the problem and deploy
  again.
- **`backup` or `schedule-backups`:** the old version is still there. Check the
  site and a sign-in. If the database does not answer, run
  `cd /opt/coffee-shop-pos && docker compose ps` and read
  `docker compose logs --tail 50 db`.
- **`migrate`:** follow "After a failed migration" below first. Without it, every
  later deploy stops at the same step, also one that goes back.
- **`start-api`:** look at `running_version=` in the log.
  - A version: that one runs again, with its own website and the settings and
    secrets from before this deploy. Check the site and a sign-in, then fix the
    problem and deploy again. A secret that you were replacing is not replaced
    yet.
  - `none`: **the shop is down now.** Go back to the last good version at once,
    as described below.
  - No such line: the run could not tell. Check the site and a sign-in yourself.
    If they fail, do the same as for `none`.
- **A later step:** go back to the last good version.

**After a failed migration (owner only).** Prisma remembers the failure and
refuses every migration run (`P3009`) until you mark it. The old API usually
still works, because Postgres undoes a migration that fails halfway.

1. Read the server log. It names the migration ("Migration name: ...") and the
   database error.
2. Open that `migration.sql`. If it contains `COMMIT` or `CONCURRENTLY`, a part
   of it can have stayed: undo that part by hand, or use the restore steps below
   with the `pre-deploy/` backup of this deploy.
3. Mark it as undone, as root on the server:

   ```bash
   cd /opt/coffee-shop-pos
   docker compose run --rm api npm exec -- prisma migrate resolve --rolled-back <migration-name>
   ```

4. Deploy the last good version, or a version with a corrected migration (agent
   may prepare the correction).

**Go back to an earlier version (owner only).** The website and the API go back
together:

1. Open **Actions → Deploy**. The title of each run names its version. Runs from
   before this was added are only called "Deploy": open one to see its commit.
   Choose the last good one and copy the full commit SHA.
2. **Run workflow**, put the SHA in `version`, and run it. It takes about as long
   as a normal release, and makes a backup first.
3. Reload the tills, and check a sale and a sign-in.
4. Fix or revert the problem on `master`. The next normal deploy releases the
   newest commit again. The deploy lane (§8) does too, so keep it off until
   then.

The database keeps its newer structure, and `prisma migrate deploy` accepts
that. If a migration changed or removed data, use the restore steps below as
well. The server settings and deploy scripts come from the newest commit that
passed CI, so a broken newest commit does not stop you.

**Rule for migrations (agent may prepare):** a migration only adds: a table, an
index, or a column that is optional or has a default. To rename or remove
something, add the new one first, and remove the old one in a later release, when
the version you would go back to no longer uses it. This keeps the version before
the current one working with the newest database.

**Drill (owner only).** Practise this once: release the version before the
current one after closing, check it, then deploy again with `version` empty.

**Origin check (owner only).** CloudFront can send a secret header with every
request, and nginx can refuse requests without it. Two parameters control it
(§3), and the log on the server names the mode of each deploy:

| Parameters | Line in the server log | Requests without the secret |
|---|---|---|
| No `ORIGIN_VERIFY_SECRET` | `origin_check=off` | Accepted |
| The secret only, or `ORIGIN_VERIFY_ENFORCE` = `off` | `origin_check=report` | Accepted. The next line, `origin_secret=matches` or `origin_secret=does-not-match`, says what CloudFront sends |
| The secret, and `ORIGIN_VERIFY_ENFORCE` = `on` | `origin_check=enforce` | "403 Forbidden" |

Before a deploy uses `enforce`, it checks that CloudFront sends the secret. If it
does not, or if the site stops answering, the deploy goes back to what worked
before, and the run fails at its last step. The release itself is live then.

If the site refuses everyone, set `ORIGIN_VERIFY_ENFORCE` to `off` and deploy. To
accept every request at once, as root on the server:

```bash
cd /opt/coffee-shop-pos
printf '%s\n' 'map "" $origin_check_result { default ""; }' 'map "" $origin_check_refuse { default 0; }' > deploy/nginx/origin-check.conf
docker compose exec -T nginx nginx -s reload
```

To set up the secret, or to change it, work after closing and in this order:

1. Set `ORIGIN_VERIFY_ENFORCE` to `off` if it exists, and deploy.
2. In the AWS console, in **Systems Manager → Parameter Store** in the Singapore
   region, save the output of `openssl rand -hex 32` as the `SecureString`
   `/coffee-shop-pos/prod/ORIGIN_VERIFY_SECRET`.
3. Give the repository secret `ORIGIN_VERIFY` the value `allow-read`, and run the
   Infra workflow with `preview`, then `up`. This only lets the workflow read the
   parameter.
4. Change `ORIGIN_VERIFY` to `send-header`, and run `preview`, then `up` again.
   It takes two runs, because a run cannot read what it only then allows.
   CloudFront needs a few minutes to use the header everywhere.
5. Deploy. The log on the server must say `origin_check=report` and
   `origin_secret=matches`.
6. Only after `origin_secret=matches`: set `ORIGIN_VERIFY_ENFORCE` to `on` (a
   `String`), and deploy. The log on the server must say `origin_check=enforce`.

To change a secret that CloudFront already sends, skip step 3.

Keep the repository secret at `send-header` as long as the check is on. With
`no-header` or `allow-read`, or without it, the next `up` removes the header, and
nginx then refuses everyone. To stop using the header, set `ORIGIN_VERIFY_ENFORCE` to `off`
and deploy first.

**Change the infrastructure (owner only; agent may prepare the pull request).**
Merging a change in `infra/` applies nothing. Before the first run, create the
repository secret `ORIGIN_VERIFY` with the value `no-header`, so that the run log
does not show its value. Read the first plan with extra care: `protect` only guards the
server, its address and the buckets fully from the second `up`. After closing:

1. Run the **Infra** workflow with `preview`, and read the plan. The run stops by
   itself when the plan would delete or replace the server, its address or a
   bucket.
2. Stop if the plan changes `userData` or `instanceType` of the server and you
   did not ask for that: both restart it.
3. Run it again with `up`.
4. Open the site, sign in, and run the Uptime check and Backup check workflows.
   Then deploy once, to see that the server still reaches AWS.

To undo a change, revert its pull request and repeat these steps. Do not remove
`protect` in `infra/` to get a plan through: move the database first.

**Backups (run by themselves):** `deploy/backup-db.sh` dumps the database, reads
the dump back in full, and uploads it to the backups bucket. That proves that the
dump can be read, not that it can be restored: only the restore drill below
proves that. It runs before
every migration (`pre-deploy/`) and every night at 03:00 Manila time
(`nightly/`). Backups are kept for 30 days, then a further 7 as deleted versions.
`.github/workflows/backup-check.yml` fails each morning, and GitHub emails the
owner, if no nightly backup arrived in the last 26 hours.

**Uptime check (runs by itself):** `.github/workflows/uptime-check.yml` asks for
`<site-url>/api/health` every half hour, and fails, so GitHub emails the owner,
when the site or its database does not answer for about two minutes, or when the
server asks for the owner. GitHub can start a scheduled run late, so this is not a
minute-by-minute alarm. When the server asks for you, look at `df -h /` and
`docker system df` in a shell on the server (owner only). Never remove Docker
volumes: the database is in one.

**Monthly server update (owner only):** once a month, after closing, as root on
the server:

```bash
systemctl start coffee-shop-pos-backup.service   # a backup first; must not print an error
dnf check-release-update
dnf upgrade -y --releasever=latest
reboot
```

The app starts again by itself. After about three minutes, open the site, sign
in, and run the Uptime check workflow by hand. Then look for newer Postgres 16
and nginx versions (§6; agent may prepare that pull request). Keep the date in
your own notes, not in this file.

**Turn backups on for the first time (owner only)**, in this order:

1. Merge, and run the Infra workflow with `preview`. Read the plan. **Stop if it
   would replace or delete the server**, its address or a bucket: the database is
   on the server.
2. Run it again with `up`.
3. Set the `BACKUPS_BUCKET` repository secret, and deploy.
4. Start the backup service once as below, and run the Backup check workflow by
   hand.

**Take a backup now (owner only).** To take one, or to see why one failed, run this as root on the server:

```bash
systemctl reset-failed coffee-shop-pos-backup.service
systemctl start coffee-shop-pos-backup.service
journalctl -u coffee-shop-pos-backup.service -n 50
systemctl list-timers coffee-shop-pos-backup.timer
```

**Restore (owner only):** choose a backup from before the damage, which is not
always the newest one. For lost or damaged data, use the last `nightly/` backup
from before it happened. For a bad migration, use the `pre-deploy/` backup taken at the start
of the deploy that ran it. The backup goes into a new database beside the live
one, so nothing is overwritten. Steps 1 and 2 on their own are the restore
drill: they do not touch the live database. Run them as root on the box.

1. Choose a backup from `nightly/` or `pre-deploy/`, download it, and restore it
   into `pos_restore`:

   ```bash
   cd /opt/coffee-shop-pos
   . deploy/backup.env
   aws s3 ls --recursive "s3://${BACKUPS_BUCKET}/"
   aws s3 cp "s3://${BACKUPS_BUCKET}/<folder>/<file>.dump" /var/tmp/restore.dump
   docker compose exec -T db sh -c 'createdb -U "$POSTGRES_USER" pos_restore'
   docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d pos_restore --exit-on-error --single-transaction' < /var/tmp/restore.dump
   ```

2. Check the newest sale in the restored copy:

   ```bash
   docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d pos_restore -c "SELECT count(*), max(recorded_at) FROM sales"'
   ```

   For a drill, stop here and remove the copy:

   ```bash
   docker compose exec -T db sh -c 'dropdb -U "$POSTGRES_USER" pos_restore'
   rm /var/tmp/restore.dump
   ```

3. For a real restore, stop the API, then swap the two databases. The damaged
   one is kept as `pos_before_restore`. Both renames happen together or not at
   all:

   ```bash
   docker compose stop api
   docker compose exec -T db sh -c 'psql -1 -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d template1 -c "ALTER DATABASE \"$POSTGRES_DB\" RENAME TO pos_before_restore" -c "ALTER DATABASE pos_restore RENAME TO \"$POSTGRES_DB\""'
   ```

4. Start the app again. The backup can be older than the last migration, so the
   app and the database must be brought to the same version.

   - **Lost or damaged data:** bring the restored database up to date.

     ```bash
     docker compose run --rm api npm run db:migrate:deploy
     docker compose up -d --wait
     ```

   - **A bad migration:** do not migrate. Go back to the version from before
     that deploy: run the Deploy workflow with that commit SHA as `version`
     (see "Go back to an earlier version"). It starts the API again.

     Fix or revert the migration on `master` before the next normal deploy,
     which would otherwise run it again.

If the whole server is lost, run a deploy to a new one first, then follow the
same steps.

**Note on single-instance throttle:** `AuthAttemptThrottleService` keeps failed
login state in an in-process `Map`. Because there is exactly one API instance
in this shape, that's correct — this stops being true if the API is ever
horizontally scaled (see §2's scale-up note), at which point the throttle
would need shared state (e.g. Redis) to keep working across instances.

---

## 8. Autonomous deploy lane (agentic pipeline integration)

Mirrors the existing `scripts/poll.sh` orchestration pattern (see
`prompts/_conventions.md` for the shared completion-marker/self-report
protocol every agent role already follows).

The lane only runs while the owner runs `poll.sh` with the `deploy` role. Leaving
the role out turns the lane off; every release is then started by hand (§7).

**New role: Release/Deploy agent.** Charter: `charters/deploy.md`.
Boundaries: may prepare changes to `infra/`, `.github/workflows/deploy.yml`, and this
file; **read-only on application code**: any app-code prerequisite it finds
missing gets filed/relabeled to Tech Lead rather than fixed directly.

**New `poll.sh` lane `deploy`**, modeled on the existing `poll_adr` lane (which
already watches external state — a PR — to resume work; this lane watches a
GitHub Actions run instead):

- `scripts/setup/01-labels.sh`: `agent:deploy` label.
- `scripts/setup/03-project-fields.sh`: Status values `Ready for Deploy`,
  `Deploying`, `Deployed` inserted between `QA Accepted` and `Done`.
- `scripts/poll.sh`: `deploy` added to `label_for` (→ `agent:deploy`),
  `script_for` (→ `scripts/deploy.sh`), `single_for` (→ `1`, exclusive —
  only one deploy runs at a time).
- `scripts/deploy.sh`: thin wrapper mirroring `scripts/qa-test.sh` — source
  `_common.sh`, `as_human`, `require_claude_auth`, then
  `$CLAUDE_EXEC "$(render deploy.md "$ISSUE")"`.
- `prompts/deploy.md`, following `prompts/_conventions.md`'s marker/rule-B
  failure protocol:
  1. **Agent may prepare.** Verify the go-live prerequisite checklist (§4) is green. If an app-code
     prerequisite is missing, **do not deploy** — relabel/comment to Tech Lead
     and stop (rule-B: no `:done` marker, post an error comment, exit non-zero).
  2. **Agent may prepare.** Compute master's HEAD sha; if the newest successful Deploy run released
     it, no-op ("already live"): avoids redundant deploys when multiple stories
     land QA in the same cycle.
  3. **Owner only.** `gh workflow run deploy.yml --ref master`: the lane starts it
     for the owner, who turned the lane on. Then poll the run to completion
     (same external-state-watch shape as `poll_adr`).
  4. **Agent may prepare.** On a green run: `curl` `<site-url>/api/health` for 200, set the story to
     `Deployed`, comment the deployed sha, self-report via `gh`.
  5. **Agent may prepare.** On a red run: post the failing step's log tail; relabel `agent:tech-lead` if the
     failure is a migration/app error, or `agent:human` if it's infra — never
     loop past the existing `MAX_DISPATCHES` cap.

**Trigger:** on QA pass, `prompts/qa-test.md` sets the story to `Ready for
Deploy` + `agent:deploy` instead of the current manual seam (QA Accepted → a
human manually sets Done). All of `poll.sh`'s existing guards — the `mkdir`
lock, `MAX_DISPATCHES`, `MAX_PER_HOUR`, the auth-exit-3 halt, `agent:human`
escalation — apply automatically once this lane routes through `dispatch`; none
of that needed to be rebuilt.

**Direct-to-production** is intentional per the operator's decision — this is
an internal tool with ≤3 users, and the health-check gate + rollback path are
judged sufficient safety net without a separate staging environment.

---

## 9. Verification checklist (run once the pipeline exists)

- [ ] `pulumi preview` / `pulumi up` completes clean.
- [ ] CloudFront serves the SPA over HTTPS at the site address.
- [ ] The EC2 instance is unreachable directly (security group lock confirmed
  — attempt a direct HTTP request to the instance's public IP and see it time out).
- [ ] No port `22` is open; SSM Session Manager is the only working shell path.
- [ ] A burst of requests (e.g. via `hey` or `ab`) trips the WAF rate rule.
- [ ] The auth cookie inspected in the browser reads
  `Secure; HttpOnly; SameSite=Lax`.
- [ ] `gh workflow run deploy.yml` completes green; `prisma migrate deploy`
  applied all existing migrations; the SPA is synced; `/api/health` returns 200.
- [ ] Existing Playwright specs (`e2e/admin-signin.spec.ts`,
  `e2e/staff-signin.spec.ts`) pass against the live CloudFront URL — admin
  login, staff password login, staff PIN login, session persistence across
  reload.
- [ ] Move a test story to `QA Accepted` and confirm the `deploy` lane picks it
  up, triggers + watches the Action, and sets `Deployed` with the correct sha —
  and that a second pass with no new commits correctly no-ops.
- [ ] Drill: go back one version as in §7, and confirm `/api/health` and sign-in
  work.

---

## 10. Files (reference)

- **Created by this effort:** `infra/DEPLOYMENT.md` (this file), `infra/`
  (Pulumi project), `infra/Dockerfile.bootstrap` (one-time bootstrap
  environment), `docker-compose.yml`, `deploy/nginx.conf`,
  `.github/workflows/deploy.yml`, `.github/workflows/infra.yml`,
  `scripts/deploy.sh`, `prompts/deploy.md`,
  `docs/adr/0009-deployment-architecture.md`.
- **Modified:** `scripts/poll.sh`, `scripts/setup/01-labels.sh`,
  `scripts/setup/03-project-fields.sh`, `CLAUDE.md` (Deploy role charter),
  `prompts/qa-test.md` (hand-off to `agent:deploy`), `apps/api/Dockerfile` +
  `apps/api/package.json` (prisma dir + `migrate deploy` script).
- **Reused, not reinvented:** `poll.sh`'s `label_for`/`script_for`/`single_for`
  maps, `dispatch`, `acquire_lock`, `escalate`, `classify_failure`, and the
  `poll_adr` external-state-watch shape; `scripts/_common.sh`'s `as_human`,
  `require_claude_auth`, `render`; `prompts/_conventions.md`'s completion-marker
  and rule-B failure protocol; the existing `GET /health` endpoint.
