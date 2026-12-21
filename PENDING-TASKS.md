# FDGSMS — Pending Tasks

Created 2026-11-27, after the campaign plan (C1–C7) was finished. Work that's known but not
started. Each task gets its own branch when it starts, like the fix plan and the campaign plan.

P6–P15 added 2026-12-21 (inbox, enrollments, import, safety, AI hours and campaign reporting).
Three more were looked at and not taken up — see "Looked at, not taken up" at the end.

**Status key:** ⬜ To do · 🟨 In progress · ✅ Done (on main) · ⏸ Waiting on a decision

## Tracker

| #  | Task | Why | Status | Branch | PR |
|----|------|-----|--------|--------|----|
| P1 | Break down "Other" Twilio spend | $46.10 of November's $159.00 is "Other" on the Dashboard card | ⬜ | | |
| P2 | Look up the real status and price of old "accepted" texts | 39,630 campaign texts from before fix #18 are stuck on "accepted", so old reports are wrong | ⬜ | | |
| P3 | Bring staging up to date with main | Staging branch and staging server are far behind | ⬜ | | |
| P4 | Close the API port that bypasses Traefik | Follow-up noted in fix #9 | ⬜ | | |
| P5 | Delete the live test campaign | "C1 delivery test (delete after)" is still on live, paused | ⬜ | | |
| P6 | Show links and images in the inbox | Image texts show as an empty bubble; links aren't clickable | ⬜ | | |
| P7 | Status filter on the Enrollments page | No way to see just the active / stopped / replied ones | ⬜ | | |
| P8 | "Imported but not enrolled" view | No way to see contacts that were imported but never put in a campaign | ⬜ | | |
| P9 | Edit a contact's first name | A wrong first name from an import can't be corrected, and it's used in texts | ⬜ | | |
| P10 | Import: first name = first word only | Imported first names carry extra words, so texts read wrong | ⬜ | | |
| P11 | Date filter in the inbox | No way to narrow the inbox to a day or a range | ⬜ | | |
| P12 | Stop a campaign from starting new contacts | Only Stop (final) and Pause (everything) exist | ⬜ | | |
| P13 | Low Twilio balance guard | Campaigns keep trying to send with no money on the account | ⬜ | | |
| P14 | AI replies ignore the sending window | The AI answers at any hour; the 9–18 window only applies to campaign sends | ⬜ | | |
| P15 | Delivered per step in the report's "Per day" table | It only breaks out step 1; step 2 and later aren't shown | ⬜ | | |

**Progress:** 0 / 15 done

## Details

### P1. Break down "Other" Twilio spend
The Dashboard's Twilio spend card (C7) shows texts, lookups and number rental from Twilio's usage
records; everything else is one "Other" line. In November that was **$46.10 of $159.00 (29%)**.
Most likely carrier fees per text and A2P 10DLC registration fees, but not confirmed.

**Plan:** read the same usage records and list the biggest non-zero categories inside "Other"
(e.g. carrier fees, 10DLC fees) with their own lines, so the card adds up and says what each is.
No extra Twilio cost: reading usage records is free.

### P2. Look up the real status and price of old "accepted" texts
Before fix #18 (delivery reports), campaign texts were saved as "accepted" and never updated.
**39,630** are still like that, mostly in June_17_Step1 and June_17_Step2. Because of that:
- their campaign reports show them as "no delivery report", so old delivery rates are wrong;
- the price job (C6) only prices finished texts, so they're never priced and old costs are low.

**Plan:** a one-time background job that asks Twilio for each old text's final status, error
code and price, a few per minute so it never slows down sending. About 40,000 lookups; Twilio
doesn't charge for reading message details. Must not re-run any campaign logic (no exclusions,
no do-not-text listings, no auto-pause) for these old texts; it only corrects the records.

### P3. Bring staging up to date with main
The `staging` branch on GitHub and the staging server (fdgsms.fillforge.cloud) are many changes
behind `main`; fixes and C1–C7 were deployed straight to live. Staging can't send/receive every
kind of text, so live has been the test site.

**Plan:** decide whether staging is still wanted. If yes: merge `main` into `staging`, redeploy
the staging server (back it up first), and check it starts. If no: say so here and stop using it.

### P4. Close the API port that bypasses Traefik
From fix #9 (login hardening): `docker-compose.yml` publishes port `5000:4000`, so the API can
be reached directly, skipping Traefik. There, `X-Forwarded-For` can be faked, so per-IP login
limits can be dodged (the overall login cap still holds).

**Plan:** remove the published port or bind it to `127.0.0.1:5000:4000`, after checking
nothing outside the server uses port 5000. Then redeploy live and check the site and webhooks.

### P5. Delete the live test campaign
"C1 delivery test (delete after)" (id `6b095806304a26d941db3168`) was made on live for the C1
delivery test. It's paused and has 1 contact (the test number) who finished both steps.

**Plan:** delete it from the Campaigns page when its report is no longer needed. Its 2 texts
($0.0166) stay in message history.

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

### P7. Status filter on the Enrollments page
Enrollments can be `active`, `paused`, `completed`, `stopped`, `replied` or `failed`, and the page
shows all of them mixed together. The only dropdown there is page size.

**Plan:** front-end only — the API already takes `?status=`
(`enrollmentController.js:312`). Add a status dropdown next to the page-size one and pass it
through, reset to page 1 when it changes.

### P8. "Imported but not enrolled" view
After an import there's no way to see which contacts never ended up in a campaign — they're mixed
in with everyone else on Contacts.

**Plan:** a filter that lists contacts with no enrollment rows at all, with their upload batch and
import date, so they can be selected and enrolled from there.

**To decide:** where it lives — a filter on the Contacts page, a tab on the Upload page (there's
already an `UploadBatch` model, so it could be per-import), or its own page.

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

### P11. Date filter in the inbox
The inbox is one long list with no way to narrow it to a day or a range.

**Plan:** server and client. `conversationController` takes no query parameters at all, so add
`from` / `to` on the list endpoint (filtering on `lastMessageAt`), index if needed, then a date
range control in the inbox. Decide whether it filters conversations by their last message or
filters the messages inside an open conversation — probably both, eventually.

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
