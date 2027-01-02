# Move the shop to the new owner's AWS account

Created: 2 January 2027. Updated: 2 January 2027.
Verified against: `master` at `201c57e4`, and the AWS pages under Sources.
Authoring mode: default.

**The problem.** The shop runs in the current owner's AWS account. The new owner
has an account of their own, so the running costs and the shop's data sit with
the wrong person.

**What changes.** The shop runs in the new owner's account, at the same web
address, with all its records. The old account can then be closed.

**Who it is for.** The new owner, who pays and decides. Staff notice one evening
when the tills are off, and sign in once more the next day.

**How.** Build a second copy, practise on it, then close the shop for a short
time, copy the last data across and move the web address. The old copy stays as
the way back.

## Rules for the whole move

- This repository is public. Never put an account number, a bucket name, a
  download link or a password in a commit, an issue or a pull request.
- The download links below open the whole database, including staff pay. Treat
  each one as a password. They stop working after 15 minutes.
- **OLD** and **NEW** before a command say which server it is for. Keep the two
  windows apart. A command marked NEW destroys data if it runs on OLD.
- Paste one block at a time, and wait for it to end. If a block shows an error,
  stop there.
- Every step is for the owner, unless it says that an agent may prepare it.

## Technology choices 🔍

No new technology. Uses the existing coffee-shop-pos stack.

## Decisions

| Decision | Choice in this plan | Why |
|---|---|---|
| Sign-in key (`JWT_SECRET`) | A new one | The old account's holder could otherwise make valid sign-ins for the new shop. Cost: everyone signs in once more |
| Database password | A new one | Same reason. The backup does not contain it |
| Database copy | A full dump and restore | It is the restore procedure that `infra/DEPLOYMENT.md` §7 already has, and the practice run tests it |
| Web address | Stays the same | Tills keep their bookmarks and their saved device choices |
| Releases during the move | Paused | The GitHub settings point to one account at a time |

### Open: the new owner decides before anything is built

1. **Who controls the code repository, the Pulumi account and the domain?** This
   plan leaves all three where they are. Whoever controls the repository is in
   effect an administrator of the **whole** new AWS account, and can read the
   shop's data. New keys and passwords do not change that. Handing over the
   repository is a separate step: AWS trusts it by its owner's number, so
   `githubOidcSubjectPrefix` must change at the same time.
2. **Who keeps a sign-in to the new AWS account?** Use named users with a second
   sign-in step, never the main account login.

## Phase: the running shop matches the code (2 points)

The last Infra run was on 27 December 2026. Changes to `infra/` merged on
28 December have not been applied since. They must be live first, or nobody can
see whether the next change is harmless.

- [ ] Run **Infra** with `preview` from the current `master`. Read the plan.
- [ ] If it shows changes, apply them after closing, on their own, with all the
      steps of "Change the infrastructure" in `infra/DEPLOYMENT.md` §7. That
      includes its checks and the deploy afterwards.
- [ ] Run `preview` again. It must show no changes.

## Phase: the code knows two accounts (3 points)

An agent may prepare this. It is the change that comes with this plan.

- [ ] `infra/Pulumi.prod-2.yaml` describes the new account.
- [ ] The Infra workflow asks which account to use, and stops when the sign-in
      belongs to the other one.
- [ ] The certificate can be attached before the web address is claimed.
- [ ] Merge it. Then run **Infra** with `preview` and `prod`. It must show no
      changes. If it shows any change, stop.

## Phase: the new account is ready (5 points)

Nothing here touches the running shop. Use an AWS account that holds nothing
else: this setup turns on disk encryption for the whole region, and the release
workflow gets wide rights in the account.

- [ ] The new account is on the paid plan. A free plan account closes by itself
      after six months, or when its credits are used up.
- [ ] Turn on the second sign-in step for the main login. Create
      `bootstrap-admin` as in `infra/DEPLOYMENT.md` §5a step A.
- [ ] Set a monthly budget alert.
- [ ] Get a Pulumi token (§5a step B) from the **same** Pulumi account that the
      GitHub secret uses. Otherwise the workflow cannot find `prod-2`.
