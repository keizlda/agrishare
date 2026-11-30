# AgriShare — What the System Runs On (Services Audit for the Budget)

December 1, 2026 · read-only audit: nothing was changed, configured or deployed.

**Sources:**
- The code and config files in this repository.
- The Supabase Management API, the Vercel API and the Expo/EAS CLI and API, in read-only mode (no key values are shown here).
- Read-only database queries on the live and development projects.
- The providers' own pricing and terms pages, read on Dec 1, 2026.

**Prices:**
- Prices are in US dollars as published by each provider.
- Peso amounts use **₱64.00 per US$1**, the rate in the current budget proposal. Check the rate on the day of payment.
- Provider prices may not include VAT. Vercel states that its prices exclude taxes.
- Where a price could not be confirmed on the provider's site, it says **check price**.

---

## 1. Architecture

**There is no Django REST Framework API and no backend server of any kind.**
- The repository has no Python files, no `requirements.txt`, no `manage.py`, no Dockerfile and no Procfile. The only mention of Django is an old comment in a database migration (`20260812143108_grants.sql`).
- Nothing has to run on a local or on-premise server.
- The web app is a static site, and the farmer app is an Android APK. Both talk directly to Supabase.
- `backend/` holds only database migrations, two Supabase Edge Functions and maintenance scripts (seed data, backups) that a developer runs from a laptop when needed.

**Confirmed: the system runs only on Supabase + Vercel + Expo.**

**What talks to what:**

```
MAO Admin / FA President ── browser ──> Web app (static files on Vercel, agrishare.vercel.app)
                                            │
Farmer ── Android app (APK, built by Expo EAS) ──┤
                                            ▼
                                   Supabase (live project, Singapore)
                                   ├─ Auth (sign-in for all 3 roles)
                                   ├─ PostgreSQL database (all records, rules, fuzzy duplicate check)
                                   ├─ Storage (photos: proof of planting, harvest, avatars, posts)
                                   ├─ Edge Functions: manage-farmer-account, manage-fa-account
                                   └─ Realtime (new announcements to the farmer app)

Farmer app ── on start ──> Expo update server (u.expo.dev): downloads app updates
Web app ──> OpenStreetMap tile servers (map tiles, Leaflet)
Web app and farmer app ──> Google Maps (embedded map view and "open in Maps" links; no API key)
Farmer app ──> the phone's own location service and reverse geocoder (place name; no API key)
```

Nothing else is called: no e-mail or SMS service, no analytics, no error tracking, no web fonts and no avatar service. Avatars are uploaded photos, or the farmer's initials.

---

## 2. Supabase (database, sign-in, storage, server functions)

| Item | Finding | Where found |
|---|---|---|
| Organization | "AgriShare" | Management API |
| Plan | **Free** (organization plan "free") | Management API |
| Projects | **Live:** ref `bofvqdywhyrlbzatvxve`, Singapore (ap-southeast-1), PostgreSQL 17. Its name is still a team member's default project name; rename it at turnover. **Dev:** `agrishare-dev` (`peyyzxbjcugyqfdrrlyz`), Singapore. Both are active. | Management API |
| Database | PostgreSQL with row-level security on every table (each role sees only its own data). Extensions: `pg_trgm` (name search), `pgcrypto`, `uuid-ossp`, `pg_stat_statements`, `supabase_vault`. No PostGIS (distances are computed with the Haversine formula in SQL). | Live database, migrations |
| Auth | E-mail + password sign-in for all accounts (farmers sign in with a login ID that maps to an internal address). Phone/SMS sign-in is off. **Public sign-up is still on.** It's harmless because new sign-ups get no access, but turning it off is good housekeeping. | Auth config (API) |
| Storage buckets | 5, all private: `crop-validation-photos`, `harvest-photos`, `avatars`, `announcement-images`, `association-attachments` | Management API |
| Edge Functions | 2: `manage-farmer-account` (create, reset, delete farmer logins), `manage-fa-account` (FA President accounts). Both require a signed-in MAO Admin. | Management API, `backend/supabase/functions/` |
| Realtime | Used only for new announcements in the farmer app | Live database (realtime publication) |
| Scheduled jobs (cron) | None | Live database |
| Automatic backups | **None.** The Free plan has no daily backups (the backup list is empty). | Management API |
| Custom backup script | Yes. `backend/scripts/backup-db.mjs` exports the database and files to JSON. Copies are kept only on a developer's laptop (`backend/backups/`, not in git); the last were made on Nov 29, 2026. | Repository |

**Current usage (live, Dec 1, 2026):**

