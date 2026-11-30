# AgriShare — Final System Check

December 1, 2026 · branch `develop` · development database (agrishare-dev)

I tested every page, button, rule and account limit of the web console (MAO Admin and Farmers' Association President) and the farmer app. The tests ran on localhost against the development database.

The fixes are on `develop` only. **The live site has not been changed.** Two of the bugs below (B-1 and B-2) are on the live site now and stay there until you say "deploy to live".

## Results at a glance

| Area | Checks | Result |
|---|---|---|
| Permissions, checked directly against the database as each role (signed out, farmer, FA President of Langapod and of Bokong, MAO Admin) | 172 | 172 pass |
| Web, MAO Admin: sign-in, Dashboard, Farmers | 25 | 25 pass |
| Web, MAO Admin: Distributions, Requests, Proof of Planting, Harvest | 26 | 26 pass |
| Web, MAO Admin: Announcements, Settings, Reports, Activity Log, notifications, sign-out | 24 | 24 pass |
| Web, FA President: every page, what they can and can't do | 22 | 22 pass |
| Web, MAO Admin: barangay-specific distributions (after your decisions) | 5 | 5 pass |
| Farmer app (web preview of the Android app) | 16 | 16 pass |
| Layout: every page at 390 px (phone), 1366 px and 1920 px, both roles | 6 | 6 pass |
| Click-everything audit: every button, link, tab and row menu that doesn't change data, on every page, both roles | 188 controls | no errors |
| Paging on every list page, both roles | 9 lists | all work |
| Fuzzy duplicate-farm score: database result compared with a separate simulation | 5,361 farmer pairs | all identical |
| Lint and production build of the web app; secret scan | — | no errors; the service key is not in the build |

**Total: 296 automated checks, all passing after the fixes** (291, plus 5 for the barangay-specific distributions added after your decisions). Eight problems were fixed (B-1 to B-8), and the three questions are decided (section 2). One feature needs a check on a real phone. The full list of checks is in `final-check-2026-12-01-results.csv`.

## 1. Problems found and fixed

All fixed on `develop` and tested again; none deployed yet.

| # | Problem | Who it affected | Severity | Fix |
|---|---|---|---|---|
| B-1 | **"Forward to farmers" was broken.** The FA President got an error, and nothing was forwarded. Cause: a database change on Nov 27 gave the notification function a new argument, and the forward function still called it the old way. **On the live site now.** | FA Presidents, farmers | High | The forward call is fixed (migration `20261130000400`). |
| B-2 | **Editing a distribution could remove all its tagged farmers.** When Edit opens, the tagged farmers take a moment to load. Save Changes could already be clicked during that time, and saving then left no beneficiaries. The same happened if the farmers failed to load. On a slow connection the window is several seconds. **On the live site now.** | MAO Admin | High | Save Changes is disabled until the farmers have loaded, with a message if they can't be loaded (`Distributions.jsx`). |
| B-3 | Even when forwarding worked, a forwarded post was shown to the farmers of **every** barangay it was meant for (for an all-barangay post, every farmer in Labangan), whichever President forwarded it. | FA Presidents, farmers | Medium | A forward now reaches only the forwarding President's barangay, and its farmers are notified. Each barangay's President can still forward it to their own farmers (migrations `…0400` and `…0500`). |
| B-4 | After forwarding, the post still offered "Forward to farmers". | FA President | Low | The option disappears once their barangay has it; forwarding twice is refused with a message. |
| B-5 | Someone not signed in could look up which barangay a farmer number belongs to (one database function was open to the public). No names or details were exposed. | — | Low | Closed to signed-out visitors (`…0400`). |
| B-6 | A deleted distribution could still be read through the database by the FA President and farmers. The apps already hid it on screen. | — | Low | The database no longer returns deleted distributions to them (`…0400`). |
| B-7 | After **Reset Password**, the dialog was titled "Account created". | MAO Admin | Low | It now says "Password reset" and that the farmer must change it at next login (`Farmers.jsx`). |
| B-8 | **A distribution could include farmers from other barangays** (decision D-2: make it barangay-specific). | MAO Admin | Medium | The farmer search stays off until a barangay is chosen, then suggests only that barangay's farmers. A farmer from elsewhere can't be added. If the barangay is changed with such a farmer tagged, the row says "remove to save" and Save is refused. The database refuses it too (migration `20261201000000`). No saved distribution on dev or live had a cross-barangay farmer. Tested: 5 on screen, 5 directly in the database. |

## 2. Decisions

| # | Finding | Decision |
|---|---|---|
| D-1 | **Every farmer account starts with the same default password, and a reset sets it back to that same password.** The login ID is the last 6 digits of the RSBSA number, so anyone who knows a farmer's RSBSA number can sign in as them until the farmer changes the password. The app makes farmers change it at first login. FA President accounts each get their own random temporary password. | **Keep as is for now** (Dec 1). Possible later change: a random temporary password per farmer account, shown on the login slip as now. |
| D-2 | **A distribution could include a farmer from another barangay**, with only a small note. | **Block it: distributions are barangay-specific.** Done, see B-8. |
| D-3 | 25 of the 26 FA President accounts on the live site have not changed their temporary password yet (read-only count). | Nothing to change in the system. |

## 3. Needs a real phone

The farmer app was tested as a web preview, which can't do the following:

- **Proof of planting, photo and submit.** The form, the GPS capture, the camera opening, the farmer details and the checklist were all tested. The step that stamps the photo with the GPS details and uploads it only works on a phone (the photo library doesn't run in a browser). The database side, meaning the photo upload, the location and the Pending status, passed in the permission tests.
- **Pop-up messages** such as "Request Sent", "Far from Barangay … Submit Anyway?" and "Photo not saved". These only appear on a phone. The actions behind them were checked in the database.

**Two-minute check on a phone with the APK:**
1. Log in as a test farmer.
2. Go to Validation → Proof of Planting.
3. Tap to capture the location, then take a photo.
4. Submit, and check that it shows as Pending.

Also try it from a spot more than 5 km from the farmer's barangay: the app should warn and offer "Submit Anyway".

## 4. Checked and working as designed

These looked like problems during testing and are correct behaviour:

- A duplicate-location distance below 10 m is blocked by the browser itself ("must be 10 or more"), and nothing is saved.
- The MAO Admin changes a farmer's Active/Inactive status in Edit Farmer; the row-menu toggle is the President's.
- "Clear filters" in the Activity Log appears only when the filters find nothing.
- An FA President who opens `/activity-log` directly is sent back to the Dashboard.
- Once beneficiaries are tagged, a distribution's total is the sum of their quantities, and the limit is the barangay allocation.
- Inactive farmers are not compared in the duplicate-farm check (only Active farmers).

## 5. What each role can do

Every row was tried as that role, both on screen and directly against the database.

| Feature | MAO Admin | FA President | Farmer | Signed out |
|---|---|---|---|---|
| Sign in to the web console | Yes | Yes | Refused | — |
| Sign in to the farmer app | Can't type an e-mail | Can't type an e-mail | Yes (a deleted farmer is refused) | — |
| See farmer records | All barangays | Own barangay only | Own record only | No |
| Add, edit, delete a farmer; reset a password | Yes | No | No | No |
| Mark a farmer Active / Inactive | Yes (Edit) | Yes, own barangay; no other field | No | No |
| Duplicate-farm check, list, "Not a duplicate" | Yes | No | No | No |
| Request a commodity | — | File for a farmer of own barangay | For themselves only (starts Pending) | No |
| Recommend a request | — | Own barangay, while Pending | No | No |
| Approve / reject a request (reason needed to reject) | Yes, Pending only | No | No | No |
| Submit proof of planting / harvest report | No | No | Own only, own photo folder, starts Pending | No |
| Approve / reject proof or harvest | Yes | View own barangay only | No | No |
| Create, edit, complete, delete a distribution | Yes (only the distribution's barangay's farmers can be tagged) | View and print own barangay | See own | No |
| Post, edit, pin, delete an announcement | Yes | No | No | No |
| Forward an announcement to farmers | No | Own barangay, once | No | No |
| See announcements | All | For Presidents, own barangay or all | For farmers (and forwarded by own President), own barangay or all | No |
| Office settings, duplicate distance | Yes | No | No | No |
| Sitios/puroks, associations | All barangays | Add/rename in own barangay | No | No |
| Types of farmer, commodities, barangays, crop types | Yes | No | No | No |
| FA President accounts | Yes | No | No | No |
| Reports | All barangays | Own barangay | No | No |
| Activity Log | Read only (no one can edit or delete entries) | No | No | No |
| Change own role or barangay | No | No | No | No |
| Change own password | Yes | Yes | Yes | — |

## 6. Duplicate-farm (fuzzy logic) check

- The database score matched an independent simulation for all **5,361** farmer pairs on the development database.
- The edge cases behave as designed:

| Case | Result |
|---|---|
| 30 m apart | Medium |
| 55 m apart | Medium |
| 60 m apart + same purok | High |
| Same contact only | Low |
| Same contact + similar size | Medium |
| One-letter name difference + same purok + similar size | High |
| Different first name, same surname | Low |

- **On screen:** adding a near-copy of an existing farmer first shows the same-person warning (similar name + same birth date). Clicking Save again then shows the High "Possible duplicate farm" warning with its reasons. Cancel saves nothing.

## 7. How it was checked

- **Accounts:** test accounts on the development database only: the dev MAO Admin, the FA Presidents of Langapod and Bokong, and test farmers. No real account and no live data was used.
- **Database permissions:** each role's own sign-in with the public key, exactly as the apps make their calls. Every allowed action and every refused one was tried, and the database was checked after each.
- **Screens:** Chrome, driving the real pages and checking the database after every save.
- **Test data:** everything the tests created (marked FINALCHECK) was removed afterwards. Two side effects were put back:
  - a test farmer's profile-photo link, which the test script had cleared;
  - the dev MAO Admin's password, which a test had changed.
- **Live site:** no changes. Only read-only counts were taken (the D-3 count and the default-password flags).

## 8. When you say "deploy to live"

1. **Database:** migrations `20261130000400_final_check_fixes.sql`, `20261130000500_forward_keeps_audience.sql` and `20261201000000_distribution_barangay_only.sql` (fix B-1, B-3, B-4, B-5, B-6, B-8). They must go before the web deploy, because the web app reads the new "forwarded" field.
2. **Web:** the Vercel deploy from `release/live` (fixes B-2, B-4, B-7, B-8).
3. **Farmer app:** no update needed.