- [ ] Follow §5a steps C and D with the new account's key, from an up-to-date
      `master`. In the container, check before you build:

  ```bash
  aws sts get-caller-identity --query Account --output text
  aws ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[].VpcId' --output text
  aws ec2 describe-images --image-ids "$(sed -n 's/.*amiId: //p' Pulumi.prod-2.yaml)" --query 'Images[].[Name,State]' --output text
  aws iam list-open-id-connect-providers --query 'OpenIDConnectProviderList[].Arn' --output text
  aws ecr describe-repositories --query 'repositories[].repositoryName' --output text
  ```

  The first line must be the **new** account. The second and third must each
  print something. Stop if the last two name `token.actions.githubusercontent.com`
  or `coffee-shop-pos-api`: the account already has one, and the build would fail
  halfway. If the server image is missing, set a current Amazon Linux
  2023 ARM image in `Pulumi.prod-2.yaml` first, and change the test that compares
  the two files.
- [ ] Build it:

  ```bash
  pulumi login
  npm ci
  pulumi stack init prod-2
  pulumi up --stack prod-2
  pulumi stack output --stack prod-2
  ```

  The plan must only create. If AWS refuses CloudFront because the account is
  not verified, open a support case and run `up` again after they answer.
- [ ] Keep the output in a private note. Delete the access key (§5a step G).
- [ ] **The same day**, add the validation record at the domain host
      (`acmValidationRecordName`, `acmValidationRecordValue`). The certificate
      request ends after 72 hours without it. Leave the old record. Many domain
      hosts add `.junmarjose.dev` to the name themselves: then leave it out.
- [ ] In the new account, **Certificate Manager**, region **N. Virginia**: wait
      until the certificate says **Issued**.
- [ ] In the new account's Parameter Store, Singapore region, create every
      parameter in the table below, each as a `SecureString`.

| Parameter under `/coffee-shop-pos/prod/` | Value |
|---|---|
| `POSTGRES_USER`, `POSTGRES_DB` | The same as in the old account |
| `POSTGRES_PASSWORD` | New: `openssl rand -hex 32` |
| `DATABASE_URL` | The same as in the old account, with the new password |
| `JWT_SECRET` | New: `openssl rand -hex 32` |
| `API_PORT`, `AUTH_COOKIE_SAME_SITE`, `AUTH_THROTTLE_MAX_FAILURES`, `AUTH_THROTTLE_COOLDOWN_SECONDS` | The same as in the old account |
| `WEB_ORIGIN` | `https://ucm.junmarjose.dev` |

Do not create the `SEED_` parameters, and **never run the seed**: the accounts come
with the data. Leave out `ORIGIN_VERIFY_SECRET`. Set it up again after the move if
the old account uses it.

## Phase: the web address can move (2 points)

- [ ] At the domain host, add this record. The value is the new CloudFront name,
      without `https://`:

  | Type | Host | Value | Time to live |
  |---|---|---|---|
  | TXT | `_ucm` | `<new>.cloudfront.net` | 5 minutes |

- [ ] Lower the time to live of the `ucm` record to 5 minutes. **Do not change
      where it points.**
- [ ] Merge a pull request that sets `attachCustomDomain: "true"` in
      `Pulumi.prod-2.yaml` and keeps `claimCustomDomain: "false"` (agent may
      prepare).
- [ ] Do "Point GitHub at the new account" below, because the Infra workflow
      needs the new sign-in. The secret `ORIGIN_VERIFY` must be absent or
      `no-header`.
- [ ] Run **Infra** with `preview` and `prod`, the **old** account. It must be
      refused with "belongs to another AWS account". Stop if it is not.
- [ ] Run **Infra** with `prod-2`: `preview`, then `up`.
- [ ] Prepare, but do not merge, the pull request that sets
      `claimCustomDomain: "true"` (agent may prepare).

### Point GitHub at the new account

From here until the move, no release can reach the old shop, and the two checks
watch the new one. Both fail, and email the owner, until the practice release and
its first night, so do the practice release the same day. Nothing watches the old
shop now, and it is still the real one. Each morning, open it, and check on OLD
that last night's backup is there:

```bash
. /opt/coffee-shop-pos/deploy/backup.env
aws s3 ls "s3://${BACKUPS_BUCKET}/nightly/" | tail -2
```

Keep this time short, a few days at most.