| Measure | Used | Free plan limit | Pro plan included |
|---|---|---|---|
| Database size | 27 MB | 500 MB | 8 GB |
| File storage | about 18 MB (748 files; photos average about 60 KB) | 1 GB | 100 GB |
| Accounts / monthly active users | 594 accounts (567 farmers, 26 FA Presidents, 1 MAO Admin); 7 signed in during the last 30 days | 50,000 MAU | 100,000 MAU |
| API requests, last 8 days | about 21,000 data, 4,200 storage, 1,000 sign-in, 33 realtime | — | — |
| Egress (bandwidth) | not available through the API; see the dashboard's Usage page | 5 GB | 250 GB |
| Edge function calls | only when accounts are created or reset (a few per day at most) | 500,000 | 2 million |
| Pausing | — | **paused after 1 week of inactivity** | never paused |
| Backups | none | not included | 7 days of daily backups |

The 567 farmers on live include the demo data set.

**Estimate at the expected scale** (about 1,000 farmers, 25 barangays, about 10 staff users, photos for proof of planting and harvest):

- **Database:** roughly 50–100 MB after a year, including the activity log. Free (500 MB) and Pro (8 GB) both fit.
- **Storage:** about 1,000 farmers × 2 proofs + 2 harvest reports a year ≈ 4,000 photos a year, plus avatars. The demo photos average 60 KB, but real phone photos weren't measured. At 100–300 KB each that's **about 0.4–1.2 GB a year**. The Free plan's 1 GB could run out in the first or second year; Pro's 100 GB is far more than enough.
- **Users:** about 1,030 accounts, far below either plan's MAU limit.
- **Egress:** mostly staff opening photos. At this scale it should stay under 5 GB a month, but check the dashboard after a month of real use.
- **Free plan risks for a live government system:**
  - The project **pauses after 1 week without activity**, for example over the holidays or between seasons. The website and the app then stop working until someone restores the project in the dashboard.
  - There are **no automatic backups**.

  **Recommendation: Supabase Pro for the live project.** Pro's included limits are far more than enough for this scale.
- **Dev project:** keep the development project on a separate free organization, or delete it after turnover. In a Pro organization each additional project costs extra ("additional projects from $10/mo").

---

## 3. Vercel (web hosting)

| Item | Finding | Where found |
|---|---|---|
| Plan | **Hobby (free)**, on a team member's personal account | Vercel API |
| Project | `web` (Vite, static). Deployed with the Vercel CLI; not connected to GitHub. | Vercel API |
| Production address | **agrishare.vercel.app** (a free Vercel address). **No custom domain**, and none bought. | Vercel API |
| Serverless/edge functions, middleware | **None** (`web/vercel.json` only redirects every page to `index.html`) | `web/vercel.json`, repository |
| Paid add-ons | None | Vercel API |
| Deploys | 23 production deploys in the last 30 days (all by one person) | Vercel API |
| Seats | 1 member (the owner). One developer seat is enough for the MAO. | Vercel API |
| Other projects in the account | 1 unrelated project | Vercel API |
| Usage (bandwidth, requests) | Not available through the API; see the dashboard's Usage page. A small static site with about 10 staff users uses a tiny part of Hobby's 100 GB a month. | — |

**Important: Vercel's Terms say "You shall only use the Services under a Hobby plan for your personal or non-commercial use"** (Terms of Service, section 4). A system run by a government office is not personal use, so **Vercel Pro is the safer choice** for the MAO's official system.

Pro is $20 a month per developer seat and includes 1 TB of data transfer a month. Pro also gives the MAO its own team, so the project can be owned by an MAO account.

Free alternative: the web app is static files only, so it could also run on another static host. Check that host's terms first.

---

## 4. Mobile app (Expo / EAS)

