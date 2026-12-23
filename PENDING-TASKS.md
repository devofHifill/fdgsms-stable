# FDGSMS — Pending Tasks

Created 2026-11-27, after the campaign plan (C1–C7) was finished. Work that's known but not
started. Each task gets its own branch when it starts, like the fix plan and the campaign plan.

P6–P17 added 2026-12-21 (inbox, enrollments, import, safety, AI hours, campaign reporting and
login). P18–P23 came from a UI/UX pass over the live site the same day. Three more were looked
at and not taken up — see "Looked at, not taken up" at the end.

**Status key:** ⬜ To do · 🟨 In progress · ✅ Done (on main) · ⏸ Waiting on a decision, or blocked on other work

> **Read `SAAS-DIRECTION.md` before picking anything up.** Turning the platform multi-tenant is
> under discussion, and it changes which of these are worth doing now. That document lists which
> tasks are worth doing anyway, which should wait, and which change shape entirely.

## Tracker

| #  | Task | Why | Status | Branch | PR |
|----|------|-----|--------|--------|----|
| P1 | Break down "Other" Twilio spend | Live check 2026-12-22 showed the first version fell back; rebuilt | ✅ | `feat/spend-breakdown` | #110, #113 |
| P2 | Look up the real status and price of old "accepted" texts | 39,630 campaign texts from before fix #18 are stuck on "accepted", so old reports are wrong | ⬜ | | |
| P3 | Retire staging | Shut down 2026-12-22; backed up first, neighbours verified unharmed | ✅ | `docs/retire-staging` | #109, #115 |
| P4 | Close the API port that bypasses Traefik | Deployed 2026-12-22; both ports verified closed from outside | ✅ | `fix/close-api-bypass-port` | #108, #111 |
| P5 | Delete the live test campaign | Deleted on live 2026-12-23 via the app's own handler; 2 messages kept | ✅ | `feat/delete-finished-campaign` | #106, #116 |
| P6 | Show links and images in the inbox | Image texts show as an empty bubble; links aren't clickable | ✅ | `fix/inbox-links` | #101 |
| P7 | Finding things on the Enrollments page | No status filter and no search, over 56,711 rows shown 25 at a time | ✅ | `fix/enrollments-filter-search` | #98 |
| P8 | "Imported but not enrolled" view | No way to see contacts that were imported but never put in a campaign | ✅ | `feat/contacts-not-enrolled` | #105 |
| P9 | Edit a contact's first name | A wrong first name from an import can't be corrected, and it's used in texts | ✅ | `fix/contact-first-names` | #102 |
| P10 | Import: first name = first word only | Imported first names carry extra words, so texts read wrong | ✅ | `fix/contact-first-names` | #102 |
| P11 | Date filter in the inbox | No way to narrow the inbox to a day or a range | ✅ | `fix/inbox-date-filter` | #103 |
| P12 | Stop a campaign from starting new contacts | Only Stop (final) and Pause (everything) exist | ✅ | `fix/campaign-finishing` | #99 |
| P13 | Low Twilio balance guard | Campaigns keep trying to send with no money on the account | ✅ | `feat/low-balance-guard` | #107 |
| P14 | AI replies ignore the sending window | The AI answers at any hour; the 9–18 window only applies to campaign sends | ✅ | `fix/ai-reply-sending-window` | #95 |
| P15 | Delivered per step in the report's "Per day" table | It only breaks out step 1; step 2 and later aren't shown | ✅ | `fix/report-delivered-per-step` | #100 |
| P16 | Forgot password / password reset | Blocked on phase 1 of the SaaS plan, which builds the user records it needs | ⏸ | | |
| P17 | Fix the stale admin comment in `.env.example` | It describes an admin account that is never created | ✅ | `docs/env-admin-comment` | #104 |
| P18 | Dashboard enrollment numbers are wrong | It shows 25 enrollments; there are 56,711. The status chart is a breakdown of 25 rows | ✅ | `fix/dashboard-counts` | #90 |
| P19 | Layout overflow, and an icon that renders invisible | Sideways scrollbars on Inbox, Contacts and Enrollments; the chat details toggle is a blank box | ✅ | `fix/layout-overflow-and-icons` | #91 |
| P20 | Dates on inbox timestamps, and plain-English statuses | "01:18 AM" with no day, and "Accepted" shown to users | ✅ | `fix/inbox-dates-and-statuses` | #92 |
| P21 | A new campaign is active by default | The form opens with "active" ticked, on a system that sends real texts | ✅ | `fix/campaign-inactive-by-default` | #93 |
| P22 | Inbox is unusable on a phone | At 375px the list and the chat overlap | ✅ | `fix/inbox-mobile` | #94 |
| P23 | Times are shown in two different zones | Campaign pages use the account timezone; nine other places use the browser's | ✅ | `fix/single-timezone` | #96 |

**Progress:** 21 / 23 done

## Details

### P1. Break down "Other" Twilio spend
The Dashboard's Twilio spend card (C7) shows texts, lookups and number rental from Twilio's usage
records; everything else is one "Other" line. In November that was **$46.10 of $159.00 (29%)**.
Most likely carrier fees per text and A2P 10DLC registration fees, but not confirmed.

**Plan:** read the same usage records and list the biggest non-zero categories inside "Other"
(e.g. carrier fees, 10DLC fees) with their own lines, so the card adds up and says what each is.
No extra Twilio cost: reading usage records is free.

**Built 2026-12-22 (branch `feat/spend-breakdown`); needs no live data to work.**

This turned out to need no new call to Twilio. "Other" was a **subtraction**, not a bucket:
`summarizeUsage()` computed it as `totalprice` minus the three lines it knows (`sms`, `lookups`,
`phonenumbers`). The usage records it already had in hand carried every other category too — the
code simply ignored them.

**Why it had been left as one line:** Twilio's categories overlap. `sms` is a rollup over
`sms-outbound`, `sms-outbound-longcode` and more, and `totalprice` is the grand total, so summing
every category that isn't already a line would count the same money several times. Subtraction
was the safe choice.

**New `server/utils/spendBreakdown.js`** handles that with three rules:
1. drop `totalprice` and anything inside a subtree already shown as a line (matched on the `-`
   boundary, so `smsfoo` is not mistaken for a child of `sms`);
2. among what is left, drop any category that is an ancestor of another one present, keeping the
   leaves;
3. add a remainder line for whatever the leaves don't account for, so the breakdown always adds
   up to "Other" exactly — and if the leaves come to **more** than "Other", an overlap slipped
   through, so report nothing and let the card fall back to the single "Other" line.

Rule 3 is what makes this safe to ship without live data: it can show a correct breakdown, or a
partial one with the rest named "Everything else", but never figures that double-count.

Labels come from Twilio's own `description` on each usage record, falling back to a prettified
slug, so no category names are guessed.

**Checked:** 19 new unit tests (252 server, up from 233), client 16, lint unchanged from the
pre-existing baseline (1 error, 2 warnings), build clean. Against a stubbed November matching the
ticket's figures ($159.00 total, $46.10 other), the card returns Carrier Fees $40.00 and A2P
10DLC Registration Fees $6.10, remainder 0, with `sms-outbound` correctly absent and the whole
card adding to $159.00.

**Checked in the browser** (the user signed in; the spend response was stubbed, then restored).
Both periods render and add up on screen: this month $159.00 = Texts $100.00 + Lookups $9.90 +
Number rental $3.00 + Other $46.10, with Other opening into Carrier Fees $40.00 (12,040) and A2P
10DLC Registration Fees $6.10 (1); today exercised the partial path, Other $2.00 = Calls $1.20 +
Everything else $0.80. Sub-lines indent 14px against 0px, 12.5px against 13.5px, and at 375px the
grid collapses to one column with `docOverflowX` 0 and the longest label fitting.

**The browser pass found a real defect, now fixed.** The card's `money()` used four decimals for
anything under $1, so an 80-cent remainder rendered as **"$0.8000"** beside "$1.20". The rule
exists so a per-text price of about $0.0083 isn't shown as $0.00, which is right — the threshold
was wrong. It is now a cent, with `Math.abs` so a credit formats the same way. Only this card's
copy was touched; `CampaignReportPage.jsx` has its own and is out of scope.