1. Turn the `deploy` lane of `poll.sh` off.
2. Note the value of `SITE_URL` and the name of every secret that exists.
3. Create these seven repository **secrets** from the outputs:
   `AWS_INFRA_ROLE_ARN`, `AWS_DEPLOY_ROLE_ARN`, `EC2_INSTANCE_ID`, `SPA_BUCKET`,
   `BACKUPS_BUCKET`, `API_REPOSITORY_URL`, `CLOUDFRONT_DISTRIBUTION_ID`. §5a step F
   says which output belongs to which. The two roles are easy to swap: one name
   contains `infra`, the other `deploy`. Check that all seven exist, because a
   missing one still means the old account. The old values are
   **variables** with the same names. A secret wins over a variable, so leave the
   variables alone: they are the way back.
4. Set the variable `SITE_URL` to the new `siteUrl`.

**To go back:** delete those seven secrets and restore `SITE_URL`.

## Phase: practise (5 points)

- [ ] Find the version that the old shop runs: the newest green run in **Actions →
      Deploy** from before the settings changed. Run **Deploy** with that full
      version number. It also builds the empty database.
- [ ] On NEW, run `ls -t /opt/coffee-shop-pos/logs | head -1`. It must be a log
      from just now. If it is missing, the release went to the old shop.
- [ ] Do "Copy the data" below, but skip step 1 and the first block of step 2, so
      the old shop stays open. Write down how long steps 2 to 5 take.
- [ ] At the new CloudFront address: sign in as an administrator and as staff,
      compare the last three closed days with the old shop, make one sale and
      print or view what you normally use.
- [ ] Restart the new server once. The shop must come back by itself.
- [ ] In the new account's CloudShell, as an administrator, run this. It only
      reads. It must list one conflict, `ucm.junmarjose.dev`: that is the old shop,
      and is expected. An empty list or an error means stop:

  ```bash
  ID=<new CloudFront distribution id>
  aws cloudfront list-domain-conflicts --domain ucm.junmarjose.dev --domain-control-validation-resource "DistributionId=$ID"
  ```

- [ ] Recommended: practise the move of an address too. It is the only step that
      the practice otherwise leaves out, and AWS's own pages disagree on whether
      the old side must be switched off first. Use a test name such as `movetest`
      on two small test distributions, one in each account, never on the two real
      ones (agent may prepare the commands). Each needs an issued certificate for
      the test name, the old one must hold the name, and the TXT record `_movetest`
      must point to the new one. Delete both afterwards. Or ask AWS Support to
      confirm the command, if the account's support plan allows it.
- [ ] Check that you can sign in to the old account as an administrator who may
      change CloudFront. The way back needs it.
- [ ] Run **Backup check** the next morning. It must be green.
- [ ] Decide the evening for the move from the measured time. Tell the staff.

The practice sale disappears when the real data arrives.

### Copy the data

Open a shell on each server as in `infra/DEPLOYMENT.md` §7, and run `sudo -i`.

1. **OLD.** On the real evening only, after closing the day, stop the shop:

   ```bash
   cd /opt/coffee-shop-pos &&
   docker compose stop api </dev/null &&
   systemctl disable --now coffee-shop-pos-backup.timer
   ```

2. **OLD.** On the real evening, make the backup. In practice, skip this block:

   ```bash
   systemctl start coffee-shop-pos-backup.service && echo BACKUP-OK
   ```

   Go on only after `BACKUP-OK`. Then, both times:

   ```bash
   cd /opt/coffee-shop-pos
   . deploy/backup.env
   KEY="$(aws s3 ls "s3://${BACKUPS_BUCKET}/nightly/" | awk '{print $4}' | sort | tail -1)"
   echo "$KEY"
   aws s3 cp "s3://${BACKUPS_BUCKET}/nightly/${KEY}" - | sha256sum
   aws s3 presign "s3://${BACKUPS_BUCKET}/nightly/${KEY}" --expires-in 900 --region ap-southeast-1
   ```

   The time in the file name is UTC. On the real evening it must be from a minute
   ago.

3. **NEW.** Check that this is the new server. The number must be the new
   account:

   ```bash
   aws sts get-caller-identity --query Account --output text
   ```

   Then run this line alone, and paste the link when it asks:

   ```bash
   read -rsp "Link: " LINK
   ```

   Then fetch the file:

   ```bash
   umask 077
   curl -fsS -o /var/tmp/restore.dump "$LINK"; unset LINK
   sha256sum /var/tmp/restore.dump
   ```

   The long number must be the same as in step 2. If not, stop.

