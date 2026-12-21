# FDGSMS — Multi-tenant / SaaS direction

Started 2026-12-21 from a discussion about giving the platform multiple users, each with their
own login and dashboard, a superadmin over all of them, and plans those users subscribe to.

**Nothing here is decided and nothing has been started.** This is the assessment and the open
questions, written down so the next conversation starts from here instead of from scratch. It
becomes a plan once the A-or-B question below is answered.

---

## 1. Where the product is today

Facts about the current code, so nobody re-derives them.

**There is exactly one login.** `authController.js` compares the submitted email and password
against `ADMIN_EMAIL` and `ADMIN_PASSWORD` from the environment. There is no `User` collection.
The JWT it issues is always `{ email: adminEmail, role: "admin" }`, valid for `JWT_EXPIRES_IN`
(currently `7d`).

**Nothing in the data owns anything.** None of the thirteen models carries a `userId`, `ownerId`,
`tenantId` or `accountId`. Every contact, campaign, enrollment, message, conversation, template
and setting is global. Current volumes: 34,237 contacts, 56,711 enrollments, 942 conversations.

**One Twilio account.** `TwilioSettings` is a single document and the Dashboard's spend card says
so in as many words — "Whole Twilio account, from Twilio's usage records".

**Settings are global.** `AutomationSettings` holds one sending window, one timezone, one
`platformDailySmsLimit` (2,000), one minimum campaign gap, one auto-pause threshold. `AiSettings`
likewise: one persona, one reply mode, one set of active numbers.

**The sending core assumes one tenant.** `automationWorker` runs on an interval behind
`singleFlight`, claims sends atomically against a platform-wide daily count, and paces per
campaign. `aiReplyWorker` runs the same way for AI replies.

**There is no billing of any kind** — no Stripe, no plans, no metering, no usage records per
anything. Spend is read from Twilio for the whole account and shown on one card.

**There is no email capability** — no nodemailer, SendGrid, SMTP or equivalent anywhere in the
server.

---

## 2. The decision that comes first: A or B

Two different products are easy to confuse. Almost every other decision depends on which one
this is.

### A. Managed multi-client (agency model)
FDG still operates the platform. Each client gets a login and sees only their own contacts,
campaigns and inbox. FDG onboards each client's SMS registration as a service. No self-serve
signup, no card on file; pricing is agreed per client and invoiced the way FDG already invoices.

Needs: users, tenancy in the data model, superadmin, per-client Twilio subaccounts.

### B. Self-serve SaaS
Customers find the product, sign up, pick a plan, pay by card, onboard themselves, and FDG
supports them.

Needs: everything in A, plus plans and quota enforcement, Stripe and dunning, self-serve
onboarding including the customer's own SMS registration, a pricing page, and support tooling
for people FDG has never met.

### Recommendation on file
**Build A first.** It is roughly a third of the work, it can be sold to clients FDG already has,
and it is not a detour — same data model, same subaccount architecture. B is then an addition to
a working system rather than a bet. Deciding B later also means deciding it with real tenants
giving real feedback.

---

## 3. What makes this harder than it looks

### 3.1 Tenancy is the bulk of the engineering, and none of it is visible
A tenant key has to go on all thirteen models, every query has to be scoped to it, and every
aggregation pipeline has to be rewritten — campaign reports, per-step, per-day, the dashboard
stats, Twilio spend. Then the existing data has to be migrated into tenant #1 without downtime
on a live sender. The login screen people picture when they say "multiple users" is a small
fraction of this.

A scoping mistake here leaks one client's contacts to another, so it wants a defence that isn't
"remember to add the filter" — a base query helper, or Mongoose middleware that refuses an
unscoped find.

### 3.2 A2P 10DLC is the real blocker, and it is not a code problem
In the US every business sending A2P traffic must be registered: its own **Brand**, tied to its
own EIN, and its own **Campaign**. FDG's registration covers FDG's own messages.

**Other businesses' traffic cannot run under FDG's registration.** That is exactly the pattern
10DLC exists to stop; the consequence is carrier filtering first and suspension later.

The legitimate route is Twilio's **ISV model**: a subaccount per customer, each with its own
Brand and Campaign registered through FDG's ISV profile. That means subaccount provisioning,
number purchase per customer, registration status polling, and webhooks routed per subaccount —
plus an approval process with Twilio and per-customer fees (roughly $4 brand, ~$15 vetting,
~$10/month campaign, subject to change).

Campaign vetting takes days to weeks. **That, not the signup form, is the onboarding
bottleneck,** and it shapes what "sign up and start sending" can honestly promise.

### 3.3 Other people's compliance becomes FDG's exposure
Today FDG controls which numbers get texted. Once customers upload their own lists, TCPA
exposure is partly the platform's — statutory damages run $500–$1,500 **per message**.