**Also verified rather than assumed:** `--dim` really is quieter than `--muted` in *both* themes
(dark #6b7889 vs #9aa7b8 on #0a0e14; light #8593a3 vs #5a6776 on #eef2f7), so the sub-lines read
as subordinate either way.

**Confirmed against the live account on 2026-12-22, and it failed (#113).** Deploying made the
real records readable for the first time, and the breakdown fell back to one "Other" line. The
fallback did its job — no wrong figures were ever shown — but the card said nothing new.

**The design premise was wrong.** It assumed Twilio nests categories by name, so `sms-outbound`
sits inside `sms` and the money is counted once. The live records break that in both directions:

- `sms-messages-carrierfees` ($10.30) is **not** part of the `sms` rollup ($20.14) — carrier fees
  are charged on top and really do belong in "Other" — yet the prefix rule dropped it as though it
  were already counted. It was the largest single thing in "Other".
- `channels` ($31.94) and `bundle-sms-bucket` ($13.89) share no prefix with the shown lines but
  overlap them heavily: alternative views of the same spend, not extra charges. Counting them put
  the sum far over "Other", which is what tripped the reconciliation guard.
- `a2p-registration-fees`, `a2p-10dlc-registrationfees-monthly` and
  `a2p-10dlc-registrationfees-campaigncharges` were each $1.50 — the same $1.50 three times, under
  names sharing no common prefix.

**Fixed in #113 by naming charges instead of inferring them.** A category's name says nothing
reliable about whether its money is counted elsewhere, so the breakdown now lists the charges
known to be billed on top, and anything unrecognised falls into the remainder line. That is safe
by construction: the sum can only exceed "Other" if two *named* categories overlap each other, and
nothing is hidden — unknown charges still show, as "Everything else". December's $11.843 now comes
out exactly: SMS Carrier Fees $10.301 + A2P registration $1.50 + MMS $0.033 + MMS carrier fees
$0.009, remainder $0.00. The 19 real categories are kept as a test fixture so the same mistake
cannot return quietly.

### P2. Look up the real status and price of old "accepted" texts
Before fix #18 (delivery reports), campaign texts were saved as "accepted" and never updated.
**39,630** are still like that, mostly in June_17_Step1 and June_17_Step2. Because of that:
- their campaign reports show them as "no delivery report", so old delivery rates are wrong;
- the price job (C6) only prices finished texts, so they're never priced and old costs are low.

**Plan:** a one-time background job that asks Twilio for each old text's final status, error
code and price, a few per minute so it never slows down sending. About 40,000 lookups; Twilio
doesn't charge for reading message details. Must not re-run any campaign logic (no exclusions,
no do-not-text listings, no auto-pause) for these old texts; it only corrects the records.

### P3. Retire staging
*Filed as "Bring staging up to date with main"; the decision changed what the task is.*
The `staging` branch on GitHub and the staging server (fdgsms.fillforge.cloud) are many changes
behind `main`; fixes and C1–C7 were deployed straight to live. Staging can't send/receive every
kind of text, so live has been the test site.

**Plan:** decide whether staging is still wanted. If yes: merge `main` into `staging`, redeploy
the staging server (back it up first), and check it starts. If no: say so here and stop using it.

**Decided 2026-12-22: retire it.** Recorded on branch `docs/retire-staging`.

**The ticket's premise was already out of date.** There is no `staging` branch. Both
`git ls-remote --heads origin` and the GitHub API return only `main`. It was real and heavily
used — 19 PRs were merged into it — and the local reflog shows work on it up to 2026-11-26,
but it has been deleted since. None of the branch deletions on 2026-12-22 touched it; those were
all feature branches verified as merged into `main` first.

**The staging server is still running.** Checked 2026-12-22: `https://fdgsms.fillforge.cloud`
returned HTTP 200 and `/api/health` returned `{"success":true,"message":"FDGSMS API is
running"}`. It serves a build from roughly late November, about 20 PRs (#89–#107) behind.

**Nothing in this repo configures it.** No compose override, no staging env file, and no
reference to `fillforge` or `staging` in any `.yml`, `.json`, `.js`, `.jsx` or Dockerfile — only
in the Markdown plans. So there is nothing here to delete; the deployment lives wholly on its
host.

**Why retire rather than revive:** it has been retired in practice for a month — branch gone,
every PR since going straight to `main`. Reviving it would re-establish a process that was
dropped for the reason stated above: staging can't send or receive every kind of text, so live
has been the test site. Bringing it back does not fix that, so it would be a mirror that still
cannot test the thing most needing a test.

**Still to do, and not doable from here:** stop and remove the staging deployment on its host.
**Check what it is connected to first** — if it holds real Twilio credentials it is a month-old
build that could send real texts unattended, and if it points at the live MongoDB rather than
its own, that matters more. Back up its database before removing anything. Steps are in
`DEPLOY-NOTES.md`.

**Worth separating from this ticket:** there is now no safe place to test real texting. That is
why P5 exists (a test campaign left on live) and why P6 and P13 need live checks. It is a real
gap, but a bigger question than P3, and this server would not have closed it.

**Shut down 2026-12-22 (#115).** The staging deployment is stopped, its containers removed and
the domain no longer serves. Three things found on the way in were worth more than the shutdown:

**It was on the same box as other production systems.** `fdgsms.fillforge.cloud` resolves to
**187.127.186.115** — the FDG Demo Platform *production* host, which also runs artweel and
continuum behind a shared Traefik. So this was never an isolated server to switch off. Scoping
mattered: only the three `fdgsms-*` containers in `/home/ubuntu/fdg-sms/fdgsms-stable` were
touched, and all 13 neighbours were confirmed still running afterwards, with
`www.`/`admin.filldesigngroup.site` still answering 200.

**It shared production's Twilio account.** The account SID hashes to the same value on both hosts,
so staging could spend the live balance and send from the live numbers. It had **2 campaigns still
marked active** — but 0 active enrollments, and its last message was **28 July 2026**, so nothing
had actually been sent for five months. A latent risk rather than a realised one: anyone enrolling
a contact there would have sent real texts on the production account.

**It still had the port exposure that P4 fixed.** `:5000` and `:5175` were published on every
interface there, as production's were before #108 and #111. Moot now it is off.

**How it was taken down, in case it needs reversing:** `mongodump` first — 9.6K archive at
`/home/ubuntu/fdg-sms/fdgsms-stable/staging-retired-2026-12-22-1452.archive.gz`, restore-tested
into a scratch database (109 documents; 6 contacts, 2 campaigns, 5 enrollments, 18 messages, all
matching). Then `docker compose stop`, then `docker compose down` **without** `-v`. Checked before
running it that `n8n_default` is declared `external: true`, so the shared network could not be
removed — 6 other containers depend on it.

**What is left on that box, deliberately:** the `fdgsms-stable_mongo_data` volume, the backup
archive, the project directory and the two images. Nothing irreversible was done to the data. To
finish the cleanup: `docker compose down -v` in that directory, then remove the images — that
destroys the database, so take the archive off the box first.

### P4. Close the API port that bypasses Traefik
From fix #9 (login hardening): `docker-compose.yml` publishes port `5000:4000`, so the API can
be reached directly, skipping Traefik. There, `X-Forwarded-For` can be faked, so per-IP login
limits can be dodged (the overall login cap still holds).

**Plan:** remove the published port or bind it to `127.0.0.1:5000:4000`, after checking
nothing outside the server uses port 5000. Then redeploy live and check the site and webhooks.

**Changed 2026-12-22 (branch `fix/close-api-bypass-port`), and deployed the same day.**

`5000:4000` became `127.0.0.1:5000:4000`, the same form `mongodb` already uses.

**Why it mattered:** published on every interface, `http://82.25.109.223:5000` reached the API
around Traefik. The app runs with `app.set("trust proxy", 1)`, so a direct caller could set its
own `X-Forwarded-For` and be treated as any IP — dodging the per-IP login limit from fix #9.
The global cap (50 attempts / 15 min) still held, so this weakened the limit rather than
removing it, which is why it was a follow-up and not urgent.

**Two things confirmed before changing it, both of which make this safe:**
- **Traefik does not use the published port.** It reaches the container over the shared
  `n8n_default` network on port 4000 (`loadbalancer.server.port=4000`), so routing is
  untouched. `curl localhost:5000` still works on the box.
- **Twilio cannot have been using it.** `getStatusCallbackUrl()` returns "" for any base that
  is not `https://`, so callbacks always went through the domain.

Verified locally with `docker compose config`: `server` now resolves to `host_ip: 127.0.0.1`,
matching `mongodb`. The file still parses (`docker compose config -q`, exit 0) and CRLF endings
are intact.

**Answered at deploy time: nothing outside the box was using either port.** Before restarting,
`ss -tn state established` showed **no** connections on `:5000` or `:5175`, so no n8n workflow or
other caller was pointed at the IP:port. After the deploy, both ports **refuse from off the box**
while `https://fdgsms.filldesigngroup.cloud` and its `/api/health` still answer 200 — Traefik's
route over `n8n_default` is untouched, exactly as predicted. All three services bind to
`127.0.0.1` on the running host.

**The client port, left alone at the time, was closed afterwards** on branch
`fix/close-client-bypass-port` (#111). `client` was `5175:3000` on every interface — the same pattern,
lower risk (static files, nothing to authenticate), and fix #15 found that address serves the app
but cannot reach an API, so it was a broken mirror rather than a working way in. It was out of
P4's scope, and it stayed out: it went in as its own change. The reason for doing it then rather
than later is that P4 already needs a redeploy, and both lines are in the same file, so one
deploy closes both. All three services now bind to `127.0.0.1` (`docker compose config`:
`host_ip: 127.0.0.1` on client, server and mongodb).

### P5. Delete the live test campaign
"C1 delivery test (delete after)" (id `6b095806304a26d941db3168`) was made on live for the C1
delivery test. It's paused and has 1 contact (the test number) who finished both steps.

**Plan:** delete it from the Campaigns page when its report is no longer needed. Its 2 texts
($0.0166) stay in message history.

**Blocked, and then unblocked 2026-12-22 (branch `feat/delete-finished-campaign`).**

Asked to delete the campaign, I found it **could not be done at all** — not a permissions
problem, a missing feature:

- `deleteCampaign` refused any campaign with *any* enrollment ("Pause it instead of deleting"),
  and this one has 1 (the test number, which finished both steps);
- **nothing in the application can delete an enrollment.** `enrollmentRoutes.js` has no DELETE,
  and the controller has no delete function;
- the one `Enrollment.deleteMany` in the codebase is in the Stop service, and it only touches
  contacts that were *never sent step 1* (`status: "active"`, first step, `lastSentAt: null`).
  A contact that finished both steps is not pending, so Stop skips it — and that path also
  soft-deletes the contact, which is not wanted for a test number.

So the campaign was permanently undeletable through the UI, and would have needed `mongosh` on
the VPS. Rather than do database surgery, the rule itself was fixed.

**The new rule:** refuse while contacts could still be texted — the campaign is switched on, or
any enrollment is `active` or `paused` (paused counts: a paused campaign is resumable). With
nothing live left, the campaign's enrollments are removed with it.

**Messages are deliberately kept.** They are the record of what was sent and what it cost, and
the Inbox and spend figures read them. Deleting a campaign removes the plan and who was in it,
not the texts. The confirm dialog now says exactly that instead of a bare "cannot be undone",
and the success message reports the real counts from the server. A `campaign_deleted` audit log
is written (the `campaign` category had to be added to `SystemLog`, which otherwise would have
dropped it silently — same trap as P9's `contact`).

Tested: 12 unit tests (199 server tests pass), lint unchanged, build clean. Thirteen checks
against the real database, including the exact live case — a contact who finished both steps:
deleted, enrollment gone, **both texts still there**, audit log written, and refusals for a
switched-on campaign, an active contact, and a paused one, each leaving everything untouched. In
the browser a seeded campaign was deleted through the actual button: the dialog read as intended
and the banner said "1 enrollment removed, 1 message kept". Test data removed; local back to 2
campaigns, 3 contacts, 25 messages.

**P5 itself is still open.** This only makes it possible. The live campaign
(`6b095806304a26d941db3168`) can be deleted from the Campaigns page once this is deployed.

**Deleted on live 2026-12-23 (#116).** Campaign `6b095806304a26d941db3168` is gone, along with
its 1 enrollment; its **2 messages were kept**, which is what `deleteCampaign` is written to do.

**Done through the app's own handler, not a database delete.** `deleteCampaign` was called directly
inside the container with a stub `res`, so the real guard (`assessCampaignDeletion`) ran, the
enrollment cascade behaved as designed and the audit entry was written. A `deleteOne` in mongosh
would have skipped all three and could have orphaned the enrollment. It returned HTTP 200 and
*"Campaign deleted — 1 enrollment removed, 2 messages kept."*

**Checked afterwards:** the campaign and its enrollment are gone, its 2 messages remain, 15
campaigns are left with the same **9 still active**, and the total message count is unchanged at
48,719 — so nothing else was touched. The audit log records name, state, `isActive`,
`enrollmentsRemoved: 1` and `messagesKept: 2`.

**Backed up first, to the usual standard:** `pre-p5-delete-2026-12-23-0648.archive.gz`,
restore-tested into a scratch database before anything was deleted — 212,177 documents, all four
collection counts matching live, and the campaign itself confirmed present in the archive.

### P6. Show links and images in the inbox
Two separate problems behind one symptom — a text that was a link or a picture looks blank or dead
in the inbox.

- **Links aren't clickable.** `MessageBubble.jsx` prints the body as plain text, so a URL shows but
  can't be opened. Small fix: turn URLs into links (open in a new tab, `rel="noopener noreferrer"`),
  and do the same for the preview line in `ChatItem.jsx`.
- **Pictures are never saved.** There's no `NumMedia` / `MediaUrl` handling anywhere in the server
  and no media field on `SMSMessage`, so an inbound MMS arrives with an empty `Body` and renders as
  an empty bubble. The picture isn't lost in the UI — it was never stored.

**Plan:** do the link fix first (it's an hour). Then the picture side: read `NumMedia` /
`MediaUrl{n}` / content types in `webhookController`, store them on `SMSMessage`, and show them in
the bubble with the text.

**To decide:** Twilio's media URLs need the account credentials and expire, so either the API
proxies them per request (nothing stored on our side, breaks if Twilio deletes the media) or the
webhook downloads each file into `uploads/` (works forever, uses disk, needs a size cap). Proxying
is less work; downloading is safer for the record. Also worth knowing: sending pictures costs more
per message than plain texts, if outbound MMS is ever wanted too.

**Half done 2026-12-22 (branch `fix/inbox-links`): links are clickable. The picture side is not
started — it is waiting on the decision below.**

The two files this ticket named are dead code. Nothing imports `ChatWindow.jsx`, and it is the root
of the whole set (`ChatWindow` → `MessageList` → `MessageBubble`, and `ChatList` → `ChatItem`);
`ChatHeader.jsx`, `MessageInput.jsx` and `Sidebar.jsx` look like the same leftover. The inbox the
app actually serves builds its bubbles inline in `InboxPage.jsx`, so fixing the named files would
have changed nothing on screen. Deleting that set is worth a ticket of its own; not raised yet.

**Deleted 2026-12-22 on `chore/remove-dead-components` (#112).** Ten files, 295 lines: the eight named
here plus `data/chats.js` (mock chat data nothing imports) and `pages/HomePage.jsx` (a page
`App.jsx` neither imports nor routes — `path="/"` goes to `DashboardPage`). Found by walking the
import graph from `main.jsx` and every test file, not by reading the list above: the first run
reported 15 dead files including `AuthContext.jsx` and `api.js`, which was a bug in my matcher
(it excluded `{`, so every named import was missed). Corrected, and then each candidate
cross-checked by name — every reference to one came from another file in the set, so the set is
closed. No CSS to remove: none of their BEM classes (`chatwindow`, `messagelist`, `sidebar__top`
and the rest) appear in `App.css` at all. `empty` and `sidebar` do, but belong to live code —
`.sidebar` has 23 rules for the real nav. The bundle is the same size afterwards (397.85 →
397.87 kB, CSS hash unchanged), because tree-shaking already excluded them: this is a
readability change, not a size win.

What was done instead:
- `client/src/utils/linkify.js` — splits message text into text and link parts. Only `http://`,
  `https://` and `www.` are matched, on purpose: matching bare domains turns "Thanks.Call me" into
  a link, and matching any scheme would let a contact send `javascript:` or `data:` and have it
  rendered as something clickable.
- `client/src/components/Linkified.jsx` — renders those parts as React children, so the text is
  still text. There is no `innerHTML` anywhere in this path; a contact cannot text us markup.
  Links get `target="_blank"` and `rel="noopener noreferrer"`.
- `App.css` — the global rule is `a { color: inherit; text-decoration: none }`, so without a rule
  of its own a link in a bubble looked exactly like the text around it. Colour stays inherited
  because inbound and outbound bubbles have different backgrounds; the underline reads on both.

**The preview line in the conversation list was deliberately left alone.** That line sits inside a
row whose whole job is to open the conversation, so a link there would swallow the click that
selects the chat. The ticket asked for it; the bubble is where a link is actually usable.

Tested: 16 unit tests via `npm --prefix client test`, using Node's own test runner — no new
dependency. They cover trailing punctuation (`https://example.com.` keeps the full stop out of the
link), balanced brackets (`.../Foo_(bar))`), two links in one message, and that `javascript:`,
`data:`, `file:` and `vbscript:` are never linked. Checked on screen too: a message containing all
four cases rendered 3 anchors with the right `href`s, left `javascript:alert(1)` as plain text, and
produced no tags in `innerHTML`. The test message was deleted afterwards.

**Picture side done 2026-12-22, by proxying** (your call: no disk, no deploy change, and because
the bubble points at our own route either way, it can be swapped for stored copies later without
touching the inbox).

**The ticket had the cause wrong.** It says an MMS "arrives with an empty Body and renders as an
empty bubble". In fact `handleInboundSMS` began `if (!From || !Body)` and returned early, so a
picture sent with no caption was logged as "missing required fields" and **never stored at all**.
It was not a rendering problem; the text was being thrown away. `body` was also `required: true`
on the model, so it could not have been saved even past that guard.

- `utils/inboundMedia.js` — reads `NumMedia` / `MediaUrl{n}` / `MediaContentType{n}`, capped at
  Twilio's limit of 10 so a webhook claiming `NumMedia=100000` cannot make us build a huge array.
- `models/SMSMessage.js` — a `media` array, and `body` is now required only when there is no
  media, so an outbound text still cannot be saved without one.
- `controllers/messageMediaController.js` + `GET /api/messages/:id/media/:index` (signed in only)
  — fetches the file from Twilio with the account credentials and passes it through. Nothing is
  written to disk.
- The conversation list would have shown a blank preview line for a caption-less picture, so it
  now reads `[photo]` / `[2 photos]` / `[attachment]`.
- `components/MessageMedia.jsx` — the route needs our bearer token, so an `<img src>` would get a
  401. It fetches the bytes and makes an object URL, revoking it on unmount.

**Two things worth keeping:**
- **The URL is checked against Twilio's hostname twice** — when stored and again before every
  fetch. Without that second check the route would fetch any URL that reached the database,
  including `169.254.169.254` and anything else inside our network. A record is not a reason to
  trust it.
- **Only JPEG, PNG, GIF and WEBP render inline.** Anything else is served as
  `application/octet-stream` with `Content-Disposition: attachment` and `nosniff`, so a contact
  cannot get an SVG or an HTML file rendered inside our page.

Tested: 15 unit tests (110 server tests pass), plus a run against the real database covering 20
checks — a caption-less picture is now stored, its preview line reads `[photo]`, a plain text
still arrives, an empty text with no picture is still dropped, the proxy sends Basic auth and the
right headers and streams the bytes, a bad id / missing index / negative index are refused, a
non-Twilio URL planted in the record is refused without any fetch happening, and an SVG is forced
to download. All test data was deleted afterwards.

Checked in the browser too, and it caught what the server-side tests could not: the component
asked for `/api/api/messages/...`. `VITE_API_URL` already ends in `/api`, and every other call
omits it. Fixed; the request now reaches the route and comes back 503 "Twilio is not configured",
which is right for this machine — the credentials here are blank on purpose.

**Not verified locally:** the picture actually rendering, since that needs real Twilio credentials
and a real MMS, neither of which exists here. Everything either side of it is covered — the server
streams the right bytes and headers, and the client reaches the route and handles failure — so
what is untested is the Twilio fetch itself. Worth one check on the live site with an actual
picture text.


### P7. Finding things on the Enrollments page — status filter and search
Enrollments can be `active`, `paused`, `completed`, `stopped`, `replied` or `failed`, and the page
shows all of them mixed together. The only dropdown there is page size. There's **56,711** rows
and no search either, so finding one contact's enrollment means paging 25 at a time.

**Plan:** two parts, same page.
- **Status filter** — front-end only. The API already takes `?status=`
  (`enrollmentController.js:312`). Add a dropdown next to the page-size one and pass it through,
  resetting to page 1 when it changes.
- **Search by contact** — needs the API too. The list endpoint has no search parameter, so add
  one that matches name, phone or email on the joined contact, then a search box on the page.
  Of the two this is the one that's actually missing; the filter is just unexposed.

**Done 2026-12-22 (branch `fix/enrollments-filter-search`).** Both halves, as planned. The
filter was indeed already there and only unexposed; the search is new on the API.

Three things the plan did not say, decided while building:
- **A search that matches nobody must match nothing.** The filter rules live in
  `services/enrollmentListQuery.js` as pure functions, and the contactId clause is set even when
  the id list is empty. Setting it only when ids were found is the natural shortcut and it turns
  "nobody by that name" into all 56,711 rows. There is a test named after it.
- **The contact match is capped at 5,000** and the response says when the cap was hit, so a
  partial answer is never shown as a complete one. A search matching more contacts than that is
  browsing, and an unbounded `$in` of ObjectIds is a query megabytes wide.
- **An unknown `?status=` is ignored** rather than passed to Mongo, where it returns an empty
  page that reads as real data. `filters.status` echoes what was actually applied.

The search deliberately does **not** exclude soft-deleted contacts: the unfiltered list shows
their rows (a campaign Stop soft-deletes), so excluding them would fail to find a row that is
plainly visible when you scroll to it.

Client: 400ms debounce, and a request counter that discards out-of-order responses. Two CSS
rules are scoped to outrank `.chat-panel button` and `.chat-panel input[type="search"]`, which
reach every page body through `<main class="chat-panel">` — the same mechanism that swallowed
`.ctx-toggle` (P19) and `.chat-back` (P22). A fixed 240px search box also pushed the header 72px
off a 375px screen; it now shrinks instead.

**Not covered:** only 5 enrollments and 3 contacts exist locally, so the cap and the paging
interaction with a filter are tested by unit test and reasoning, not observed at scale.

### P8. "Imported but not enrolled" view
After an import there's no way to see which contacts never ended up in a campaign — they're mixed
in with everyone else on Contacts.

**Plan:** a filter that lists contacts with no enrollment rows at all, with their upload batch and
import date, so they can be selected and enrolled from there.

**To decide:** where it lives — a filter on the Contacts page, a tab on the Upload page (there's
already an `UploadBatch` model, so it could be per-import), or its own page.

**Done 2026-12-22 (branch `feat/contacts-not-enrolled`).** `?enrolled=no` on the contacts
endpoint, and a third dropdown on the Contacts page: *All contacts / Not in any campaign / In a
campaign*.

**The "where does it live" question answered itself.** The Contacts page already has row
selection, a campaign picker and an *Enroll Selected* button. So the ticket's "selected and
enrolled from there" needed no new code at all — only a way to narrow the list. A tab on the
Upload page or a page of its own would have meant rebuilding all of that.

There is no flag on a contact saying whether it is in a campaign, so this is an anti-join
against `enrollments`, where live holds ~56,700 rows. Three things in
`utils/contactEnrollmentFilter.js` keep that honest, each with a test:
- the correlated lookup stops at the first hit (`$limit 1`) instead of pulling every enrollment
  a contact has; `Enrollment.contactId` is already indexed;
- the upload-batch lookup runs *after* `$skip`/`$limit`, so it joins one page rather than the
  whole collection;
- rows and the count come from one `$facet`, so the anti-join is paid for once per request.

`enrolled=all` keeps the original `find` + `countDocuments` path untouched, so the common case
gains nothing to go wrong. A value that is not all/yes/no is refused with a 400 rather than
quietly falling back to "all", which would look like a broken filter.

The *Imported* column (date plus the upload file name) shows only in the not-enrolled view,
where the ticket asked for it, so the default table does not get wider — P19 was about overflow.

Tested: 17 unit tests on the pipeline shape (204 server tests pass), lint unchanged, build
clean. Against the real database, 14 checks: the right contacts in each set, batch name and
import date joined on, a contact with no batch handled, the helper field not leaked, `total` and
paging following the filter, combining with search and status, soft-deleted contacts excluded,
and a contact leaving the list once enrolled. In the browser the list went 3 → 1 with the column
appearing, back to 3 with it gone, no sideways scroll, and selecting a row from the filtered
view brought up the existing enroll bar with the campaign picker working.

### P9. Edit a contact's first name
A first name that came in wrong from a spreadsheet can't be corrected afterwards, and campaign
texts use it, so every step goes out with the wrong name.

**Plan:** make the first name editable on the contact (Contacts page / contact detail), and
recompute `fullName` from first + last when it changes, the way the import does
(`contactImportController.js:39`). Log the change like other edits.

**To decide:** whether the last name and full name should be editable at the same time.

### P10. Import: first name = first word only
Imports keep whatever is in the name column, so "Mary Ann Fletcher" or "John (Owner)" becomes the
first name and the text reads wrong.

**Plan:** in `contactImportController`, take only the first word of the first-name field (trim,
split on whitespace), keeping the rest for the full name.

**To decide:** new imports only, or also a one-time pass over the contacts already in the
database. A backfill would change names on contacts that are mid-campaign, so later steps would
start using the corrected name — fine, but worth saying out loud.

**Both done 2026-12-22 (branch `fix/contact-first-names`).** P9 and P10 are the same concern —
the name a real person is greeted by in a text — and they share the full-name rule, so they were
done together rather than written twice.

`utils/contactNames.js` holds both rules.

**P10, on import.** "Mary Ann Fletcher" in the first-name column now gives `firstName` "Mary" with
`fullName` "Mary Ann Fletcher", so nothing is lost. A mapped full-name column still wins, exactly
as before. Applied in **both** the preview and the commit step, not just the preview: the commit
step's rows come back from the client rather than from the batch we stored, so the preview's
version of them is not guaranteed. That makes idempotency a requirement, and there is a test for
it — a second pass must not shorten the full name to its first word.

**P9, on edit.** There was no update endpoint for a contact at all, only get, bulk-tags and
remove-from-do-not-text, so this is a new `PATCH /api/contacts/:id/name` plus an editor in the
Contacts detail card. The card also now shows First name and Last name; it only ever showed Full
Name, which is not the field the texts use.

**Answering the two open questions:**
- *Should the last name and full name be editable too?* Yes, all three — but `fullName` is
  recomputed from first + last **only when it was derived from them in the first place**. After
  P10 most contacts deliberately have a `fullName` longer than first + last, and recomputing on
  every edit would quietly destroy it. Changing "Mary" to "Marie" leaves "Mary Ann Fletcher"
  standing; the full name can still be edited directly.
- *Does an edit apply the first-word rule?* No. Someone typing "Mary Ann" by hand means it. That
  rule is for spreadsheets.

**One thing found on the way:** the edit was going to be logged under category `contact`, which
was not in `SystemLog`'s enum. `createSystemLog` swallows its own errors, so the audit trail this
ticket asks for would have silently never been written. `contact` is now a valid category and a
filter option on the Logs page.

Tested: 17 unit tests (163 server tests pass), lint unchanged, build clean.

A real import through the actual preview and commit handlers:

| in the file | firstName | fullName |
| --- | --- | --- |
| `Mary Ann Fletcher` | `Mary` | `Mary Ann Fletcher` |
| `John (Owner)` + `Smith` | `John` | `John (Owner) Smith` |
| `Jane` + `Doe` | `Jane` | `Jane Doe` |
| `   Robert   James   ` + `Brown` | `Robert` | `Robert James Brown` |

In the browser: the detail card showed "Mary — used in texts", editing the first name to "Marie"
saved, left the full name untouched, closed the editor, refreshed the list and kept the page.
The audit log recorded `changed: ["firstName"]` with before and after. Ten more checks covered the
derived case, a no-op save, and every refusal (bad id, missing contact, empty patch, non-text,
over-long, and leaving a contact with no name at all). All test data deleted afterwards.

**The rule is behind a switch** (asked for 2026-12-22): *Settings → "Imports: use only the first
word as the first name"*, stored as `trimImportedFirstName` on `AutomationSettings`.

**Default on.** It is the behaviour the ticket asked for, so leaving it alone keeps the fix
working; the switch is the way out of it rather than the way into it. Off, an import stores the
first-name column exactly as it came, which is how it behaved before P10. The full name is built
the same way either way, and the setting is read in both the preview and the commit step.

Note that *off* still tidies whitespace: it means "do not take only the first word", not "store
the raw cell".

Checked by running a real import through the actual handlers with the setting each way:

| setting | `Mary Ann Fletcher` | `John (Owner)` + `Smith` |
| --- | --- | --- |
| on | `Mary` | `John` |
| off | `Mary Ann Fletcher` | `John (Owner)` |

Full names were identical in both runs. In the browser the toggle saved, survived a reload both
ways, and left the other settings alone. The stored setting was put back as it was afterwards.

**Still open (P10):** whether to run a one-time pass over the contacts already in the database.
Nothing here changes them — only new imports, and only while the switch is on. A backfill would
change names on contacts that are mid-campaign, so their later steps would start using the
corrected name. Asked on 2026-12-22 and deferred; the full name is kept, so a backfill would be
reversible.

### P11. Date filter in the inbox
The inbox is one long list with no way to narrow it to a day or a range.

**Plan:** server and client. `conversationController` takes no query parameters at all, so add
`from` / `to` on the list endpoint (filtering on `lastMessageAt`), index if needed, then a date
range control in the inbox. Decide whether it filters conversations by their last message or
filters the messages inside an open conversation — probably both, eventually.

**Done 2026-12-22 (branch `fix/inbox-date-filter`).** `from` / `to` on the conversation list
endpoint, and a pair of date boxes above the inbox list.

**The dates are read as days in the account timezone**, not the server's or the browser's. A
plain `2026-12-22` is a calendar day with no zone, and after P23 the account timezone is what the
rest of the app means by a day — so building the window from UTC would quietly drop or add
conversations either side of midnight. `utils/dateRangeFilter.js` holds that, and it is covered
by tests in both EST and EDT.

Three things that are easy to get wrong, each with a test:
- **`to` is inclusive of the whole day.** Picking one date means that day up to midnight, done
  with `$lt` on the start of the following day rather than `$lte` on 23:59:59, so nothing in the
  last second is lost.
- **The next day is calendar arithmetic, not +24 hours.** On 8 March 2026 the day is 23 hours
  long, and adding a fixed 24 would overrun it.
- **A date that cannot exist is refused.** `Date.UTC` turns 31 February into 3 March rather than
  rejecting it, so without a round-trip check the endpoint would answer a nonsense date with a
  different day's conversations. The shape check alone was not enough.

`total` is now counted with the same filter. It was `countDocuments()` with no argument, which
would have had the page claim more conversations than it was showing. `lastMessageAt` also gained
an index — every list call already sorted on it, filter or no filter.

Tested: 19 unit tests (187 server tests pass), lint unchanged, build clean. Against the real
database: no filter 3, the newest day 2, an empty range 0 with `total` 0, and 400s with readable
messages for a bad date, an impossible one, and `from` after `to`. In the browser the list went
3 → 2 on picking 2 April, one request per change with the right query string, Clear restored all
three, and at 375px the boxes wrap to 142px each with no sideways scroll.

**Left out:** filtering the messages *inside* an open conversation. The plan called that
"probably both, eventually"; this is the list half, which is what the ticket's complaint was
about.

### P12. Stop a campaign from starting new contacts
Today there's Stop (final, ends it for everyone — C5) and Pause (`isActive: false`, stops
everything including people mid-sequence). There's no "let the people already in it finish, but
don't start anyone new".

**Plan:** that behaviour already exists — `Campaign.state: "finishing"` means exactly "no new
contacts; in-progress contacts finish their steps", and `automationWorker.js:256` already honours
it. Right now nothing but `campaignScheduleService` can set it, and only for `end_date` or
`contacts_ran_out`. So: add a button that sets `state: "finishing"` with
`finishingReason: "manual"`, show it on the campaign card, and allow going back to `running`
(`campaignController.js:197` already un-finishes an end-date campaign, so follow that).

**Done 2026-12-22 (branch `fix/campaign-finishing`).** As the plan said: the behaviour was
already there and only the trigger was missing. `acceptsNewContacts` returns false for any
`finishing` campaign whatever the reason, so `automationWorker.js:240` already starts nobody new.
This adds the third reason, `manual`, a `POST /api/campaigns/:id/finishing` endpoint and a card
button reading **No new contacts** / **Allow new contacts**.

Four things the plan did not say:
- **Only a manual finish can be undone from the card.** Undoing an `end_date` or
  `contacts_ran_out` finish would last about a minute before `updateCampaignStates` set it back,
  so each is refused with the thing that *would* change it (move the end date; add contacts).
- **Resuming is refused once the end date has passed**, for the same reason: it would flip to
  running and be finished again a minute later under a different reason.
- **The write is conditional on the state it was decided from.** The scheduler runs every minute
  and may have moved the campaign since it was read; a lost race returns 409 rather than
  overwriting.
- **Enrolling is still refused, with new wording.** `prepareForNewContacts` said "reached its
  end", which sent people looking for an end date that isn't there. Refusing is right, not just
  consistent: the worker would never start them, so they would sit `active` for ever and the
  campaign could never reach `completed`.

**Known consequence, warned about in the confirm dialog:** a campaign set to finishing with
nobody mid-sequence is marked `completed` by the scheduler within a minute, and completed is
terminal. Verified both ways on throwaway data: with an active enrollment it stayed `finishing`
and kept `reason: manual`; with none it became `completed`.

**Not covered:** no observation of the worker actually declining to start a contact, which needs
sending. That path is `acceptsNewContacts`, which is unchanged and already tested.

### P13. Low Twilio balance guard
Nothing in the server reads the Twilio account balance. When it runs out, campaigns keep trying
and every send fails.

**Plan:** read the balance (Twilio's Balance API is free) on a schedule — the automation worker's
run is the obvious place — and when it's under the limit, pause campaigns the same way the
undelivered auto-pause does (`isActive: false` with a `pausedReason`), plus a system log. Limit
configurable in Settings next to the other automation settings, default **$5**.

**To decide:** whether campaigns resume by themselves once the balance is topped up or have to be
resumed by hand (auto-resume is friendlier but can restart sending unattended), and whether
anything should be sent out when it trips — there's no email or alerting in the app today, so a
system log plus a banner may be all there is.

**Done 2026-12-22 (branch `feat/low-balance-guard`).** The automation worker's slow sweep
(once a minute) reads the Twilio balance and, at or below the limit, pauses every active
campaign. Limit in Settings, default **5** in the account currency.

**Both open questions were decided by following the undelivered auto-pause**, which already
exists and does the same job for a different cause:
- **No auto-resume.** Topping up does not restart anything; you press Resume on each campaign,
  exactly as after an undelivered pause. Money running out is usually a surprise, and campaigns
  quietly restarting unattended is worse than switching them back on.
- **Nothing is sent out.** There is no email or alerting in the app, so it writes a warn system
  log and the reason lands in each campaign's `pausedReason`, where the UI already shows it.
  Pausing uses the same three fields (`isActive`, `pausedReason`, `autoPausedAt`), so a campaign
  stopped for either reason looks and resumes identically.

**The rule that matters most: a balance that cannot be read is not a low balance.** Twilio being
unreachable for a minute must never pause every campaign on the platform. Tests cover a failed
read, a missing balance, a non-numeric one and an unconfigured account — all pause nothing.

Three traps found while writing the tests, all the same root cause — **`Number(null)`,
`Number("")` and `Number(" ")` are `0`**, and zero means "empty account":
- a `null` balance from Twilio would have paused everything;
- an empty-string balance likewise;
- a `null` threshold would have been read as a limit of 0 rather than "not set".

`toFiniteNumber` now rejects all of those. An absent limit falls back to the default; a present
but nonsensical one does nothing at all, rather than being guessed at.

Pausing is one `updateMany` over active campaigns, so a sweep while the balance is still low
pauses nothing more and writes no further log — no minute-by-minute repetition.

Tested: 17 unit tests (233 server tests pass), lint unchanged, build clean. Fourteen checks
against the real database with the balance injected: unreadable pauses nothing, healthy pauses
nothing, low pauses with the right reason and a warn log, a second sweep is silent, topping up
does not resume, switched off does nothing at a zero balance, and the real Twilio path locally
(credentials deliberately blank) reports unreadable and pauses nothing. Settings verified in the
browser: default 5, saved 12, persisted across a reload, unchecking disables the number.

**Confirmed on live 2026-12-22.** `client.balance.fetch()` ran against the real account and
returned **6.8585 USD**, so the guard reads a real figure rather than erroring. It did not pause
anything, which is correct: 6.86 is above the default floor of 5. Worth knowing that leaves only
**$1.86 of headroom, about 220 texts**, and 9 campaigns are active — so the next thing to happen
here is a top-up or a deliberate change to the threshold, not a code change. P6's media fetch is
still the one unexercised Twilio call.

### P14. AI replies ignore the sending window
The sending window in Automation settings (`startHour` / `endHour`, default 9–18, in the settings
timezone) is only checked in one place: `automationWorker.js:186`, via `isWithinSendingWindow`.
`aiReplyWorker.js` never imports it and has no hour, window or timezone check anywhere, and
`AiSettings` has no hours of its own. So a contact who texts in at 2am gets an AI answer at 2am,
even though no campaign text would go out until 9am.

**Plan:** have the AI worker check the same window before it sends. The eligibility check in
`aiReplyService.evaluateInboundAiEligibility` already returns a reason string, so an
`outside_sending_window` reason fits the existing pattern, and the job can stay pending instead of
being dropped.

**To decide:**
- **Hold or skip.** Holding the job until the window opens means someone who texts at 2am gets an
  answer at 9am — seven hours later, replying to something they may have moved on from. Skipping
  means they get no AI answer at all and it lands in the inbox for a human. Holding is probably
  right, with a cap (e.g. drop it if it's been waiting more than N hours).
- **Whose hours.** Reuse the Automation window, or give the AI its own hours in AI settings. The
  AI answers people who just texted us, which is a different situation from cold campaign sends,
  so a wider window (say 8–21) may be wanted.
- **Drafts are not sends.** In `draft` / `hybrid` mode the AI only writes a draft for a human to
  approve. Generating a draft at 2am is harmless — only the actual send needs gating. Worth making
  sure the check sits on the send, not on the generation.

**Done on `fix/ai-reply-sending-window` (2026-12-21).** All three questions answered as the
ticket leaned.

**Hold, with a cap of 24 hours.** Not 12: a text at 7pm against a 9–18 window waits 14 hours
until the next morning, which is the ordinary overnight case and must survive. The cap exists
for jobs stranded by something larger, like AI being switched off over a weekend.

**The Automation window, not hours of its own.** Adding AI hours would mean a settings field
with no UI behind it — half a feature. The existing window is the conservative default, and
giving the AI a wider one later is a small change on top of this.

**Gated on the send, in two places.** Drafts and escalations return before either gate, so a
2am draft is still written for the morning. The second gate sits on the send itself. The first
is a cost guard: in `auto` mode every reply is a send, so generating while the window is shut
would pay for an answer that cannot be used — that one check happens before the AI call.

Mechanically: a new `deferredUntil` on `AiReplyJob`, set to the next window opening, with the
worker's candidate query ignoring jobs whose time has not come — otherwise a held job would be
re-claimed on every poll. A hold gives back the attempt that claiming consumed, so a text
arriving overnight still has its full retry budget in the morning. `getAutomationSettings` moved
out of `automationWorker` into a service, since importing one worker from another would have
been the wrong shape, and the comment there claiming "AI replies are not limited by it" is now
false and was corrected.

The decision itself is a pure function in `services/ai/sendWindow.js` with 9 tests covering 2am,
the overnight wait, the cap, 24-hour and overnight windows, the account zone against the server's
UTC clock, and a DST crossing. 95 server tests pass. Verified against local Mongo that a job
deferred into the future is skipped while null and past ones are picked up, and that the server
boots and cycles both workers with no errors.

**Not covered:** no end-to-end run of a real 2am reply — that needs Claude and Twilio
credentials, which are blank locally on purpose.

### P15. Delivered per step in the report's "Per day" table
The campaign report's **Per day** table has one "Step 1 delivered" column and nothing for the
later steps, so you can't see how many step 2 texts landed on a given day.

That column isn't a per-step breakdown — it's there for C3. The daily target is counted in step-1
deliveries ("420 / 500 step-1 delivered" on the campaign card), so the per-day aggregation
hardcodes `firstStep` (`campaignReportController.js:111`) and ignores every other step.

**Plan:** three places.
- `campaignReportController.js:111` — add `stepNumber` to the per-day `$group` key so delivered
  comes back for every step, not just the first.
- `campaignReportController.js:180` — roll it into each day row as `deliveredByStep`.
- `CampaignReportPage.jsx:274` — header and cells.

Generate one column per step the campaign actually has (the report already carries them in
`r.steps`) rather than hardcoding a step 2, so a 3-step campaign needs no further work.

Leave the existing `step1Delivered` field alone: `campaignController.js:431` feeds it to the
daily-target display on the Campaigns page, and that's C3 logic not worth disturbing for a column.

**Note:** on campaigns from before fix #18 the later-step numbers will be understated for the same
reason as everywhere else — see P2.

**Done 2026-12-22 (branch `fix/report-delivered-per-step`).** All three places as planned,
plus one change the plan did not call for.

- `campaignReportController.js` — `stepNumber` added to the per-day `$group` key, and the
  hardcoded `step1Delivered` conditional sum dropped from the pipeline.
- The roll-up moved out of the controller into `utils/campaignReport.js` as `buildPerDay`, so
  the risky part can be tested without a database. Adding the step to the key splits each day
  into more rows, and the day totals have to come out the same as before; there is a test that
  says exactly that.
- `CampaignReportPage.jsx` — one column per step, generated from `r.steps`, so a 3-step
  campaign needs no further work.

Two details worth keeping:
- **Columns come from the report's step rows, not the campaign's steps.** Those rows already
  include a step number that appears in texts but is no longer on the campaign, so a step
  removed later does not quietly drop out of the table.
- **`step1Delivered` is still returned.** It is C3's daily-target number on the Campaigns page
  (`campaignController.js:431` computes its own), and it is now derived from the campaign's
  first step rather than the literal number 1.

Verified against the real pipeline on throwaway data: 10 texts over two steps came back
`sent 10, delivered 6, undelivered 1, waiting 3, deliveredByStep {1:4, 2:2}`, and the day totals
matched the old day-and-outcome grouping. Then on screen with a 3-step campaign: Dec 21 read
`8 sent, 7 delivered, 1 undelivered, 4 / 2 / 1 by step` — the per-step columns add up to the
Delivered column. All of it deleted afterwards.

**Not covered:** campaigns from before fix #18 will understate the later steps for the same
reason as everywhere else — see P2.

### P16. Forgot password / password reset
Not implemented, and nothing in the app could support it as it stands. `authRoutes.js` has one
route, `POST /login`. There is no `User` model: `authController.js:59` compares the submitted
email and password straight against `process.env.ADMIN_EMAIL` and `ADMIN_PASSWORD`. There is no
email capability anywhere in the server either — no nodemailer, SendGrid, SMTP or anything else.
So a forgotten password today means editing `.env` on the VPS and restarting the containers.

Marked ⏸ because the first decision isn't how to build it, it's which problem is being solved.

**To decide first — how far this goes.**
- **Just rotate the one password.** A "change password" screen for the logged-in admin, with the
  hash kept in the database instead of the environment. Solves "I want to change it" but not
  "I'm locked out". Smallest by far.
- **Reset by SMS.** Twilio is already wired up and paid for, so a code to a known admin number
  needs no new provider and no email bill. Fits this app better than email does.
- **Reset by email.** Needs an email provider chosen, paid for, domain records set up and the
  deliverability looked after. Most familiar to users, most new moving parts.
- **Real accounts.** More than one login, each with their own password and maybe roles. The
  biggest piece, and only worth it if more than one person will ever log in.

**What any of the last three need:** a `User` model with properly hashed passwords (bcrypt or
argon2, never the current plain comparison), a reset token that is single-use, expiring and stored
hashed, and a migration path off `ADMIN_EMAIL` / `ADMIN_PASSWORD` that doesn't lock anyone out
mid-deploy.

**Worth remembering when it's built:**
- Don't reveal whether an address or number is registered — the same answer either way.
- Rate-limit the request endpoint. `utils/attemptLimiter.js` already does this for login and can
  be reused.
- `JWT_EXPIRES_IN` is `7d`, so tokens issued before a reset stay valid for up to a week. A reset
  should invalidate them, which today there's no mechanism for.
- This is the live admin login on a running system, so it wants a careful rollout rather than a
  straight deploy.

**Decided 2026-12-21: deferred to phase 1, not built standalone.** Of the four options above,
the first three all end up rebuilt: each needs a `User` model, hashed passwords and a migration
off `ADMIN_EMAIL` / `ADMIN_PASSWORD`, which is exactly what phase 1 of `SAAS-DIRECTION.md`
builds anyway. Doing it twice buys a few months of convenience for one admin at the cost of
throwing the work away.

So P16 stays ⏸, but now for a recorded reason rather than an open question: it is **blocked on
phase 1 starting**, not on anyone deciding anything. When real user records exist it stops being
a task of its own and becomes a line item inside auth.

One thing not to lose in the meantime: `authController.js` compares the submitted password
against `ADMIN_PASSWORD` in plain text. That is not a P16 problem to solve — hashing belongs
with the `User` model — but it is worth knowing it is the current state of the live admin login.

### P17. Fix the stale admin comment in `.env.example`
`.env.example` says `# First admin account, created on startup if missing` above `ADMIN_EMAIL`
and `ADMIN_PASSWORD`. Nothing creates an account on startup — there's no user collection at all,
and those two values are only ever read in the login comparison
(`authController.js:59`). The comment describes a design the code doesn't have, which is
misleading for anyone setting the project up.

**Plan:** reword it to say what's true — these are the only login credentials, read from the
environment at login, and changing them means editing `.env` and restarting. Found while checking
P16; a one-line change, worth doing whether or not P16 ever happens.

**Done 2026-12-22 (branch `docs/env-admin-comment`).** Checked before rewriting: there is no
`User` model, nothing in `index.js` seeds anything, and `ADMIN_EMAIL` / `ADMIN_PASSWORD` appear
in exactly one place — `authController.js:59-60`, read from the environment at login. So the
comment described a design the code has never had.

The replacement says what is true: these two values *are* the account, there is no sign-up and no
password reset, and changing the login means editing the file and restarting. It also notes that
`ADMIN_PASSWORD` is held and compared as plain text, which is the part someone setting the
project up most needs to know.

The same two keys sit in `server/.env.example` with no comment at all, so the same note went
there — one file corrected and the other left silent would just move the confusion.

Docs only: no code, no tests, nothing to verify beyond the claims above.

### P18. Dashboard enrollment numbers are wrong
The Dashboard says **Total Enrollments 25** and its "Enrollment status" chart reads 0 active / 11
completed / 14 stopped. The Enrollments page says **56,711** — 0 active, 42,185 completed,
14,526 stopped. The Dashboard is the first screen anyone sees, and its figures are off by three
orders of magnitude.

`DashboardPage.jsx:65` calls `apiFetch("/enrollments")` and then takes `items.length`. That
endpoint is paginated and defaults to 25 (`enrollmentController.js:309`), so "Total Enrollments"
is the page size, and the chart below it is a breakdown of whichever 25 rows came back.

**Plan:** do what the contacts stat on the same page already does — ask for `?page=1&limit=1` and
read `pagination.total`. The status split should come from the server as counts, not from
counting rows in the browser; `enrollmentController.js:341` already builds exactly that summary.

**Also on the same page:** the Conversations stat is `items.length` too, and `/conversations`
takes no pagination at all, so every dashboard load downloads all 942 conversations to count
them. Worth a count endpoint while this is open.

**Done on `fix/dashboard-counts` (2026-12-21).** The Dashboard now asks for
`/enrollments?page=1&limit=1` and reads the server's `stats` block, which is already counted
across every enrollment, so the four stat cards and the chart all come from the database rather
than from a page of rows. `getConversations` took an optional, capped `limit` and now returns
`total`; the Inbox omits `limit` and still gets the whole list, while the Dashboard asks for 4 and
reads `total`. Bar-chart labels are thousands-separated, since the numbers are now three orders
larger. Verified locally against 265 seeded enrollments: before, 25 total and a 25/0/0 split;
after, 265 with the true 40/153/72. Seeded rows were deleted afterwards.

### P19. Layout overflow, and an icon that renders invisible
Three CSS problems found in the 2026-12-21 review. Small, unrelated to each other, grouped because
they're all one afternoon.

- **The chat details toggle is invisible.** The button left of "Delete chat" in the Inbox renders
  as an empty box. Its SVG computes to **0.4px × 16px** — it's a flex child with `flex-shrink: 1`
  and no width of its own, so it collapses. `flex-shrink: 0` or an explicit width fixes it. The
  button works and is correctly labelled for screen readers; it just can't be seen.
- **The Inbox conversation list scrolls sideways.** `.inbox-sidebar` is 324px wide with a
  **3071px** scroll width. `.conv-main` doesn't truncate, so previews are cut mid-word and a
  horizontal scrollbar sits under the list. Needs `min-width: 0` on the flex child plus
  `white-space: nowrap; overflow: hidden; text-overflow: ellipsis` on the preview line.
- **Contacts and Enrollments push the whole page sideways.** `.contacts-page` is 857px wide with a
  1243px scroll width and `overflow-x: visible`, so the overflow becomes a page-level scrollbar
  instead of staying in the table. The campaign report already solves this with a `.table-scroll`
  wrapper — reuse it.
- **Icon buttons with no accessible name** — 13 of the 20 buttons on the Inbox announce as just
  "button" to a screen reader. Mostly icon-only buttons missing an `aria-label`. Same markup pass
  as the item above it, so it belongs here rather than on its own.

**Done on `fix/layout-overflow-and-icons` (2026-12-21).** Measuring each one first changed three
of the four diagnoses:

- **The toggle.** Not a shrinking flex child. `.chat-panel button` is specificity (0,1,1) and
  beat `.ctx-toggle` at (0,1,0), so it imposed `padding: 10px 16px` on a 34px button, leaving a
  0px content box — hence the 0.4px icon. The same loss also overrode `display: none`, so the
  button was showing at *every* width, not only ≤1280px where the drawer exists. Scoping the
  rules to `.chat-header-actions .ctx-toggle` fixes both: the icon measures 16×16 below 1280px
  and the button is correctly absent above it.
- **The sidebar.** `.conv-main` already had `min-width: 0` and `.conv-preview` already had the
  ellipsis rules — but `.conv-preview` is a `<span>`, and `overflow`/`text-overflow` do nothing
  on an inline box. One long preview took the sidebar's scroll width to 1059px; with
  `display: block` it stays at 339px and the text clips.
- **Contacts/Enrollments.** The `.table-scroll` wrapper alone was not enough: the real cause was
  grid blowout, since grid items default to `min-width: auto`, so the card could not shrink.
  Needed `minmax(0, 1fr)` on the layout plus `min-width: 0` on the cards. **Logs** shares that
  layout rule and so was wrapped too, to keep the change safe.
- **Accessible names.** The unnamed buttons were the conversation rows themselves, not icon-only
  buttons — every icon button in the bulk bar already carries visible text. Each row now has an
  `aria-label` naming the contact and any unread count.

Still open, deliberately: each conversation row is a `<button>` with a checkbox nested inside it,
which is invalid and a real a11y problem, but restructuring it is more than a CSS pass. The same
`.chat-panel button` over-reach also overrides `.conversation`'s own padding; left alone because
changing it moves visible spacing.

### P20. Dates on inbox timestamps, and plain-English statuses
Two wording/format problems in the Inbox that make it harder to read than it needs to be.

- **Timestamps have no date.** Every row shows a time only ("01:18 AM", "07:39 PM"). The list
  holds messages from November alongside this morning's, with no way to tell them apart. Show a
  date for anything not from today. This is cheaper than the date filter in **P11** and probably
  worth more day to day.
- **"Accepted" is shown to users** as a message status under the bubble. It's Twilio's word for
  "we took it", and it means nothing to a human. "Sent, no delivery report yet" says the same
  thing truthfully. Same for the chat header's "Status: stopped", which doesn't say that the
  contact replied — which is why it stopped.

**Done on `fix/inbox-dates-and-statuses` (2026-12-21).**

- **Timestamps.** The conversation list now shows a clock only for today; yesterday reads
  "Yesterday", this year "2 Apr", earlier "14 Nov 2025". The column is narrow, so the full
  "Thu, Apr 2, 2026, 08:30 PM" is on the hover title instead. The chat pane already had day
  separators, so only the list needed the date; its bubble times got the same hover title.
- **Message statuses.** `messageStatusLabel` maps Twilio's words to plain English, with
  `accepted` → "Sent, no delivery report yet" as proposed. `sent` maps to the same phrase, since
  to a reader both mean the same thing; the raw Twilio value is kept on the hover title so it is
  still debuggable. `.msg-status` lost its `text-transform: capitalize`, which would otherwise
  have rendered "Sent, No Delivery Report Yet".
- **Header.** "Status: stopped" now reads "Stopped, contact replied", from a map over every
  `stopReason` the server writes, including the `undelivered_step_N` and `undeliverable_CODE`
  patterns. A reason is shown only for stopped/paused/failed — on a completed run it just read
  "Finished, sequence finished".

Verified against all four date branches and the `accepted`, `queued` and `failed` statuses by
briefly editing local rows, which were then restored.

### P21. A new campaign is active by default
On the Campaigns page, "Campaign is active" is **checked when the form opens**. On a system that
sends real texts to real people, the safe default is off: a campaign should start only when
someone deliberately turns it on. Everything else found in the UI review is cosmetic; this one
can send texts nobody meant to send.

**Plan:** uncheck it by default, and make the campaign card's state obvious after saving so an
inactive campaign doesn't look broken. Worth a quick look at whether anything downstream assumes
a freshly created campaign is active.

**While you're in this page** — worth doing together, not worth its own branch:
- **The create form takes the left half and the list is a narrow right column.** You create a
  campaign occasionally and read the list daily, so the page is arranged against how it's used.
  List full width and first, creating behind a "New campaign" button. The form itself is good and
  only needs moving, not changing.
- The status badge shows only Active / Inactive, flattening running / finishing / completed /
  stopped and paused into two words — that's **P12**.

**Done on `fix/campaign-inactive-by-default` (2026-12-21).**

- **The default.** The form opens with "Campaign is active" unticked, in both the initial state
  and `resetForm`. The checkbox gained a line saying what leaving it off means.
- **Downstream, as the ticket asked.** Two things did assume a new campaign is active. The server
  defaulted `isActive` to `true` in both `Campaign.js` and the create controller, so any caller
  omitting the field still got a sending campaign — both now default to `false`, so the safety
  property holds for the API too, not just the form. And enrolling contacts is refused while a
  campaign is off, with "Campaign is paused — resume it", which misleads for one that was never
  started; it now says "Campaign isn't active yet — start it to enroll contacts".
- **The card state.** An off campaign that has never sent reads **Not started**, not "Paused",
  and its button says **Start** rather than "Resume". Existing campaigns are unaffected: a Mongo
  `default` applies only to new documents, and both local campaigns stayed active across the
  change.
- **The page order**, from the "while you're in this page" note. The list is full width and
  first; create/edit sits behind a "New campaign" button and below the list. The form itself is
  unchanged apart from the hint. `startEdit` used to scroll to the top of the page, which is now
  the wrong direction, so it scrolls to the form. The duplicate Cancel in the editing banner is
  gone, leaving one control in the card header. `.campaigns-layout` is deleted, being unused.

Verified by creating a campaign through the UI: saved with `isActive: false`, listed as
"Not started", enrolment refused with the new wording, Start switched it to Active, and Edit
reopened it with the saved value intact. The test campaign was deleted afterwards.

### P22. Inbox is unusable on a phone
At 375px the conversation list and the chat pane are drawn on top of each other, the search box
sits underneath the hamburger button, and "Delete chat" is cut off at the right edge. The rest of
the app holds up at that width — the nav collapses properly and the other pages stack — so this
is the Inbox's three-pane layout specifically.

**Plan:** master/detail. The list fills the screen, tapping a conversation opens the chat full
screen with a back button, and the contact/AI panel becomes a sheet rather than a third column.

**To decide:** whether anyone actually works the inbox from a phone. If not, this is worth less
than its size suggests and can wait behind everything else.

**Done on `fix/inbox-mobile` (2026-12-21).** Measuring at 375px first changed what the bug
actually is. The panes do **not** overlap on `main`, and the search box is clear of the
hamburger — both were seen on the live site, which runs an older build. What is wrong is worse:
`.chat-panel` is 100vh with `overflow: hidden`, while the stacked inbox inside it came to
**1995px**. So **1183px was clipped with no way to scroll to it**, and the composer sat at
y=1839 — you could not send a text from a phone at all. The clipped "Delete chat" was real: the
header ran 387px wide in a 375px viewport.

Built the master/detail the plan asked for. Both panes now share one grid cell below 768px and
one shows at a time: the list full screen until a conversation is picked, then the chat with a
back button. The contact/AI panel was already a drawer at 1280px and under, and needed nothing.
The list no longer auto-opens the first conversation when only one pane fits, which would have
skipped the list on load. "Delete chat" drops to its icon on phones and gained the `aria-label`
it needs once the text is gone.

Worth knowing: the back button hit the same trap P19 found. `.chat-panel button` is (0,1,1) and
squashed its icon to 0.4px until the rule was scoped to `.chat-id-group .chat-back`. That
selector is a standing hazard for any icon button added to this app.

Verified at 375 / 768 / desktop: 1183px clipped becomes 0, composer bottom exactly at the
viewport, header overflow 12px becomes 0, back icon 0.4px becomes 18px, and the drawer opens
with no horizontal overflow. Tablet and desktop keep both panes, the back button hidden and the
delete label shown. Lint unchanged, build passes.

### P23. Times are shown in two different zones
The app has two conventions for showing a time and uses both. Pages built during C1–C7 pass the
account timezone explicitly; everything older formats in whatever zone the browser is in. On the
Dashboard you can see both at once — the sidebar clock reads Eastern while the Twilio card's
"Updated …" is in the viewer's local time.

This isn't only untidy. The sending window, the daily cap and "today" are all evaluated in the
account timezone on the server, so a time rendered in a different zone can be read as meaning
something it doesn't — most sharply on Enrollments, where "next send at" is shown in browser time
while whether that moment is inside the sending window is decided in account time.

**Correct today** (an explicit `timeZone` is passed):
- `AppLayout.jsx` — the sidebar clock
- `CampaignReportPage.jsx:10` — `formatDate(value, timeZone)`
- `CampaignsPage.jsx:31` — `zonedParts(value, timeZone)`

**Browser-local today** (no `timeZone`, so it follows whoever is looking):
- `TwilioSpendCard.jsx:68` — the "Updated …" line
- `InboxPage.jsx:61`, `:905`, `:1027` — date separators, list times, bubble times
- `DashboardPage.jsx:240` — recent conversations
- `EnrollmentsPage.jsx:11` — enrollment dates, including next send
- `LogsPage.jsx:27` — system log times
- `ContactsPage.jsx:625`, `:688` — do-not-text since, message history
- `AiAnalyticsPage.jsx:13`

**Plan:** one shared formatter that takes the account timezone, used everywhere. The timezone is
already loaded in `AppLayout` for the clock, so it wants lifting into context (or a small hook)
rather than being fetched again on each page. Then replace the bare `toLocaleString` /
`toLocaleTimeString` / `toLocaleDateString` calls above with it.

**To decide:** whether times carry a zone label. Three zones are in play — the account's, the
viewer's and UTC (Twilio bills on UTC days, which the spend card already explains) — so a short
suffix on anything ambiguous is probably worth the noise. At minimum the Twilio card's "Updated"
should say which zone it means.

**Note:** this overlaps **P20**, which adds dates to inbox timestamps. Both touch the same
`InboxPage` lines, so do them together or do P23 first.

**Done on `fix/single-timezone` (2026-12-21).** One formatter set in
`utils/timezones.js` (`formatDateTime`, `formatDate`, `formatTime`, the two `…WithZone`
variants and `dayKey`), all taking the zone explicitly, plus a `TimezoneProvider` in
`ProtectedRoute` that loads `/settings` once and a `useTimeZone()` hook. The provider sits at
`ProtectedRoute` rather than in `AppLayout` because every page renders its own `<AppLayout>`,
which would put the value out of reach of the page body where most times are formatted.

`AppLayout` and `CampaignsPage` both kept their own copy of the zone from their own `/settings`
call; both now read the shared one. That removes a duplicate fetch and, on Campaigns, a real
bug: it only picked the zone up at mount, so a change in Settings did not reach it without a
reload. `CampaignReportPage` is left alone — it takes the zone from the report payload, which
the server computed in.

**On the "to decide":** times carry a zone label only where the zone is genuinely load-bearing —
"next send at" on Enrollments, which the server acts on, and the Twilio card's "Updated", which
sits beside a UTC-day figure. Everywhere else the suffix would be noise on a page whose zone
never varies.

Worth knowing: P20's `dayLabel` / `listStamp` compared days with `toDateString()`, so "Today"
and "Yesterday" were decided at the *browser's* midnight. They now compare `dayKey` values in
the account zone, with the previous day worked out on the key itself so a DST change cannot
shift it.

Verified against a browser in Asia/Calcutta and an account in Eastern — 10.5 hours apart, so a
miss is obvious. The same instants render 11:00 AM Eastern / 8:30 PM IST / 3:00 PM UTC, all
consistent at the 4-hour EDT offset those April dates carry, and IST is exactly what the pages
showed before. Checked on Enrollments, Logs, AI Analytics, Dashboard, Contacts, Inbox and
Campaigns, each following a live zone change and returning. The Twilio card could not be checked
on screen: Twilio credentials are blank locally on purpose, so it never renders a figure. Lint
unchanged at 3 pre-existing problems, build passes.

## Looked at, not taken up

Three reported items turned out to be working as built. Recorded here so they don't get re-raised.

- **Delivered counts per step for a campaign.** Already on the campaign report (C6): the "Report"
  link on a campaign card (`CampaignsPage.jsx:966`) opens `/campaigns/:id/report`, which has a
  **Per step** table — step, text, sent, delivered, undelivered, waiting, no report, delivery rate
  and cost, from the per-step aggregation in `campaignReportController.js:87`. The reason the
  numbers look wrong on older campaigns is **P2**: a text with no delivery report after 15 minutes
  is counted as "no report", and the 39,630 texts stuck on "accepted" from before fix #18 all fall
  there, so their steps show almost nothing delivered. Fixing P2 fixes the counts.
  The **Per day** table on the same page is a different matter — it only breaks out step 1, which
  is **P15**.

- **Step 2 is skipped when the contact replies to step 1.** This is deliberate. An inbound text
  that isn't STOP/START sets every active enrollment for that contact to `stopped` with
  `stopReason: "replied"` (`webhookController.js:216`), and the campaign report's reply rate counts
  exactly that (`campaignReportController.js:73`). The AI reply worker then handles the
  conversation, so sending step 2 as well would text someone mid-conversation. Changing it would
  need a decision on scope (all campaigns, per campaign, or only some kinds of reply).
- **Stop a campaign after N undelivered texts.** Already built in C1 (Q7b):
  `AutomationSettings.autoPause` `{ enabled: true, afterUndeliveredInARow: 10 }`, with
  `Campaign.consecutiveUndelivered` and `autoPausedAt`. It is not shown anywhere in the client, so
  it runs on the default of 10 in a row (a delivered text resets the count) and can't be changed
  from the UI. If the count should be a running total rather than consecutive, or should be
  editable in Settings, that's a new task.

### Cosmetic, noted and not tracked (UI review, 2026-12-21)

Real but not worth a tracker row — fix in passing if you're already in the file, otherwise leave
them. Listed so the next review doesn't raise them as new.

- The Dashboard's Campaigns card shows "No campaigns yet." while it's still loading.
- A zero value still draws a bar: `Math.max(c.pct, 4)` gives "Active · 0" a visible stub.
- A green success tick on "Active Enrollments 0".
- The greeting prints the raw email address.
- The sidebar nav scrolls and clips its last item in a short window.
- "Enroll Selected" stays visible and reads as enabled with nothing selected.
- The Contacts table's SOURCE column says "upload" on every row.
- The Inbox filter chips wrap, leaving "Replied" alone on a second row.