4. **NEW.** Load it beside the database that is there, and look at it:

   ```bash
   (
   set -e
   cd /opt/coffee-shop-pos
   docker compose exec -T db sh -c 'dropdb --if-exists -U "$POSTGRES_USER" pos_restore' </dev/null
   docker compose exec -T db sh -c 'createdb -U "$POSTGRES_USER" pos_restore' </dev/null
   docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d pos_restore --exit-on-error --single-transaction' < /var/tmp/restore.dump
   docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d pos_restore -At -c "SELECT count(*), max(recorded_at) FROM sales"' </dev/null
   echo RESTORE-OK
   )
   ```

   On OLD, run:

   ```bash
   cd /opt/coffee-shop-pos
   docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c "SELECT count(*), max(recorded_at) FROM sales"' </dev/null
   ```

   **Do step 5 only after `RESTORE-OK`**, and, on the real evening, only when both
   lines are the same. In practice, OLD can have more sales than the backup.

5. **NEW.** Put it in place, and start the shop:

   ```bash
   (
   set -e
   cd /opt/coffee-shop-pos
   docker compose stop api </dev/null
   docker compose exec -T db sh -c 'dropdb --if-exists -U "$POSTGRES_USER" pos_before_restore' </dev/null
   docker compose exec -T db sh -c 'psql -1 -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d template1 -c "ALTER DATABASE \"$POSTGRES_DB\" RENAME TO pos_before_restore" -c "ALTER DATABASE pos_restore RENAME TO \"$POSTGRES_DB\""' </dev/null
   docker compose up -d --wait </dev/null
   docker compose restart nginx </dev/null
   rm /var/tmp/restore.dump
   echo SWAP-OK
   )
   ```

   Without `SWAP-OK`, stop. The downloaded file is still there, so steps 4 and 5
   can be repeated after the cause is fixed.

6. **OLD and NEW.** On the real evening, before anyone signs in to the new shop,
   run this on both. It counts the records in every table. Both must print the
   same long number:

   ```bash
   cd /opt/coffee-shop-pos
   docker compose exec -T db sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<'SQL' | tee /dev/stderr | sha256sum
   SELECT table_name, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text
   FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1;
   SQL
   ```

   It also prints the list of tables. An empty list means that the check failed.
   In practice, compare closed days on the screen instead.

## Phase: move (5 points)

Start after closing. Release nothing that day.

- [ ] Before closing time: the `claimCustomDomain` pull request is up to date and
      its checks are green.
- [ ] Every till has finished its last sale, and the day is closed.
- [ ] Do all of "Copy the data", from step 1.
- [ ] At the new CloudFront address: sign in, and compare today's closing total
      with the old one. **Make no sale yet.**
- [ ] Keep the final backup. Backups delete themselves after 30 days. In the old
      account's S3 console, open the backups bucket, then `nightly/`, and download
      the file from step 2. `shasum -a 256 <file>` on a Mac must show the same long
      number. Put the file and the number in a private place that the new owner
      controls, and delete your own copy.
- [ ] Move the web address. In the **new** account's CloudShell, as an
      administrator:

  ```bash
  ID=<new CloudFront distribution id>
  ETAG="$(aws cloudfront get-distribution --id "$ID" --query ETag --output text)"
  aws cloudfront update-domain-association --domain ucm.junmarjose.dev --target-resource "DistributionId=$ID" --if-match "$ETAG"
  aws cloudfront wait distribution-deployed --id "$ID"
  ```

- [ ] Open `https://ucm.junmarjose.dev` and sign in. It must work already, before
      the domain record changes.
- [ ] At the domain host, point `ucm` to the new CloudFront name.
- [ ] Merge the pull request with `claimCustomDomain: "true"`, and run **Infra**
      with `prod-2`: `preview`, then `up`. **Do this the same evening.** Until
      then, another Infra run can take the web address away again. The plan must
      show one change only: CloudFront gets the address.
- [ ] Set `SITE_URL` to `https://ucm.junmarjose.dev`.
- [ ] Open `https://ucm.junmarjose.dev`, sign in, and run **Uptime check**.
- [ ] Reload every till, and sign in on each.
- [ ] Make one small real sale. **From here, going back loses sales.**

### If something goes wrong

| When | Do this |
|---|---|
| Before the web address moves | Steps A, E and F |
| The move command is refused | Nothing moved. Steps A, E and F, so the old shop opens again. Then ask AWS Support |
| After it moves, before the first sale | Steps A to F |
| After the first sale | Fix the new shop. Do not go back: the sales since the move are only there |