What that implies: consent attestation at import, provenance recorded per number, enforced
opt-out (STOP handling already exists and is good, but `SuppressedNumber` is global and would
need to be per-tenant, with a shared layer for numbers nobody may text), and terms that push
liability down. Worth legal review before the first external tenant, not after.

### 3.4 The workers need rebuilding for N tenants
`platformDailySmsLimit` is platform-wide and pacing is per campaign within one global stream.
With multiple tenants you need per-tenant caps, per-tenant pacing, and fair scheduling so one
large customer doesn't starve the others — probably a real queue rather than an interval loop.
This is a rewrite of the part that took all of C1–C7 to get right, so it deserves the same care
and the same throwaway-database testing.

### 3.5 Metering, if there are plans
Plans mean counting texts, lookups, AI replies and numbers per tenant, checking quota *before*
sending, and deciding what happens at the limit. Note that **AI replies cost money per reply** —
unmetered, one chatty tenant eats the margin on a plan.

---

## 4. Suggested phasing

| Phase | What | For A | For B |
|---|---|---|---|
| 0 | Stop shipping single-tenant features | ✔ | ✔ |
| 1 | Users, orgs, tenant key on every model, scoped queries, migrate existing data | ✔ | ✔ |
| 2 | Superadmin — list orgs, impersonate, see usage | ✔ | ✔ |
| 3 | Twilio ISV subaccounts + 10DLC onboarding | ✔ | ✔ |
| 4 | Per-tenant pacing, caps and fair scheduling in the workers | ✔ | ✔ |
| 5 | Usage metering per tenant | partly | ✔ |
| 6 | Plans, quota enforcement, Stripe, self-serve signup | — | ✔ |

Phase 1 absorbs **P16** (forgot password): once there are real user records it stops being its
own task and becomes a line item inside auth. Don't build it standalone first.

---

## 5. What to do with the existing pending tasks

`PENDING-TASKS.md` currently holds P1–P23, all written against a single-tenant product. They are
not equal under this plan.

**Worth doing anyway** — these are correctness problems that would be just as wrong per-tenant,
and fixing them now means not carrying the bug into the migration:
- **P2** — the 39,630 texts stuck on `accepted`, which make historical reporting wrong
- **P18** — the Dashboard reading 25 enrollments instead of 56,711
- **P23** — times rendered in two different zones
- **P14** — AI replies ignoring the sending window
- **P4** — the API port that bypasses Traefik (a security item, and more so with tenants)

**Worth deferring** — polish and single-tenant conveniences that would be rebuilt against the new
model anyway: P8, P9, P11, P19, P20, P21, P22, and the cosmetic list.

**Changes shape entirely:** P7 (filters and search become per-tenant), P13 (a balance guard is
per-subaccount once customers have their own), P16 (absorbed into phase 1).

---

## 6. Open questions

Nothing should be built until these are answered.

1. **How many clients would pay for this today?** Three and thirty are different products and
   justify very different amounts of engineering.
2. **Does each customer bring their own Twilio account, or does FDG resell?**
   The single most consequential choice here. Own account means far less compliance exposure and
   no ISV approval needed, but a worse signup experience and no margin on usage. Reselling means
   the ISV path in 3.2 and owning the carrier relationship.
3. **US only?** 10DLC is US-specific. Canada, the UK and the EU each have their own regime, and
   supporting them is separate work, not a setting.
4. **Who answers at 2am when a tenant's traffic is being filtered?** Self-serve means support,
   and SMS support is unusually technical. This is an operations commitment, not a feature.
5. **What does a plan actually limit?** Texts per month, contacts stored, campaigns, AI replies,
   phone numbers, seats — pick the one that tracks FDG's own cost, which is mostly texts and AI.
6. **Does a tenant get their own sending window and timezone?** Almost certainly yes, which makes
   it another thing moving from `AutomationSettings` to the tenant.

---

## 7. To research before committing

- Twilio's current ISV / subaccount documentation and what their approval actually requires.
- Current 10DLC fees and vetting turnaround — the numbers in 3.2 are from memory and move.
- Whether any existing FDG client has asked for this, or whether it is an assumption.
- What comparable products charge, to see whether the plan prices cover Twilio cost plus AI cost
  with margin left.

---

## 8. Terms

- **A2P** — application-to-person messaging; texts sent by software rather than a human phone.
- **10DLC** — the US registration regime for A2P traffic on ordinary 10-digit numbers.
- **Brand** — the registered business behind the messages, tied to an EIN.
- **Campaign** (10DLC sense) — a registered use case under a Brand. Not the same thing as a
  campaign inside FDGSMS.
- **ISV** — independent software vendor; Twilio's model for a platform that sends on behalf of
  its own customers.
- **Subaccount** — a Twilio account nested under another, with its own numbers, usage and
  registration.
- **Tenant** — one customer's walled-off slice of the platform. Called an "org" in phase 1 above.
