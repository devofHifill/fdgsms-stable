# FDGSMS — Pending Tasks

Created 2026-11-27, after the campaign plan (C1–C7) was finished. Work that's known but not
started. Each task gets its own branch when it starts, like the fix plan and the campaign plan.

**Status key:** ⬜ To do · 🟨 In progress · ✅ Done (on main) · ⏸ Waiting on a decision

## Tracker

| #  | Task | Why | Status | Branch | PR |
|----|------|-----|--------|--------|----|
| P1 | Break down "Other" Twilio spend | $46.10 of November's $159.00 is "Other" on the Dashboard card | ⬜ | | |
| P2 | Look up the real status and price of old "accepted" texts | 39,630 campaign texts from before fix #18 are stuck on "accepted", so old reports are wrong | ⬜ | | |
| P3 | Bring staging up to date with main | Staging branch and staging server are far behind | ⬜ | | |
| P4 | Close the API port that bypasses Traefik | Follow-up noted in fix #9 | ⬜ | | |
| P5 | Delete the live test campaign | "C1 delivery test (delete after)" is still on live, paused | ⬜ | | |

**Progress:** 0 / 5 done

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