A. **NEW:** close the new shop, so nobody can sell there:

   ```bash
   cd /opt/coffee-shop-pos && docker compose stop api </dev/null
   ```

B. If `ucm` already points to the new CloudFront name, point it back to the old
   one. Point the TXT record to the old name too. Wait 5 minutes.

C. In the **old** account's CloudShell, as an administrator:

   ```bash
   OLD_ID=<old CloudFront distribution id>
   ETAG="$(aws cloudfront get-distribution --id "$OLD_ID" --query ETag --output text)"
   aws cloudfront update-domain-association --domain ucm.junmarjose.dev --target-resource "DistributionId=$OLD_ID" --if-match "$ETAG"
   aws cloudfront wait distribution-deployed --id "$OLD_ID"
   ```

D. If the `claimCustomDomain` pull request is merged, revert it.

E. **OLD:** open the old shop again, then put the GitHub settings back:

   ```bash
   cd /opt/coffee-shop-pos &&
   docker compose start api </dev/null &&
   docker compose restart nginx </dev/null &&
   systemctl enable --now coffee-shop-pos-backup.timer
   ```

F. Open `https://ucm.junmarjose.dev`, sign in, and reload every till.

Before another attempt: point the TXT record to the new name, do "Point GitHub at
the new account" again, and prepare the `claimCustomDomain` pull request again.

## Phase: finish (3 points)

- [ ] The next morning: **Backup check** is green, and the tills work.
- [ ] Run **Deploy** once with an empty version. Turn the `deploy` lane on again if
      you use it.
- [ ] Remove the TXT record `_ucm`. Put the time to live back. Keep the new
      validation record, because the certificate renews with it. Remove the old
      one when the old account is closed.
- [ ] **NEW**, after a good week: remove the practice copy.

  ```bash
  cd /opt/coffee-shop-pos
  docker compose exec -T db sh -c 'dropdb --if-exists -U "$POSTGRES_USER" pos_before_restore' </dev/null
  ```

- [ ] Update `infra/DEPLOYMENT.md`: the live account is `prod-2` (agent may
      prepare).

After 30 days, retire the old account:

- [ ] Agree with the new owner who may keep a copy of the shop's data. Check that
      they can open the final backup from the evening of the move.
- [ ] Nothing else runs in the old account? Close it in the AWS console. If
      something does, remove only the shop: that needs its own short plan,
      because the server, its address and the buckets are protected from removal.
- [ ] Delete the seven old repository variables that have the same names as the
      new secrets. Keep `AWS_REGION` and `SITE_URL`. Remove `prod` from the Infra
      workflow.

Both accounts cost money in the meantime, about US$15 to 25 a month each
(`infra/DEPLOYMENT.md` §1).

## Test strategy 🧪

| Risk | Check |
|---|---|
| The change alters the running shop | `infra/infra.test.mjs`: the first account keeps its address and certificate. Then a `preview` on `prod` with no changes |
| One account's plan runs in the other | `scripts/tests/infra-plan.test.sh`: the workflow checks the account before it plans. Then a real run with the wrong account, which must be refused |
| The new account claims the address too early | `infra/infra.test.mjs`: the three steps of the web address |
| Data is lost or changed on the way | File fingerprint, record counts for every table, and the closing totals on screen |
| A restore fails halfway | The blocks stop at the first error, and step 4 shows the sales before anything is switched |
| The data steps do not work in practice | The practice phase uses the same commands as the real evening |
| AWS refuses to move the web address | The read-only check in practice, and a move of a test name. Without that test, the real evening is the first try |

Not testable before the practice run: whether the new account has limits that
stop the server or CloudFront, and how long the move takes.

## Size

25 points, which is 40 on the scale. Most of it is careful work by the owner.

## Sources ✅

- [Move an alternate domain name](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/alternate-domain-names-move-options.html): the move between accounts without downtime, the TXT record and the certificate. Read 2 January 2027.
- [ACM DNS validation](https://docs.aws.amazon.com/acm/latest/userguide/dns-validation.html): the validation record belongs to one domain and one account. Read 2 January 2027.
- [AWS account plans](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html): when a free plan account closes. Read 2 January 2027.
- [UpdateDomainAssociation](https://docs.aws.amazon.com/cloudfront/latest/APIReference/API_UpdateDomainAssociation.html): the move command. It still says to switch the old side off first, which the first page says is not needed. Read 2 January 2027.