| Item | Finding | Where found |
|---|---|---|
| Expo plan | **Free** (the owner's personal account and its team account both show the Free plan) | Expo API |
| Project | `agrishare`, owned by a team member's personal Expo account; Android package `ph.gov.labangan.agrishare` | `mobile/app.json`, EAS CLI |
| How builds are made | **EAS Build** in the cloud, profile `preview` → an **APK** for direct sharing (internal distribution) | `mobile/eas.json`, EAS CLI |
| Builds so far | 10 Android builds (all finished), 2 in the last 30 days | EAS CLI |
| How updates reach phones | **EAS Update**, channel `production` (`u.expo.dev`), runtime 1.0.0; 15 update groups published so far | `mobile/app.json`, EAS CLI |
| Distribution now | A **direct APK download link** from EAS. Not on Google Play. | EAS CLI, README |

**Free plan limits** (expo.dev/pricing):
- **Builds:** up to 15 Android builds; low-priority queue, which can mean "90+ minutes" waits at peak times.
- **Updates:** **1,000 monthly active users** for updates. The Free plan "has no update overage pricing; it is limited to its included monthly active users."

**Our usage fits:** about 2 builds a month, and well under 1,000 farmers opening the app in any month so far. If more than about 1,000 farmers open the app in one month, **Expo Starter ($19 a month, 3,000 update users included)** keeps updates flowing. This is optional; the app still works without updates.

**Google Play (optional):**
- One-time **US$25** registration fee.
- Google says apps "developed by or on behalf of a government agency" must use an **organization account**, which needs a **D-U-N-S number**. A government office without one should contact Google support during registration.
- Personal accounts (created after Nov 13, 2023) must first run a closed test with **12 testers for 14 days**.
- Direct APK sharing works without Google Play and costs nothing.

---

## 5. Third-party APIs and services

| Service | What it does | API key / billing | Cost | Where found |
|---|---|---|---|---|
| Leaflet + OpenStreetMap tiles | Map on the web Validation page | No key | Free (OpenStreetMap's tile usage policy applies; this traffic is very small) | `web/src/components/validation/LocationMap.jsx`, `package.json` |
| Google Maps (embed `output=embed` and "open in Maps" links) | Shows a point in the web profile, the Validation page and the farmer app | **No API key, no billing** (not the paid Maps JavaScript API) | Free | `SubmissionView.jsx`, `FarmerProfileDrawer.jsx`, `mobile/src/lib/geotag.js`, `CropValidationScreen.js` |
| Phone location and reverse geocoder (`expo-location`) | GPS and the place name on the photo stamp | Uses the phone's own service, no key | Free | `CropValidationScreen.js`, `GeotagPhotoCapture.js` |
| Image processing | Photo stamp and resizing on the phone (`react-native-view-shot`, `expo-image-manipulator`); `sharp` only in developer seed scripts | None | Free | `mobile/package.json`, `backend/package.json` |
| E-mail / SMS | **None.** No e-mail or SMS service. SMS sign-in is off. | — | — | Auth config, code |
| Analytics / error tracking | **None** (no Sentry, Google Analytics, etc.) | — | — | Code search |
| Fonts | System fonts; icon packs bundled in the apps (lucide, Expo vector icons). No Google Fonts. | — | Free | Code |
| Charts, PDF, UI | Recharts, jsPDF, Bootstrap, React (all open source) | — | Free | `web/package.json` |
| Paid npm packages or licenses | **None.** All packages are free, open-source libraries. | — | — | `package.json` files |

---

## 6. Domains and e-mail

- **Domain:** only the free **agrishare.vercel.app**. No domain is registered in Vercel. A custom domain is optional, for example `agrishare.labangan.gov.ph`:
  - `gov.ph` names are handled by the government (DICT); check the process and fee.
  - A commercial domain costs about the registrar's yearly price; check price.
  - Vercel Pro includes a "free first-year domain" offer for paid Pro teams.
- **E-mail:** Supabase's **built-in e-mail** (no custom SMTP). It's limited to 2 e-mails an hour and only meant for testing, but **the system doesn't rely on e-mail**:
  - Farmers' passwords are reset by the MAO Admin in Farmers.
  - FA Presidents' passwords are reset in Settings by the MAO Admin.
  - The Auth "site URL" is still `localhost`; it only matters if password-reset e-mails are ever turned on.
  - No e-mail cost.

---

## 7. Backups and data ownership

**Backups today:** none automatic (Supabase Free). A developer runs `backup-db.mjs` by hand, and the copies stay on that laptop. **Recommended:**
- Supabase Pro, for 7 days of automatic daily backups.
- Plus a monthly `backup-db.mjs` export saved to an **MAO-owned** drive (for example the office's Google Drive), so the MAO has its own copy.

**Who owns each service today, and what to transfer at turnover:**

| Service | Owned by now | Transfer to the MAO |
|---|---|---|
| Supabase | The "AgriShare" organization, created by a team member (live and dev projects) | Invite an MAO account as Owner (or move the live project to an MAO organization); rename the live project; the MAO pays for Pro. |
| Vercel | A team member's personal Hobby account (project `web`) | Move the project to an MAO-owned Pro team; set the production environment variables there; re-attach agrishare.vercel.app or a new domain. |
| Expo / EAS | A team member's personal Expo account (`agrishare` project, owner in `app.json`) | Transfer the project to an MAO Expo account or organization; update `owner` in `app.json`; keep the `production` environment variables. |
| GitHub repository | A team member's personal GitHub account | Transfer the repository to an MAO GitHub account, or give the MAO a full copy. |
| Google Play | Not used yet | If wanted: an MAO organization developer account (D-U-N-S number). |
| Domain | None | If wanted: registered in the MAO's name. |
| Deploy keys and tokens (`.env.deploy`, Vercel/EAS environment variables) | Developer's laptop and the team accounts | Create new keys under the MAO accounts, and revoke the students' tokens. |

---

## 8. Summary for the budget

Rate used: ₱64.00 per US$1 (from the current proposal; check on the day of payment). Prices are from the providers' pricing pages on Dec 1, 2026.

| Service | Used for | Current plan | Plan recommended for the MAO | Monthly cost | Yearly cost | Required or optional | Notes |
|---|---|---|---|---|---|---|---|
| Supabase | Database, sign-in, photo storage, server functions, backups | Free | **Pro** (live project only) | US$25 · ₱1,600 | US$300 · ₱19,200 | **Required** (recommended plan) | Free pauses after 1 week of inactivity and has no backups. Pro: never paused, 7-day backups, 8 GB database, 100 GB storage. Keep the dev project out of the paid organization (extra projects from $10/mo). |
| Vercel | Hosting the web console | Hobby (free) | **Pro**, 1 developer seat | US$20 · ₱1,280 | US$240 · ₱15,360 | **Required** for official use (Hobby's terms say personal or non-commercial use only) | 1 TB transfer a month included. Prices exclude VAT. A free static host is an alternative (check terms). |
| Expo / EAS | Building the Android app and sending updates | Free | Free | US$0 | US$0 | Required (free) | 15 Android builds, 1,000 update users a month. **Optional Starter US$19 · ₱1,216 a month (US$228 · ₱14,592 a year)** if more than about 1,000 farmers open the app in a month. |
| Maps (Leaflet/OpenStreetMap, Google Maps embed) | Map views and links | Free, no key | Same | ₱0 | ₱0 | Required (free) | No Google Maps API key or billing. |
| E-mail / SMS | — | Not used | Not needed | ₱0 | ₱0 | — | Passwords are reset by the MAO in the system. |
| Off-site backup copy | Monthly export of the data | Developer's laptop | An MAO-owned drive (e.g. the office's Google Drive) | check price | check price | Optional (Supabase Pro already keeps 7 days) | Google One: check price. |

**Recurring total (recommended):** Supabase Pro + Vercel Pro = **US$45 a month · ₱2,880 a month**, or **US$540 · ₱34,560 a year**. Add Expo Starter only if needed (+₱14,592 a year).

**One-time costs:**

| Item | Cost | Required or optional | Notes |
|---|---|---|---|
| Google Play developer registration | US$25 · ₱1,600 | Optional (the APK can be shared directly for free) | Government apps need an **organization** account with a **D-U-N-S number**. |
| Domain name | check price | Optional (agrishare.vercel.app is free) | `gov.ph` through DICT: check the process and fee. Vercel Pro includes a free first-year domain offer. |
| SSL certificate | ₱0 | — | Included with Vercel. |

**Items that may no longer be needed in the budget proposal** (if they are still there):
- A local or on-premise server PC, its internet connection and its electricity: the system runs fully in the cloud.
- Django/API hosting (e.g. Render, Railway): there is no Django backend.
- A paid Google Maps API or map key.
- An SSL certificate.
- An SMS or e-mail service.

**Missing, or worth adding to the proposal:**
1. The **Vercel Hobby terms** (personal or non-commercial use only), which justify the Pro line.
2. **Google Play organization account and D-U-N-S number** (if Google Play is wanted), plus time for Google's verification.
3. **Expo Starter** as an optional line in case more than 1,000 farmers use the app in a month.
4. **Taxes:** VAT on foreign online services may apply on top of the US$ prices.
5. **Exchange-rate buffer**, since all recurring costs are billed in US$ (₱64 is an assumption).
6. **Turnover tasks:** move every account (Supabase, Vercel, Expo, GitHub) to MAO-owned accounts, and a monthly backup routine to an MAO drive.
7. The **dev project**: keep it out of the paid Supabase organization.
8. **Possibly not needed:** the domain line (₱800 in the current proposal) is unconfirmed; check the price, or drop it if agrishare.vercel.app is acceptable. The Google One backup line (₱89 a month) is unconfirmed too, and optional once Supabase Pro backups are in place.
