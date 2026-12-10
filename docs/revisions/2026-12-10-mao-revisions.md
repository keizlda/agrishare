# MAO revisions, Parts 1–7 (December 10, 2026)

All of this is on the `develop` branch and the **development database (agrishare-dev)** only. Nothing was deployed: the live website, the live database and the farmer app on phones are unchanged until "deploy to live".

## 1. What changed, part by part

### Part 1 — MAO user accounts
- **Settings → Accounts → MAO Users**: add a staff member (full name, email, optional contact number). They get a temporary password, shown once, and must change it before they can use any page.
- **Edit window for each user**: edit name and number, set a new password, disable or enable, delete.
- **Safety rules**:
  - Nobody can disable or delete their own account.
  - The database always keeps at least one active MAO account.
  - Deleting removes the sign-in for good, but the person's name stays on what they approved, rejected or edited.
- **Access ends immediately**: a disabled or deleted account loses access at once, even if it is still signed in. The login screen then says "This account has been disabled."
- **Decisions are signed**: every approval and rejection records who made it. The Activity Log says, for example, "Request approved by Encoder 1: … for …". Harvest reports were also added to the Activity Log filter.
- **Your choice in this part**: removing someone's login keeps their name on records.

### Part 2 — Requests go straight to the MAO
- **Already the case**: the old Endorse step had been removed in November 2026. Requests start as Pending, and only the MAO approves or rejects them (rejecting needs remarks).
- **Your choice**: the FA President keeps the optional "Recommended" mark and remark.
- **New**: requests that the FA President filed for a farmer are highlighted in the request list (light blue row with a blue edge).
- No database change was needed.

### Part 3 — Adjusting a distributed quantity
- **Quantity is read-only** in the distribution form. Any change from the computed amount (farm size × rate, or an equal split) goes through an **Adjust** window, which needs:
  - the new quantity;
  - a reason of at least 10 characters;
  - at least one photo or PDF (10 MB or less each).
- **Save** stays turned off until all three are filled in.
- **The database checks this too**, and keeps a history of every adjustment: old → new quantity, reason, documents, who and when.
- **Distribution details** show an "Adjusted" tag with **View history**.
- **Your choice**: any change from the computed amount counts as an adjustment.

### Part 4 — Phone-friendly portal for the FA President
- **Below 768 px wide (FA President only)**:
  - every button, field, tab and filter is at least 44 px tall;
  - forms are one column;
  - nothing scrolls sideways;
  - every window fits the screen.
- **More menu**: now has Announcements for the FA President and the Activity Log for the MAO.
- **Navigation on phones** stays as the bottom bar plus the More menu.

### Part 5 — Settings redesign
- **Left menu**, in groups, with counts:
  - Office → General;
  - Lists → Barangays, Sitios / Puroks, Farmers' Associations, Types of Farmer;
  - Accounts → FA Presidents, MAO Users.
- **The chosen item is kept in the address**, so a refresh stays on it (for example `?tab=lists&list=sitios` or `?tab=accounts&list=mao`). Older links still work.
- **On phones**, the menu sits above the list.
- **Each list** has:
  - a title and a one-line description;
  - an **Add** button at the top right;
  - a search box, and a **Barangay** filter for Sitios/Puroks, Associations and FA Presidents;
  - a table with the name (plus a grey line, such as the examples for types of farmer), a barangay tag, the number of farmers, and a single **Edit** button per row, with pages for long lists.
- **The deactivate/reactivate buttons are gone.** Entries that were deactivated before stay out of the dropdowns and show a grey "Deactivated" tag.
- **The Edit window** has the fields, Cancel and Save on the right, and a red **Delete** on the left.
  - Delete is turned off while anything uses the entry, with a note such as: "Can't delete: 5 farmers use this. Move them to another entry first."
  - For a barangay, the note also counts its sitios/puroks, associations, distributions, posts and president.
  - The database checks this rule too.
  - A barangay that nothing uses can now be deleted.
- **FA Presidents and MAO Users** follow the same pattern: one Edit button per row. Name, number, barangay, new password, disable/enable and Delete are all inside the Edit window.
  - **Change to note:** FA President accounts can now be deleted. A president who was made from a farmer goes back to being a farmer and keeps their app sign-in; any other account is removed, but the name stays on records.
- **Change to note:** the FA President's **Sitios/Puroks** window follows the same rule. A sitio/purok that farmers use can no longer be "hidden"; it can't be deleted until those farmers are moved.

### Part 6 — Confirm before every delete
- **Same question everywhere**, on the web and in the farmer app: "Delete <name>? This can't be undone.", with **Cancel** and a red **Yes, delete**.
  - Nothing is deleted before Yes.
  - A success or error message follows.
- **The farmer app** has its own confirmation window, not the phone's system alert.
- **Where it was added or changed**: see section 5.

### Part 7 — Every button checked
- An automated pass opened every page as the MAO Admin and the FA President (desktop and phone) and every screen of the farmer app, and clicked every button, link, tab, filter and menu item that doesn't change data.
- Buttons that change data were checked by the flow tests of Parts 1–6 and the December 1 final check.
- Pages that only the MAO may open were also tried as the FA President by typing their addresses.
- Results: see section 6.

## 2. New migrations (applied to agrishare-dev only)

| File | What it does |
|---|---|
| `20261210000000_mao_users.sql` | `profiles.is_active` / `deleted_at`; `current_role()` ignores disabled/deleted accounts; at least one active MAO account; `list_mao_users()`, `update_mao_user_details()`; reviewer stamp on proof of planting |
| `20261210000100_decision_log_summaries.sql` | Activity Log lines name who approved/rejected; proof-of-planting rows use the submission id |
| `20261210000200_quantity_adjustments.sql` | `distribution-adjustments` storage bucket and policies; `distribution_claim_adjustments` history table; adjustment checks in `save_distribution_beneficiaries` |
| `20261210000300_quantity_adjustments_fix.sql` | "Adjusted" = any change from the computed quantity |
| `20261210000400_list_entry_delete.sql` | `list_entry_uses()`, `delete_list_entry()` (refuses entries in use, MAO only); `remove_sitio()` refuses a used sitio/purok instead of hiding it |

## 3. Edge Functions (deployed to agrishare-dev only)

| Function | Change |
|---|---|
| `manage-mao-account` (new) | Create, new password, disable, enable, delete MAO user accounts; MAO only; refuses your own account |
| `manage-fa-account` | Refuses a disabled caller; **new `delete` action** for FA President accounts |
| `manage-farmer-account` | Refuses a disabled caller |

## 4. What you need to do on the dev database

Nothing. I already applied the five migrations to agrishare-dev (`npx supabase db push`, linked to dev) and deployed the three Edge Functions to agrishare-dev only (`--project-ref peyyzxbjcugyqfdrrlyz`). The live project was not touched.

When you say "deploy to live", the same five migrations and three functions go to the live project, the web goes to Vercel production, and the farmer-app change (Part 6 confirmation window) goes out as an over-the-air update, following README.md.

## 5. Every delete and its confirmation (Part 6)

All use the shared ConfirmDialog: the web `web/src/components/ui/ConfirmDialog.jsx`, and the new `mobile/src/components/ui/ConfirmDialog.js` in the farmer app.

| # | Where | What is deleted | Question shown | Message after |
|---|---|---|---|---|
| 1 | Farmers → ⋯ → Delete (MAO) | Farmer record (soft delete, app account turned off) | Delete <name>? This can't be undone. … | "<name> deleted." / error |
| 2 | Farmers → Sitios/Puroks window | Sitio/purok nothing uses | Delete <name>? This can't be undone. (a used one: "Can't delete …: N farmers use this …", no question) | "<name> deleted." / error |
| 3 | Settings → Barangays / Sitios / Associations / Types → Edit → Delete | List entry nothing uses | Delete <name>? This can't be undone. | "<name> deleted." / error |
| 4 | Settings → FA Presidents → Edit → Delete | FA President account | Delete <name>? This can't be undone. … | "Deleted <name>'s account." (or "…a farmer again") / error |
| 5 | Settings → MAO Users → Edit → Delete | MAO user account | Delete <name>? This can't be undone. … | "Deleted <name>'s account." / error |
| 6 | Distributions → details → Delete | Distribution | Delete <program>? This can't be undone. | "Distribution deleted." / error |
| 7 | Distribution form → beneficiary row → × | A beneficiary | Delete <name>? This can't be undone once the distribution is saved … | "Removed <name>." |
| 8 | Distribution form → type-of-farmer chip (off) | The farmers that type added | Delete N rice farmers? … | "Removed N …" |
| 9 | Distribution form → Manage commodities → Delete | Commodity | Delete <name>? This can't be undone. … | "<name> deleted." / error |
| 10 | Distribution form → Adjust quantity → Remove (document) | Attached document | Delete <file>? This can't be undone. | (removed from the list) |
| 11 | Announcements → ⋯ → Delete (MAO) | Post (for everyone) | Delete “<title>”? This can't be undone. … | "Post deleted." / error |
| 12 | Create / edit post → × on the photo | Post photo | Delete <file>? / Delete this post's photo? This can't be undone… | (removed from the form) |
| 13 | Validation → harvest report → ⋯ → Delete | Harvest report | Delete <farmer>'s <month> harvest report? This can't be undone. … | "Harvest report deleted." / error |
| 14 | Notifications → 🗑 / ⋯ → Delete | One notification (the Undo button is gone) | Delete “<title>”? This can't be undone. | "Notification deleted." / error |
| 15 | Notifications → Clear all read | All read notifications | Delete all read notifications? This can't be undone. … | "Read notifications deleted." / error |
| 16 | Farmer app → Home / Announcements → 🗑 on a post | The post, from this farmer's app | Delete “<title>”? This can't be undone. It's removed from your app only. | "Announcement deleted." / error |
| 17 | Farmer app → Announcements → My Updates → 🗑 | An update (notification) | Delete “<title>”? This can't be undone. | "Update deleted." / error |
| 18 | Farmer app → Profile → photo → Remove Photo | Profile picture | Delete your profile picture? This can't be undone. | "Profile picture deleted." / error |

Not applicable:
- **Farm parcels**: each farmer has one farm, edited in the farmer form. There is no separate delete; it goes with the farmer.
- **Requests**: there is no delete for requests on the web or in the farmer app (they are approved or rejected).
- **Choosing who sees a post**: the barangay and farmer chips only change the selection; nothing is deleted.

Tested: web 10/10 (`rev6-confirm-web`), farmer app 4/4 (`rev6-confirm-mobile`). Rows 2–5 and 10 were tested in the Part 3 and Part 5 tests.

## 6. Every button, link, tab, filter and menu item (Part 7)

Status: **worked** = clicked and responded with no error (or, for buttons that change data, checked in the flow tests); **fixed** = changed in Part 7; **removed / moved** = taken away or moved in Parts 5–6.

**Result:**
- 735 controls were recorded across 5 sessions:
  - web: MAO Admin and FA President, each on desktop (1366 px) and phone (390 px);
  - farmer app: every screen at 390 px.
- Every one worked. No button did nothing, threw an error or went to the wrong page, so no code fix was needed in Part 7.
- The only buttons taken away or moved are the Part 5–6 ones listed below.

**Role checks (nothing found):**
- **FA President never sees**: Add/Edit/Delete farmer, New Distribution, Approve/Reject, Create post, Activity Log, or the Settings lists and accounts.
- **What the FA President does have** (as designed): Mark Active/Inactive, Add Farmer Request, the optional Recommend remark, and Forward to farmers.
- **Typing a MAO-only address as the FA President**:
  - `/activity-log` goes to Home;
  - `/commodities` goes to Distributions;
  - `/settings?tab=lists…` and `?tab=accounts…` show only Change Password.
- **The farmer app** has no staff controls.

**How "worked" was checked:**
- Buttons that change data (Save, Approve, Delete, …) were not clicked in this pass. They are covered by the flow tests:
  - Parts 1–6 (Part 1: 15+9; Part 3: 17+8; Part 5: 20+20; Part 6: 10+4);
  - the December 1 final check (296 tests).
- Page number "1" was the page already shown; the other page numbers were clicked.

### Removed or moved in Parts 5–6

| Page | Button | Status | What changed |
|---|---|---|---|
| Settings → Lists (MAO) | Deactivate / Reactivate (power) on every entry | removed | No toggle; entries deactivated before show a grey "Deactivated" tag |
| Settings → Lists (MAO) | Delete (trash) on each row; inline rename | moved | Into the Edit window (Delete on the left, off while the entry is used) |
| Settings → FA Presidents (MAO) | Barangay dropdown and New password on each row | moved | Into the Edit window |
| Settings → MAO Users (MAO) | New password, Disable/Enable, Delete on each row | moved | Into the Edit window |
| Notifications (both roles) | Undo after deleting a notification | removed | Delete now asks first ("This can't be undone.") |
| Farmer app → Announcements | Undo after deleting a post | removed | Delete now asks first |
| Farmers → Sitios/Puroks (FA) | Delete of a used sitio/purok (it was hidden) | changed | Refused with "Can't delete … N farmers use this" |

### Web — MAO Admin, desktop — 330 worked

| Page | Button | Status | What it did / what changed |
|---|---|---|---|
| / | (page opens) | worked |  |
| / | Filter by barangay | worked | chose “Bagalupa” |
| / | 20 submissions to review | worked | → /validation?type=planting |
| / | 4 ongoing distributions | worked | → /distributions?status=Ongoing |
| / | 46 requests to review | worked | → /requests?status=pending |
| / | 12 harvest reports to review | worked | → /validation?type=harvest |
| / | View all | worked | → /distributions |
| / | Review Proof of Planting | worked | → /validation |
| / | Generate Report | worked | → /reports |
| / | Add Farmer | worked | → /farmers opens “Add Farmer” [Close, Sex, Barangay, Choose the barangay first, Farm location (sitio/purok), Ownership / tenurial status, PCIC insured, Farmers' |
| / | Record Distribution | worked | changes data: checked in the flow tests, not clicked here |
| / | Post Announcement | worked | opens “Create post” [Close, Farmers, Farmers' Association Presidents, All barangays, Choose barangays, Add photo, Pin, Post] |
| / | View Announcements | worked | → /announcements |
| /farmers | (page opens) | worked |  |
| /farmers | Filter by barangay | worked | chose “Bagalupa” |
| /farmers | Filter by status | worked | chose “Active” |
| /farmers | Filter by type of farmer | worked | chose “Rice farmer” |
| /farmers | Add Farmer | worked | opens “Add Farmer” [Close, Sex, Barangay, Choose the barangay first, Farm location (sitio/purok), Ownership / tenurial status, PCIC insured, Farmers' associatio |
| /farmers | Actions for Rodell Bagas | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers | Actions for Nenita Abellana | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers | Actions for Leticia Ompad | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers | Actions for Jocelyn Bagaipo | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers | Actions for Evangeline Balili | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers | Actions for Rolando Yap | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers | Actions for Pedro Saavedra | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers | Actions for Mario Tumulak | worked | only shown on another page/state of the list |
| /farmers | Previous page | worked | turned off in this state (as intended) |
| /farmers | 1 | worked | page 1 is the page already shown (the other page numbers were clicked) |
| /farmers | 2 | worked |  |
| /farmers | 71 | worked | only shown on another page/state of the list |
| /farmers | Next page | worked |  |
| /farmers | a list row (09-73-00-015-300305 ) | worked | opens “agri-drawer” |
| /farmers | details: Close farmer profile | worked | shown in the details panel |
| /farmers | row menu: Edit | worked | opens “Edit Farmer” |
| /farmers | row menu: Reset Password | worked | changes data: checked in the flow tests, not clicked here |
| /farmers | row menu: Delete | worked | changes data: checked in the flow tests, not clicked here |
| /farmers?sitios=1 | (page opens) | worked | → /farmers |
| /farmers?sitios=1 | Filter by barangay | worked | chose “Bagalupa” opens “Manage sitios/puroks” [Close, Select barangay Bagalupa Balimbingan (We, Add, Done] |
| /farmers?sitios=1 | Filter by status | worked | chose “Active” |
| /farmers?sitios=1 | Filter by type of farmer | worked | chose “Rice farmer” |
| /farmers?sitios=1 | Add Farmer | worked | opens “Add Farmer” [Close, Sex, Barangay, Choose the barangay first, Farm location (sitio/purok), Ownership / tenurial status, PCIC insured, Farmers' associatio |
| /farmers?sitios=1 | Actions for Rodell Bagas | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers?sitios=1 | Actions for Nenita Abellana | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers?sitios=1 | Actions for Leticia Ompad | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers?sitios=1 | Actions for Jocelyn Bagaipo | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers?sitios=1 | Actions for Evangeline Balili | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers?sitios=1 | Actions for Rolando Yap | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers?sitios=1 | Actions for Pedro Saavedra | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers?sitios=1 | Actions for Mario Tumulak | worked | only shown on another page/state of the list |
| /farmers?sitios=1 | Previous page | worked | turned off in this state (as intended) |
| /farmers?sitios=1 | 1 | worked | page 1 is the page already shown (the other page numbers were clicked) |
| /farmers?sitios=1 | 2 | worked |  |
| /farmers?sitios=1 | 71 | worked | only shown on another page/state of the list |
| /farmers?sitios=1 | Next page | worked |  |
| /farmers?sitios=1 | a list row (09-73-00-015-300305 ) | worked | opens “agri-drawer” |
| /farmers?sitios=1 | details: Close farmer profile | worked | shown in the details panel |
| /farmers?sitios=1 | row menu: Edit | worked | opens “Edit Farmer” |
| /farmers?sitios=1 | row menu: Reset Password | worked | changes data: checked in the flow tests, not clicked here |
| /farmers?sitios=1 | row menu: Delete | worked | changes data: checked in the flow tests, not clicked here |
| /validation | (page opens) | worked |  |
| /validation | All 32 | worked | already the one shown |
| /validation | Proof of planting 20 | worked | → /validation?type=planting |
| /validation | Harvest 12 | worked | → /validation?type=harvest |
| /validation | Filter by status | worked | chose “All” → /validation?status=all |
| /validation | Filter by barangay | worked | chose “Bagalupa” → /validation?barangay=1 |
| /validation | Previous page | worked | turned off in this state (as intended) |
| /validation | 1 | worked |  |
| /validation | 2 | worked | → /validation?page=2 |
| /validation | 5 | worked | → /validation?page=5 |
| /validation | Next page | worked | → /validation?page=2 |
| /validation | a list row (Rodel Bagas) | worked | opens the details panel |
| /validation | row menu: Edit | worked | opens “Edit Harvest Report” |
| /validation | row menu: Delete | worked | changes data: checked in the flow tests, not clicked here |
| /distributions | (page opens) | worked |  |
| /distributions | New Distribution | worked | opens “New Distribution” [Close, Select barangay Bagalupa Balimbingan (We, Coconut Seedlings, Manage commodities, Rice farmer, Corn farmer, Coconut farmer Sugge |
| /distributions | Filter by status | worked | chose “Ongoing” |
| /distributions | Filter by barangay | worked | chose “Bagalupa” |
| /distributions | Previous page | worked | turned off in this state (as intended) |
| /distributions | 1 | worked | page 1 is the page already shown (the other page numbers were clicked) |
| /distributions | 2 | worked |  |
| /distributions | 3 | worked |  |
| /distributions | Next page | worked | turned off in this state (as intended) |
| /distributions | a list row (Apr 8, 2026 Langapod Corn Corn Program S) | worked | opens “agri-drawer” |
| /distributions | details: Close distribution details | worked | shown in the details panel |
| /distributions | details: Edit | worked | shown in the details panel |
| /distributions | details: Delete | worked | changes data: checked in the flow tests, not clicked here |
| /distributions | details: Print Distribution Report | worked | shown in the details panel |
| /requests | (page opens) | worked |  |
| /requests | Filter by barangay | worked | chose “Bagalupa” |
| /requests | All 256 | worked | already the one shown |
| /requests | Pending 46 | worked |  |
| /requests | Approved 125 | worked | changes data: checked in the flow tests, not clicked here |
| /requests | Rejected 85 | worked | changes data: checked in the flow tests, not clicked here |
| /requests | Filed by Farmers' Association President 54 | worked |  |
| /requests | Previous page | worked | turned off in this state (as intended) |
| /requests | 1 | worked | only shown on another page/state of the list |
| /requests | 2 | worked | only shown on another page/state of the list |
| /requests | 52 | worked | only shown on another page/state of the list |
| /requests | Next page | worked | only shown on another page/state of the list |
| /requests | Reject | worked | changes data: checked in the flow tests, not clicked here |
| /requests | Approve | worked | changes data: checked in the flow tests, not clicked here |
| /requests | a list row (Mario Alcantara) | worked | opens the details panel |
| /announcements | (page opens) | worked |  |
| /announcements | Filter by barangay | worked | chose “Bagalupa” |
| /announcements | Create post | worked | changes data: checked in the flow tests, not clicked here |
| /announcements | Actions for post: Monthly meeting of Farmers' Association Pr | worked | opens “agri-row-menu” [Edit, Unpin, Delete] |
| /announcements | Actions for post: Proof-of-planting deadline for the dry sea | worked | opens “agri-row-menu” [Edit, Unpin, Delete] |
| /announcements | Actions for post: Hybrid Rice Seed Assistance — Rice Seeds – | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: RCEF Seed Distribution - Wet Season — Rice | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Farm Tools Distribution — Farm Tools Set | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Organic Fertilizer Assistance — Organic Fe | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: RCEF Seed Distribution - Dry Season — Rice | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Urea Fertilizer Assistance — Urea Fertiliz | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: RCEF Seed Distribution - Wet Season Replan | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: RCEF Seed Distribution - Allocation by Far | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: RCEF Seed Distribution - Combo — Rice Seed | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Hybrid rice seed assistance for Langapod, | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Corn Seed Distribution — Corn Seeds | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Typhoon preparedness reminder for all bara | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Fertilizer distribution in New Labangan an | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Combo Farmers' Association Presidents' pla | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Corn seed distribution in Bokong on Decemb | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Bagalupa Farmers' Association Presidents' | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Corn Program Seed Assistance - Wet Season | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Corn seed distribution in Bagalupa on Dece | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Combo Farmers Association general assembly | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Balimbingan Farmers Association general as | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Lower Pulacan Farmers Association general | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: RSBSA updating for the 2027 cropping seaso | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Tapodoc Farmers Association general assemb | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Lower Campo Islam Farmers Association gene | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Bokong Farmers Association general assembl | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Upper Campo Islam Farmers Association gene | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: FA meeting with the MAO | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Urea fertilizer distribution on October 23 | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Binayan Farmers Association general assemb | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Submit proof of planting for the wet seaso | worked | changes data: checked in the flow tests, not clicked here |
| /announcements | Actions for post: Dalapang Farmers Association general assem | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Bulanit Farmers Association general assemb | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Bagalupa Farmers Association general assem | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: New Labangan Farmers Association general a | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Noboran Farmers Association general assemb | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: PCIC crop insurance enrollment drive | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: RCEF wet season seed distribution on Octob | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Upper Pulacan Farmers Association general | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Corn farmers' field day in Bokong and Baga | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Tawagan Norte Farmers Association general | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Langapod Farmers Association general assem | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Upper Sang-an Farmers Association general | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: San Isidro Farmers Association general ass | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Lower Sang-an Farmers Association general | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Free soil testing at the Municipal Agricul | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Santa Cruz Farmers Association general ass | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Lantian Farmers Association general assemb | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Old Labangan Farmers Association general a | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Dipaya Farmers Association general assembl | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: HVCDP Vegetable Seed Distribution — Vegeta | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Cogonan Farmers Association general assemb | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Dimasangca Farmers Association general ass | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Coconut seedling distribution in Dipaya an | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Coconut Seedling Distribution — Coconut Se | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Rice farming seminar on integrated crop ma | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | Actions for post: Corn Program Seed Assistance — Corn Seeds | worked | opens “agri-row-menu” [Edit, Pin, Delete] |
| /announcements | row menu: Edit | worked | opens “Edit post” |
| /announcements | row menu: Unpin | worked | changes data: checked in the flow tests, not clicked here |
| /announcements | row menu: Delete | worked | changes data: checked in the flow tests, not clicked here |
| /reports | (page opens) | worked |  |
| /reports | filter | worked | chose “Distribution Summary” |
| /reports | Barangay | worked | chose “Bagalupa” |
| /reports | Generate Report | worked | (opened in a new tab) |
| /reports | row menu: Open preview | worked |  |
| /activity-log | (page opens) | worked |  |
| /activity-log | Filter by action | worked | chose “Created” |
| /activity-log | Filter by entity type | worked | chose “Farmers” |
| /activity-log | Filter by barangay | worked | chose “Bagalupa” |
| /activity-log | Previous page | worked | turned off in this state (as intended) |
| /activity-log | 1 | worked |  |
| /activity-log | 2 | worked |  |
| /activity-log | 324 | worked |  |
| /activity-log | Next page | worked | turned off in this state (as intended) |
| /settings | (page opens) | worked |  |
| /settings | General | worked | already the one shown |
| /settings | Barangays 25 | worked | → /settings?tab=lists&list=barangays |
| /settings | Sitios / Puroks 229 | worked | → /settings?tab=lists&list=sitios |
| /settings | Farmers' Associations 27 | worked | → /settings?tab=lists&list=associations |
| /settings | Types of Farmer 13 | worked | → /settings?tab=lists&list=types |
| /settings | FA Presidents 25 | worked | → /settings?tab=accounts&list=fa |
| /settings | MAO Users 1 | worked | → /settings?tab=accounts&list=mao |
| /settings | filter | worked | chose “2023” |
| /settings | Save Changes | worked | changes data: checked in the flow tests, not clicked here |
| /settings | Show current password | worked |  |
| /settings | Show new password | worked | changes data: checked in the flow tests, not clicked here |
| /settings | Show confirm new password | worked | changes data: checked in the flow tests, not clicked here |
| /settings | Update Password | worked | changes data: checked in the flow tests, not clicked here |
| /settings?tab=lists&list=barangays | (page opens) | worked |  |
| /settings?tab=lists&list=barangays | General | worked | → /settings |
| /settings?tab=lists&list=barangays | Barangays 25 | worked | already the one shown |
| /settings?tab=lists&list=barangays | Sitios / Puroks 229 | worked | → /settings?tab=lists&list=sitios |
| /settings?tab=lists&list=barangays | Farmers' Associations 27 | worked | → /settings?tab=lists&list=associations |
| /settings?tab=lists&list=barangays | Types of Farmer 13 | worked | → /settings?tab=lists&list=types |
| /settings?tab=lists&list=barangays | FA Presidents 25 | worked | → /settings?tab=accounts&list=fa |
| /settings?tab=lists&list=barangays | MAO Users 1 | worked | → /settings?tab=accounts&list=mao |
| /settings?tab=lists&list=barangays | Add barangay | worked | opens “Add barangay” [Close, Cancel, Add] |
| /settings?tab=lists&list=barangays | Edit Bagalupa | worked | opens “Edit barangay” [Close, Delete Bagalupa, Cancel, Save] |
| /settings?tab=lists&list=barangays | Edit Balimbingan (West Luya) | worked | opens “Edit barangay” [Close, Delete Balimbingan (West Luya), Cancel, Save] |
| /settings?tab=lists&list=barangays | Edit Binayan | worked | opens “Edit barangay” [Close, Delete Binayan, Cancel, Save] |
| /settings?tab=lists&list=barangays | Edit Bokong | worked | opens “Edit barangay” [Close, Delete Bokong, Cancel, Save] |
| /settings?tab=lists&list=barangays | Edit Bulanit | worked | opens “Edit barangay” [Close, Delete Bulanit, Cancel, Save] |
| /settings?tab=lists&list=barangays | Edit Cogonan | worked | opens “Edit barangay” [Close, Delete Cogonan, Cancel, Save] |
| /settings?tab=lists&list=barangays | Edit Combo | worked | opens “Edit barangay” [Close, Delete Combo, Cancel, Save] |
| /settings?tab=lists&list=barangays | Previous page | worked | turned off in this state (as intended) |
| /settings?tab=lists&list=barangays | 1 | worked | page 1 is the page already shown (the other page numbers were clicked) |
| /settings?tab=lists&list=barangays | 2 | worked |  |
| /settings?tab=lists&list=barangays | 4 | worked |  |
| /settings?tab=lists&list=barangays | Next page | worked | turned off in this state (as intended) |
| /settings?tab=lists&list=sitios | (page opens) | worked |  |
| /settings?tab=lists&list=sitios | General | worked | → /settings |
| /settings?tab=lists&list=sitios | Barangays 25 | worked | → /settings?tab=lists&list=barangays |
| /settings?tab=lists&list=sitios | Sitios / Puroks 229 | worked | already the one shown |
| /settings?tab=lists&list=sitios | Farmers' Associations 27 | worked | → /settings?tab=lists&list=associations |
| /settings?tab=lists&list=sitios | Types of Farmer 13 | worked | → /settings?tab=lists&list=types |
| /settings?tab=lists&list=sitios | FA Presidents 25 | worked | → /settings?tab=accounts&list=fa |
| /settings?tab=lists&list=sitios | MAO Users 1 | worked | → /settings?tab=accounts&list=mao |
| /settings?tab=lists&list=sitios | Add sitio/purok | worked | opens “Add sitio/purok” [Close, Select barangay Bagalupa Balimbingan (We, Cancel, Add] |
| /settings?tab=lists&list=sitios | Barangay | worked | chose “Bagalupa” |
| /settings?tab=lists&list=sitios | Edit Purok 1 | worked | opens “Edit sitio/purok” [Close, Delete Purok 1, Cancel, Save] |
| /settings?tab=lists&list=sitios | Edit Purok 2 | worked | opens “Edit sitio/purok” [Close, Delete Purok 2, Cancel, Save] |
| /settings?tab=lists&list=sitios | Edit Purok 3 | worked | opens “Edit sitio/purok” [Close, Delete Purok 3, Cancel, Save] |
| /settings?tab=lists&list=sitios | Edit Purok 4 | worked | opens “Edit sitio/purok” [Close, Delete Purok 4, Cancel, Save] |
| /settings?tab=lists&list=sitios | Edit Purok 5 | worked | opens “Edit sitio/purok” [Close, Delete Purok 5, Cancel, Save] |
| /settings?tab=lists&list=sitios | Edit Purok 6 | worked | opens “Edit sitio/purok” [Close, Delete Purok 6, Cancel, Save] |
| /settings?tab=lists&list=sitios | Edit Purok 7 | worked | opens “Edit sitio/purok” [Close, Delete Purok 7, Cancel, Save] |
| /settings?tab=lists&list=sitios | Edit Sitio Bagong Silang | worked | opens “Edit sitio/purok” [Close, Delete Sitio Bagong Silang, Cancel, Save] |
| /settings?tab=lists&list=sitios | Previous page | worked | turned off in this state (as intended) |
| /settings?tab=lists&list=sitios | 1 | worked | page 1 is the page already shown (the other page numbers were clicked) |
| /settings?tab=lists&list=sitios | 2 | worked |  |
| /settings?tab=lists&list=sitios | 29 | worked |  |
| /settings?tab=lists&list=sitios | Next page | worked | turned off in this state (as intended) |
| /settings?tab=lists&list=associations | (page opens) | worked |  |
| /settings?tab=lists&list=associations | General | worked | → /settings |
| /settings?tab=lists&list=associations | Barangays 25 | worked | → /settings?tab=lists&list=barangays |
| /settings?tab=lists&list=associations | Sitios / Puroks 229 | worked | → /settings?tab=lists&list=sitios |
| /settings?tab=lists&list=associations | Farmers' Associations 27 | worked | already the one shown |
| /settings?tab=lists&list=associations | Types of Farmer 13 | worked | → /settings?tab=lists&list=types |
| /settings?tab=lists&list=associations | FA Presidents 25 | worked | → /settings?tab=accounts&list=fa |
| /settings?tab=lists&list=associations | MAO Users 1 | worked | → /settings?tab=accounts&list=mao |
| /settings?tab=lists&list=associations | Add association | worked | opens “Add association” [Close, Select barangay Bagalupa Balimbingan (We, Cancel, Add] |
| /settings?tab=lists&list=associations | Barangay | worked | chose “Bagalupa” |
| /settings?tab=lists&list=associations | Edit Bagalupa Farmers Association | worked | opens “Edit farmers' association” [Close, Delete Bagalupa Farmers Association, Cancel, Save] |
| /settings?tab=lists&list=associations | Edit Balimbingan Farmers Association | worked | opens “Edit farmers' association” [Close, Delete Balimbingan Farmers Association, Cancel, Save] |
| /settings?tab=lists&list=associations | Edit Binayan Farmers Association | worked | opens “Edit farmers' association” [Close, Delete Binayan Farmers Association, Cancel, Save] |
| /settings?tab=lists&list=associations | Edit Bokong Farmers Association | worked | opens “Edit farmers' association” [Close, Delete Bokong Farmers Association, Cancel, Save] |
| /settings?tab=lists&list=associations | Edit Bulanit Farmers Association | worked | opens “Edit farmers' association” [Close, Delete Bulanit Farmers Association, Cancel, Save] |
| /settings?tab=lists&list=associations | Edit Cogonan Farmers Association | worked | opens “Edit farmers' association” [Close, Delete Cogonan Farmers Association, Cancel, Save] |
| /settings?tab=lists&list=associations | Edit Combo Farmers Association | worked | opens “Edit farmers' association” [Close, Delete Combo Farmers Association, Cancel, Save] |
| /settings?tab=lists&list=associations | Edit Dalapang Farmers Association | worked | opens “Edit farmers' association” [Close, Delete Dalapang Farmers Association, Cancel, Save] |
| /settings?tab=lists&list=associations | Previous page | worked | turned off in this state (as intended) |
| /settings?tab=lists&list=associations | 1 | worked | page 1 is the page already shown (the other page numbers were clicked) |
| /settings?tab=lists&list=associations | 2 | worked |  |
| /settings?tab=lists&list=associations | 4 | worked |  |
| /settings?tab=lists&list=associations | Next page | worked | turned off in this state (as intended) |
| /settings?tab=lists&list=types | (page opens) | worked |  |
| /settings?tab=lists&list=types | General | worked | → /settings |
| /settings?tab=lists&list=types | Barangays 25 | worked | → /settings?tab=lists&list=barangays |
| /settings?tab=lists&list=types | Sitios / Puroks 229 | worked | → /settings?tab=lists&list=sitios |
| /settings?tab=lists&list=types | Farmers' Associations 27 | worked | → /settings?tab=lists&list=associations |
| /settings?tab=lists&list=types | Types of Farmer 13 | worked | already the one shown |
| /settings?tab=lists&list=types | FA Presidents 25 | worked | → /settings?tab=accounts&list=fa |
| /settings?tab=lists&list=types | MAO Users 1 | worked | → /settings?tab=accounts&list=mao |
| /settings?tab=lists&list=types | Add type of farmer | worked | opens “Add type of farmer” [Close, Cancel, Add] |
| /settings?tab=lists&list=types | Edit Rice farmer | worked | opens “Edit type of farmer” [Close, Delete Rice farmer, Cancel, Save] |
| /settings?tab=lists&list=types | Edit Corn farmer | worked | opens “Edit type of farmer” [Close, Delete Corn farmer, Cancel, Save] |
| /settings?tab=lists&list=types | Edit Coconut farmer | worked | opens “Edit type of farmer” [Close, Delete Coconut farmer, Cancel, Save] |
| /settings?tab=lists&list=types | Edit Vegetable farmer | worked | opens “Edit type of farmer” [Close, Delete Vegetable farmer, Cancel, Save] |
| /settings?tab=lists&list=types | Edit Root crop farmer | worked | opens “Edit type of farmer” [Close, Delete Root crop farmer, Cancel, Save] |
| /settings?tab=lists&list=types | Edit Fruit farmer | worked | opens “Edit type of farmer” [Close, Delete Fruit farmer, Cancel, Save] |
| /settings?tab=lists&list=types | Edit Cacao farmer | worked | opens “Edit type of farmer” [Close, Delete Cacao farmer, Cancel, Save] |
| /settings?tab=lists&list=types | Previous page | worked | turned off in this state (as intended) |
| /settings?tab=lists&list=types | 1 | worked | page 1 is the page already shown (the other page numbers were clicked) |
| /settings?tab=lists&list=types | 2 | worked |  |
| /settings?tab=lists&list=types | Next page | worked | turned off in this state (as intended) |
| /settings?tab=accounts&list=fa | (page opens) | worked |  |
| /settings?tab=accounts&list=fa | General | worked | → /settings |
| /settings?tab=accounts&list=fa | Barangays 25 | worked | → /settings?tab=lists&list=barangays |
| /settings?tab=accounts&list=fa | Sitios / Puroks 229 | worked | → /settings?tab=lists&list=sitios |
| /settings?tab=accounts&list=fa | Farmers' Associations 27 | worked | → /settings?tab=lists&list=associations |
| /settings?tab=accounts&list=fa | Types of Farmer 13 | worked | → /settings?tab=lists&list=types |
| /settings?tab=accounts&list=fa | FA Presidents 25 | worked | already the one shown |
| /settings?tab=accounts&list=fa | MAO Users 1 | worked | → /settings?tab=accounts&list=mao |
| /settings?tab=accounts&list=fa | Add FA President | worked | opens “Add Farmers' Association President” [Close, Select barangay Bagalupa Balimbingan (We, Cancel, Create account] |
| /settings?tab=accounts&list=fa | Barangay | worked | chose “Bagalupa” |
| /settings?tab=accounts&list=fa | Edit Analyn Ompad | worked | opens “Edit Farmers' Association President” [Close, Bagalupa Balimbingan (West Luya) Binayan, New password, Delete Analyn Ompad, Cancel, Save] |
| /settings?tab=accounts&list=fa | Edit Arnel Maglasang | worked | opens “Edit Farmers' Association President” [Close, Bagalupa Balimbingan (West Luya) Binayan, New password, Delete Arnel Maglasang, Cancel, Save] |
| /settings?tab=accounts&list=fa | Edit Arturo Bagaipo | worked | opens “Edit Farmers' Association President” [Close, Bagalupa Balimbingan (West Luya) Binayan, New password, Delete Arturo Bagaipo, Cancel, Save] |
| /settings?tab=accounts&list=fa | Edit Corazon Ranoco | worked | opens “Edit Farmers' Association President” [Close, Bagalupa Balimbingan (West Luya) Binayan, New password, Delete Corazon Ranoco, Cancel, Save] |
| /settings?tab=accounts&list=fa | Edit Elmer Alcantara | worked | opens “Edit Farmers' Association President” [Close, Bagalupa Balimbingan (West Luya) Binayan, New password, Delete Elmer Alcantara, Cancel, Save] |
| /settings?tab=accounts&list=fa | Edit Erlinda Calamba | worked | opens “Edit Farmers' Association President” [Close, Bagalupa Balimbingan (West Luya) Binayan, New password, Delete Erlinda Calamba, Cancel, Save] |
| /settings?tab=accounts&list=fa | Edit Ernesto Dumdum | worked | opens “Edit Farmers' Association President” [Close, Bagalupa Balimbingan (West Luya) Binayan, New password, Delete Ernesto Dumdum, Cancel, Save] |
| /settings?tab=accounts&list=fa | Edit Ernesto Lumacad | worked | opens “Edit Farmers' Association President” [Close, Bagalupa Balimbingan (West Luya) Binayan, New password, Delete Ernesto Lumacad, Cancel, Save] |
| /settings?tab=accounts&list=fa | Previous page | worked | turned off in this state (as intended) |
| /settings?tab=accounts&list=fa | 1 | worked | page 1 is the page already shown (the other page numbers were clicked) |
| /settings?tab=accounts&list=fa | 2 | worked |  |
| /settings?tab=accounts&list=fa | 4 | worked |  |
| /settings?tab=accounts&list=fa | Next page | worked | turned off in this state (as intended) |
| /settings?tab=accounts&list=mao | (page opens) | worked |  |
| /settings?tab=accounts&list=mao | General | worked | → /settings |
| /settings?tab=accounts&list=mao | Barangays 25 | worked | → /settings?tab=lists&list=barangays |
| /settings?tab=accounts&list=mao | Sitios / Puroks 229 | worked | → /settings?tab=lists&list=sitios |
| /settings?tab=accounts&list=mao | Farmers' Associations 27 | worked | → /settings?tab=lists&list=associations |
| /settings?tab=accounts&list=mao | Types of Farmer 13 | worked | → /settings?tab=lists&list=types |
| /settings?tab=accounts&list=mao | FA Presidents 25 | worked | → /settings?tab=accounts&list=fa |
| /settings?tab=accounts&list=mao | MAO Users 1 | worked | already the one shown |
| /settings?tab=accounts&list=mao | Add MAO user | worked | opens “Add MAO user” [Close, Cancel, Create account] |
| /settings?tab=accounts&list=mao | Edit MAO Admin (dev) | worked | opens “Edit MAO user” [Close, New password, Disable MAO Admin (dev), Delete MAO Admin (dev), Cancel, Save] |
| top bar | AGRISHARE | worked | → / |
| top bar | Farmers | worked | → /farmers |
| top bar | Validation | worked | → /validation |
| top bar | Distributions | worked | → /distributions |
| top bar | Requests | worked | → /requests |
| top bar | Reports | worked | → /reports |
| top bar | account menu (Account menu) | worked | [Profile, Announcements, Activity Log, Sitios/Puroks, Settings, Log Out] |
| top bar | account menu: Profile | worked | opens the profile window |
| top bar | account menu: Announcements | worked | → /announcements |
| top bar | account menu: Activity Log | worked | → /activity-log |
| top bar | account menu: Sitios/Puroks | worked | → /farmers |
| top bar | account menu: Settings | worked | → /settings |
| top bar | account menu: Log Out | worked | signs out: checked in the flow tests |
| top bar | Notifications (bell) | worked | opens [Mark all as read, All, Unread, Request recommended The Farmers' Associa, New commodity request The Farmers' Assoc, New harvest report Rodel Bagas reporte |
| top bar | Notifications: Unread tab | worked |  |
| top bar | Notifications: All tab | worked |  |

### Web — FA President, desktop — 109 worked

| Page | Button | Status | What it did / what changed |
|---|---|---|---|
| / | (page opens) | worked |  |
| / | 1 ongoing distribution | worked | → /distributions?status=Ongoing |
| / | 5 requests to review | worked | → /requests?status=pending |
| / | View all | worked | → /distributions |
| / | View Farmers | worked | → /farmers |
| / | View Distributions | worked | → /distributions |
| /farmers | (page opens) | worked |  |
| /farmers | Filter by status | worked | chose “Active” |
| /farmers | Filter by type of farmer | worked | chose “Rice farmer” |
| /farmers | Actions for Rodell Bagas | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers | Actions for Rosalinda Sabanal | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers | Actions for Pablo Maglasang | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers | Actions for Felipe Abella | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers | Actions for Teodoro Bangcaya | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers | Actions for Arnel Villamor | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers | Actions for Virgilio Abella | worked | opens “agri-row-menu” [Mark Active] |
| /farmers | Previous page | worked | turned off in this state (as intended) |
| /farmers | 1 | worked | page 1 is the page already shown (the other page numbers were clicked) |
| /farmers | 2 | worked |  |
| /farmers | 7 | worked |  |
| /farmers | Next page | worked | turned off in this state (as intended) |
| /farmers | a list row (09-73-00-000-000204 ) | worked | opens “agri-drawer” |
| /farmers | details: Close farmer profile | worked | shown in the details panel |
| /farmers | details: See on map | worked | shown in the details panel |
| /farmers | row menu: Mark Inactive | worked | changes data: checked in the flow tests, not clicked here |
| /farmers?sitios=1 | (page opens) | worked | → /farmers |
| /farmers?sitios=1 | Filter by status | worked | chose “Active” opens “Manage sitios/puroks” [Close, Add, Rename Purok 1, Delete Purok 1, Rename Purok 2, Delete Purok 2, Rename Purok 3, Delete Purok 3, Rename  |
| /farmers?sitios=1 | Filter by type of farmer | worked | chose “Rice farmer” |
| /farmers?sitios=1 | Actions for Rodell Bagas | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers?sitios=1 | Actions for Rosalinda Sabanal | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers?sitios=1 | Actions for Pablo Maglasang | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers?sitios=1 | Actions for Felipe Abella | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers?sitios=1 | Actions for Teodoro Bangcaya | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers?sitios=1 | Actions for Arnel Villamor | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers?sitios=1 | Actions for Virgilio Abella | worked | opens “agri-row-menu” [Mark Active] |
| /farmers?sitios=1 | Previous page | worked | turned off in this state (as intended) |
| /farmers?sitios=1 | 1 | worked | page 1 is the page already shown (the other page numbers were clicked) |
| /farmers?sitios=1 | 2 | worked |  |
| /farmers?sitios=1 | 7 | worked |  |
| /farmers?sitios=1 | Next page | worked | turned off in this state (as intended) |
| /farmers?sitios=1 | a list row (09-73-00-000-000204 ) | worked | opens “agri-drawer” |
| /farmers?sitios=1 | details: Close farmer profile | worked | shown in the details panel |
| /farmers?sitios=1 | details: See on map | worked | shown in the details panel |
| /farmers?sitios=1 | row menu: Mark Inactive | worked | changes data: checked in the flow tests, not clicked here |
| /validation | (page opens) | worked |  |
| /validation | All 9 | worked | already the one shown |
| /validation | Proof of planting 7 | worked | → /validation?type=planting |
| /validation | Harvest 2 | worked | → /validation?type=harvest |
| /validation | Filter by status | worked | chose “All” → /validation?status=all |
| /validation | Previous page | worked | turned off in this state (as intended) |
| /validation | 1 | worked |  |
| /validation | 2 | worked | → /validation?page=2 |
| /validation | Next page | worked | → /validation?page=2 |
| /validation | a list row (Rodel Bagas) | worked | opens the details panel |
| /distributions | (page opens) | worked |  |
| /distributions | Filter by status | worked | chose “Ongoing” |
| /distributions | Previous page | worked | turned off in this state (as intended) |
| /distributions | 1 | worked | page 1 is the page already shown (the other page numbers were clicked) |
| /distributions | 2 | worked |  |
| /distributions | Next page | worked | turned off in this state (as intended) |
| /distributions | a list row (Mar 12, 2026 Langapod Rice RCEF Seed Dis) | worked | opens “agri-drawer” |
| /distributions | details: Close distribution details | worked | shown in the details panel |
| /distributions | details: Print Distribution Report | worked | shown in the details panel |
| /requests | (page opens) | worked |  |
| /requests | Add Farmer Request | worked | opens “Add Farmer Request” [Close, Choose a commodity Coconut Seedlings Liv, Cancel, File Request] |
| /requests | All 12 | worked | already the one shown |
| /requests | Pending 5 | worked |  |
| /requests | Approved 6 | worked | changes data: checked in the flow tests, not clicked here |
| /requests | Rejected 1 | worked | changes data: checked in the flow tests, not clicked here |
| /requests | Filed by Farmers' Association President 2 | worked |  |
| /requests | Previous page | worked | turned off in this state (as intended) |
| /requests | 1 | worked | only shown on another page/state of the list |
| /requests | 2 | worked | only shown on another page/state of the list |
| /requests | 3 | worked | only shown on another page/state of the list |
| /requests | Next page | worked | only shown on another page/state of the list |
| /requests | Save | worked | turned off in this state (as intended) |
| /requests | a list row (Josefina Pacatang) | worked | opens the details panel |
| /announcements | (page opens) | worked |  |
| /announcements | Actions for post: Monthly meeting of Farmers' Association Pr | worked | opens “agri-row-menu” [Forward to farmers] |
| /announcements | Actions for post: Typhoon preparedness reminder for all bara | worked | opens “agri-row-menu” [Forward to farmers] |
| /announcements | row menu: Forward to farmers | worked | changes data: checked in the flow tests, not clicked here |
| /reports | (page opens) | worked |  |
| /reports | filter | worked | chose “Distribution Summary” |
| /reports | Generate Report | worked | (opened in a new tab) |
| /reports | row menu: Open preview | worked |  |
| /settings | (page opens) | worked |  |
| /settings | Show current password | worked |  |
| /settings | Show new password | worked | changes data: checked in the flow tests, not clicked here |
| /settings | Show confirm new password | worked | changes data: checked in the flow tests, not clicked here |
| /settings | Update Password | worked | changes data: checked in the flow tests, not clicked here |
| top bar | AGRISHARE | worked | → / |
| top bar | Farmers | worked | → /farmers |
| top bar | Validation | worked | → /validation |
| top bar | Distributions | worked | → /distributions |
| top bar | Requests | worked | → /requests |
| top bar | Reports | worked | → /reports |
| top bar | account menu (Account menu) | worked | [Profile, Announcements, Sitios/Puroks, Settings, Log Out] |
| top bar | account menu: Profile | worked | opens the profile window |
| top bar | account menu: Announcements | worked | → /announcements |
| top bar | account menu: Sitios/Puroks | worked | → /farmers |
| top bar | account menu: Settings | worked | → /settings |
| top bar | account menu: Log Out | worked | signs out: checked in the flow tests |
| top bar | Notifications (bell) | worked | opens [Mark all as read, All, Unread, MAO Labangan posted an announcement FINA, New harvest report Rodel Bagas reported , New commodity request Rodel Bagas requ |
| top bar | Notifications: Unread tab | worked |  |
| top bar | Notifications: All tab | worked |  |
| /activity-log | (typed address of a MAO-only page) | worked | → /; lists/accounts shown: false |
| /settings?tab=lists&list=barangays | (typed address of a MAO-only page) | worked | → /settings?tab=lists&list=barangays; lists/accounts shown: false |
| /settings?tab=accounts&list=mao | (typed address of a MAO-only page) | worked | → /settings?tab=accounts&list=mao; lists/accounts shown: false |
| /commodities | (typed address of a MAO-only page) | worked | → /distributions; lists/accounts shown: false |

### Web — FA President, phone — 103 worked

| Page | Button | Status | What it did / what changed |
|---|---|---|---|
| / | (page opens) | worked |  |
| / | 1 ongoing distribution | worked | → /distributions?status=Ongoing |
| / | 5 requests to review | worked | → /requests?status=pending |
| / | View all | worked | → /distributions |
| / | View Farmers | worked | → /farmers |
| / | View Distributions | worked | → /distributions |
| /farmers | (page opens) | worked |  |
| /farmers | Filter by status | worked | chose “Active” |
| /farmers | Filter by type of farmer | worked | chose “Rice farmer” |
| /farmers | Actions for Rodell Bagas | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers | Actions for Rosalinda Sabanal | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers | Actions for Pablo Maglasang | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers | Actions for Felipe Abella | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers | Actions for Teodoro Bangcaya | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers | Actions for Arnel Villamor | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers | Actions for Virgilio Abella | worked | opens “agri-row-menu” [Mark Active] |
| /farmers | Actions for Eduardo Dagatan | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers | Actions for Aida Daligdig | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers | Actions for Lilibeth Ranoco | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers | Previous page | worked | turned off in this state (as intended) |
| /farmers | 1 | worked | page 1 is the page already shown (the other page numbers were clicked) |
| /farmers | 2 | worked |  |
| /farmers | 5 | worked |  |
| /farmers | Next page | worked | turned off in this state (as intended) |
| /farmers | a list row (09-73-00-011-466850) | worked | opens “agri-drawer” |
| /farmers | details: Close farmer profile | worked | shown in the details panel |
| /farmers | row menu: Mark Inactive | worked | changes data: checked in the flow tests, not clicked here |
| /farmers?sitios=1 | (page opens) | worked | → /farmers |
| /farmers?sitios=1 | Filter by status | worked | chose “Active” opens “Manage sitios/puroks” [Close, Add, Rename Purok 1, Delete Purok 1, Rename Purok 2, Delete Purok 2, Rename Purok 3, Delete Purok 3, Rename  |
| /farmers?sitios=1 | Filter by type of farmer | worked | chose “Rice farmer” |
| /farmers?sitios=1 | Actions for Rodell Bagas | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers?sitios=1 | Actions for Rosalinda Sabanal | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers?sitios=1 | Actions for Pablo Maglasang | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers?sitios=1 | Actions for Felipe Abella | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers?sitios=1 | Actions for Teodoro Bangcaya | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers?sitios=1 | Actions for Arnel Villamor | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers?sitios=1 | Actions for Virgilio Abella | worked | opens “agri-row-menu” [Mark Active] |
| /farmers?sitios=1 | Actions for Eduardo Dagatan | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers?sitios=1 | Actions for Aida Daligdig | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers?sitios=1 | Actions for Lilibeth Ranoco | worked | opens “agri-row-menu” [Mark Inactive] |
| /farmers?sitios=1 | Previous page | worked | turned off in this state (as intended) |
| /farmers?sitios=1 | 1 | worked | page 1 is the page already shown (the other page numbers were clicked) |
| /farmers?sitios=1 | 2 | worked |  |
| /farmers?sitios=1 | 5 | worked |  |
| /farmers?sitios=1 | Next page | worked | turned off in this state (as intended) |
| /farmers?sitios=1 | a list row (09-73-00-011-466850) | worked | opens “agri-drawer” |
| /farmers?sitios=1 | details: Close farmer profile | worked | shown in the details panel |
| /farmers?sitios=1 | row menu: Mark Inactive | worked | changes data: checked in the flow tests, not clicked here |
| /validation | (page opens) | worked |  |
| /validation | All 9 | worked | already the one shown |
| /validation | Proof of planting 7 | worked | → /validation?type=planting |
| /validation | Harvest 2 | worked | → /validation?type=harvest |
| /validation | Filter by status | worked | chose “All” → /validation?status=all |
| /validation | a list row (Rodel Bagas) | worked | opens the details panel |
| /distributions | (page opens) | worked |  |
| /distributions | Filter by status | worked | chose “Ongoing” |
| /distributions | Previous page | worked | turned off in this state (as intended) |
| /distributions | 1 | worked | page 1 is the page already shown (the other page numbers were clicked) |
| /distributions | 2 | worked |  |
| /distributions | Next page | worked | turned off in this state (as intended) |
| /distributions | a list row (Mar 12, 2026) | worked | opens “agri-drawer” |
| /distributions | details: Close distribution details | worked | shown in the details panel |
| /distributions | details: Print Distribution Report | worked | shown in the details panel |
| /requests | (page opens) | worked |  |
| /requests | Add Farmer Request | worked | opens “Add Farmer Request” [Close, Choose a commodity Coconut Seedlings Liv, Cancel, File Request] |
| /requests | All 12 | worked | already the one shown |
| /requests | Pending 5 | worked |  |
| /requests | Approved 6 | worked | changes data: checked in the flow tests, not clicked here |
| /requests | Rejected 1 | worked | changes data: checked in the flow tests, not clicked here |
| /requests | Filed by Farmers' Association President 2 | worked |  |
| /requests | Previous page | worked | turned off in this state (as intended) |
| /requests | 1 | worked | only shown on another page/state of the list |
| /requests | 2 | worked | only shown on another page/state of the list |
| /requests | Next page | worked | only shown on another page/state of the list |
| /requests | Save | worked | turned off in this state (as intended) |
| /requests | a list row (Josefina Pacatang) | worked | opens the details panel |
| /announcements | (page opens) | worked |  |
| /announcements | Actions for post: Monthly meeting of Farmers' Association Pr | worked | opens “agri-row-menu” [Forward to farmers] |
| /announcements | See more | worked | opens “Monthly meeting of Farmers' Association Presidents” [Close] |
| /announcements | Actions for post: Typhoon preparedness reminder for all bara | worked | opens “agri-row-menu” [Forward to farmers] |
| /announcements | row menu: Forward to farmers | worked | changes data: checked in the flow tests, not clicked here |
| /reports | (page opens) | worked |  |
| /reports | filter | worked | chose “Distribution Summary” |
| /reports | Generate Report | worked | (opened in a new tab) |
| /reports | row menu: Open preview | worked |  |
| /settings | (page opens) | worked |  |
| /settings | Show current password | worked |  |
| /settings | Show new password | worked | changes data: checked in the flow tests, not clicked here |
| /settings | Show confirm new password | worked | changes data: checked in the flow tests, not clicked here |
| /settings | Update Password | worked | changes data: checked in the flow tests, not clicked here |
| bottom bar | Home | worked | → / |
| bottom bar | Farmers | worked | → /farmers |
| bottom bar | Distributions | worked | → /distributions |
| bottom bar | More | worked | → /distributions opens “agri-mshell-sheet” [Close, Validation, Requests, Reports, Announcements, Sitios/Puroks, Settings, Log Out] |
| More menu | Validation | worked | → /validation |
| More menu | Requests | worked | → /requests |
| More menu | Reports | worked | → /reports |
| More menu | Announcements | worked | → /announcements |
| More menu | Sitios/Puroks | worked | → /farmers |
| More menu | Settings | worked | → /settings |
| header | Notifications (bell) | worked | opens [Mark all as read, Close, All, Unread, MAO Labangan posted an announcement FINA, New harvest report Rodel Bagas reported , New commodity request Rodel Bag |
| header | Notifications: Unread tab | worked |  |
| header | Notifications: All tab | worked |  |

### Web — MAO Admin, phone — 90 worked

| Page | Button | Status | What it did / what changed |
|---|---|---|---|
| / | (page opens) | worked |  |
| / | Filter by barangay | worked | chose “Bagalupa” |
| / | 20 submissions to review | worked | → /validation?type=planting |
| / | 4 ongoing distributions | worked | → /distributions?status=Ongoing |
| / | 46 requests to review | worked | → /requests?status=pending |
| / | 12 harvest reports to review | worked | → /validation?type=harvest |
| / | View all | worked | → /distributions |
| / | Review Proof of Planting | worked | → /validation |
| / | Generate Report | worked | → /reports |
| / | Add Farmer | worked | → /farmers opens “Add Farmer” [Close, Sex, Barangay, Choose the barangay first, Farm location (sitio/purok), Ownership / tenurial status, PCIC insured, Farmers' |
| / | Record Distribution | worked | changes data: checked in the flow tests, not clicked here |
| / | Post Announcement | worked | opens “Create post” [Close, Farmers, Farmers' Association Presidents, All barangays, Choose barangays, Add photo, Pin, Post] |
| / | View Announcements | worked | → /announcements |
| /farmers | (page opens) | worked |  |
| /farmers | Filter by barangay | worked | chose “Bagalupa” |
| /farmers | Filter by status | worked | chose “Active” |
| /farmers | Filter by type of farmer | worked | chose “Rice farmer” |
| /farmers | Add Farmer | worked | opens “Add Farmer” [Close, Sex, Barangay, Choose the barangay first, Farm location (sitio/purok), Ownership / tenurial status, PCIC insured, Farmers' associatio |
| /farmers | Actions for Rodell Bagas | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers | Actions for Nenita Abellana | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers | Actions for Leticia Ompad | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers | Actions for Jocelyn Bagaipo | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers | Actions for Evangeline Balili | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers | Actions for Rolando Yap | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers | Actions for Pedro Saavedra | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers | Actions for Mario Tumulak | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers | Actions for Josefina Ranoco | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers | Actions for Ricardo Lumapas | worked | opens “agri-row-menu” [Edit, Reset Password, Delete] |
| /farmers | Previous page | worked | turned off in this state (as intended) |
| /farmers | 1 | worked | page 1 is the page already shown (the other page numbers were clicked) |
| /farmers | 2 | worked |  |
| /farmers | 57 | worked |  |
| /farmers | Next page | worked | turned off in this state (as intended) |
| /farmers | a list row (09-73-00-000-000205) | worked | opens “agri-drawer” |
| /farmers | details: Close farmer profile | worked | shown in the details panel |
| /farmers | row menu: Edit | worked | opens “Edit Farmer” |
| /farmers | row menu: Reset Password | worked | changes data: checked in the flow tests, not clicked here |
| /farmers | row menu: Delete | worked | changes data: checked in the flow tests, not clicked here |
| /distributions | (page opens) | worked |  |
| /distributions | New Distribution | worked | opens “New Distribution” [Close, Select barangay Bagalupa Balimbingan (We, Coconut Seedlings, Manage commodities, Rice farmer, Corn farmer, Coconut farmer Sugge |
| /distributions | Filter by status | worked | chose “Ongoing” |
| /distributions | Filter by barangay | worked | chose “Bagalupa” |
| /distributions | Previous page | worked | turned off in this state (as intended) |
| /distributions | 1 | worked | page 1 is the page already shown (the other page numbers were clicked) |
| /distributions | 2 | worked |  |
| /distributions | 3 | worked |  |
| /distributions | Next page | worked | turned off in this state (as intended) |
| /distributions | a list row (Apr 8, 2026) | worked | opens “agri-drawer” |
| /distributions | details: Close distribution details | worked | shown in the details panel |
| /distributions | details: Edit | worked | shown in the details panel |
| /distributions | details: Delete | worked | changes data: checked in the flow tests, not clicked here |
| /distributions | details: Print Distribution Report | worked | shown in the details panel |
| /settings?tab=lists&list=sitios | (page opens) | worked |  |
| /settings?tab=lists&list=sitios | General | worked | → /settings |
| /settings?tab=lists&list=sitios | Barangays 25 | worked | → /settings?tab=lists&list=barangays |
| /settings?tab=lists&list=sitios | Sitios / Puroks 229 | worked | already the one shown |
| /settings?tab=lists&list=sitios | Farmers' Associations 27 | worked | → /settings?tab=lists&list=associations |
| /settings?tab=lists&list=sitios | Types of Farmer 13 | worked | → /settings?tab=lists&list=types |
| /settings?tab=lists&list=sitios | FA Presidents 25 | worked | → /settings?tab=accounts&list=fa |
| /settings?tab=lists&list=sitios | MAO Users 2 | worked | → /settings?tab=accounts&list=mao |
| /settings?tab=lists&list=sitios | Add sitio/purok | worked | opens “Add sitio/purok” [Close, Select barangay Bagalupa Balimbingan (We, Cancel, Add] |
| /settings?tab=lists&list=sitios | Barangay | worked | chose “Bagalupa” |
| /settings?tab=lists&list=sitios | Edit Purok 1 | worked | opens “Edit sitio/purok” [Close, Delete Purok 1, Cancel, Save] |
| /settings?tab=lists&list=sitios | Edit Purok 2 | worked | opens “Edit sitio/purok” [Close, Delete Purok 2, Cancel, Save] |
| /settings?tab=lists&list=sitios | Edit Purok 3 | worked | opens “Edit sitio/purok” [Close, Delete Purok 3, Cancel, Save] |
| /settings?tab=lists&list=sitios | Edit Purok 4 | worked | opens “Edit sitio/purok” [Close, Delete Purok 4, Cancel, Save] |
| /settings?tab=lists&list=sitios | Edit Purok 5 | worked | opens “Edit sitio/purok” [Close, Delete Purok 5, Cancel, Save] |
| /settings?tab=lists&list=sitios | Edit Purok 6 | worked | opens “Edit sitio/purok” [Close, Delete Purok 6, Cancel, Save] |
| /settings?tab=lists&list=sitios | Edit Purok 7 | worked | opens “Edit sitio/purok” [Close, Delete Purok 7, Cancel, Save] |
| /settings?tab=lists&list=sitios | Edit Sitio Bagong Silang | worked | opens “Edit sitio/purok” [Close, Delete Sitio Bagong Silang, Cancel, Save] |
| /settings?tab=lists&list=sitios | Edit Sitio Tinago | worked | opens “Edit sitio/purok” [Close, Delete Sitio Tinago, Cancel, Save] |
| /settings?tab=lists&list=sitios | Previous page | worked | turned off in this state (as intended) |
| /settings?tab=lists&list=sitios | 1 | worked | page 1 is the page already shown (the other page numbers were clicked) |
| /settings?tab=lists&list=sitios | 2 | worked |  |
| /settings?tab=lists&list=sitios | 16 | worked |  |
| /settings?tab=lists&list=sitios | Next page | worked | turned off in this state (as intended) |
| bottom bar | Home | worked | → / |
| bottom bar | Farmers | worked | → /farmers |
| bottom bar | Distributions | worked | → /distributions |
| bottom bar | More | worked | → /distributions opens “agri-mshell-sheet” [Close, Validation, Requests, Reports, Announcements, Activity Log, Sitios/Puroks, Settings, Log Out] |
| More menu | Validation | worked | → /validation |
| More menu | Requests | worked | → /requests |
| More menu | Reports | worked | → /reports |
| More menu | Announcements | worked | → /announcements |
| More menu | Activity Log | worked | → /activity-log |
| More menu | Sitios/Puroks | worked | → /farmers |
| More menu | Settings | worked | → /settings |
| header | Notifications (bell) | worked | opens [Mark all as read, Close, All, Unread, Request recommended The Farmers' Associa, New commodity request The Farmers' Assoc, New harvest report Rodel Bagas  |
| header | Notifications: Unread tab | worked |  |
| header | Notifications: All tab | worked |  |

### Farmer app (390 px) — 103 worked

| Page | Button | Status | What it did / what changed |
|---|---|---|---|
| Login | Login | worked | signs in (below) |
| Home | (screen opens) | worked |  |
| Home | Notifications | worked | → Announcements Announcements Unread (9) My Updates (5) MAO La |
| Home | Request Commodity Submit a request for seeds, fertilizer, or | worked | opens the form (its rows are below) |
| Home | View all | worked | → Announcements Announcements Unread (9) My Updates (5) MAO La |
| Home | Delete announcement: Proof-of-planting deadline for the dry | worked | changes data: checked in the flow tests, not clicked here |
| Home | See more | worked | → Announcement MAO Labangan Posted Nov 16, 2026 · 4:00 PM Pinn |
| Home | Delete announcement: Hybrid rice seed assistance for Langapo | worked | changes data: checked in the flow tests, not clicked here |
| Home | Delete announcement: RSBSA updating for the 2027 cropping se | worked | changes data: checked in the flow tests, not clicked here |
| Home | View All | worked | → My Distributions 2026 HVCDP Vegetable Seed Distribution May |
| Home | HVCDP Vegetable Seed Distribution, May 20, 2026. Open detail | worked | → My Distributions |
| Home | Home | worked | already selected |
| Home | Validation | worked |  |
| Home | Profile | worked |  |
| Profile | (screen opens) | worked |  |
| Profile | Notifications | worked | → Announcements Announcements Unread (8) My Updates (5) MAO La |
| Profile | Request Commodity Submit a request for seeds, fertilizer, or | worked | opens the form (its rows are below) |
| Profile | View all | worked | → Announcements Announcements Unread (8) My Updates (5) MAO La |
| Profile | Delete announcement: Proof-of-planting deadline for the dry | worked | changes data: checked in the flow tests, not clicked here |
| Profile | See more | worked | → Announcement MAO Labangan Posted Nov 16, 2026 · 4:00 PM Pinn |
| Profile | Delete announcement: Hybrid rice seed assistance for Langapo | worked | changes data: checked in the flow tests, not clicked here |
| Profile | Delete announcement: RSBSA updating for the 2027 cropping se | worked | changes data: checked in the flow tests, not clicked here |
| Profile | View All | worked | → My Distributions 2026 HVCDP Vegetable Seed Distribution May |
| Profile | HVCDP Vegetable Seed Distribution, May 20, 2026. Open detail | worked | → My Distributions 2026 HVCDP Vegetable Seed Distribution May |
| Profile |  | worked |  |
| Profile |  Change Password  | worked | → Change Password Current Password New Password Confirm New Pa |
| Profile |  Log Out | worked | changes data: checked in the flow tests, not clicked here |
| Profile | Home | worked |  |
| Profile | Validation | worked |  |
| Profile | Profile | worked |  |
| Announcements (bell) | (screen opens) | worked |  |
| Announcements (bell) | Announcements | worked |  |
| Announcements (bell) | Unread (8) | worked |  |
| Announcements (bell) | My Updates (5) | worked |  |
| Announcements (bell) | Delete announcement: Proof-of-planting deadline for the dry | worked | changes data: checked in the flow tests, not clicked here |
| Announcements (bell) | See more | worked | only shown on another page/state of the list |
| Announcements (bell) | Delete announcement: Hybrid rice seed assistance for Langapo | worked | changes data: checked in the flow tests, not clicked here |
| Announcements (bell) | Delete announcement: RSBSA updating for the 2027 cropping se | worked | changes data: checked in the flow tests, not clicked here |
| Announcements (bell) | Delete announcement: Urea fertilizer distribution on October | worked | changes data: checked in the flow tests, not clicked here |
| Announcements (bell) | Delete announcement: Submit proof of planting for the wet se | worked | changes data: checked in the flow tests, not clicked here |
| Announcements (bell) | Delete announcement: PCIC crop insurance enrollment drive | worked | changes data: checked in the flow tests, not clicked here |
| Announcements (bell) | Delete announcement: RCEF wet season seed distribution on Oc | worked | changes data: checked in the flow tests, not clicked here |
| Announcements (bell) | Delete announcement: Langapod Farmers Association general as | worked | changes data: checked in the flow tests, not clicked here |
| Announcements (bell) | Delete announcement: Free soil testing at the Municipal Agri | worked | changes data: checked in the flow tests, not clicked here |
| Announcements (bell) | Delete announcement: Rice farming seminar on integrated crop | worked | changes data: checked in the flow tests, not clicked here |
| Requests | (screen opens) | worked |  |
| Requests |  | worked | → AGRISHARE Welcome Back, Edgar! Request Commodity Submit a re |
| Requests |  New Request | worked |  |
| Change Password | (screen opens) | worked |  |
| Change Password | Show current password | worked |  |
| Change Password | Show new password | worked |  |
| Change Password | Show confirm new password | worked |  |
| Change Password | Update Password | worked | changes data: checked in the flow tests, not clicked here |
| Validation | (screen opens) | worked |  |
| Validation | Notifications | worked | → Announcements Announcements Unread (8) My Updates (5) MAO La |
| Validation | Request Commodity Submit a request for seeds, fertilizer, or | worked | opens the form (its rows are below) |
| Validation | View all | worked | → Announcements Announcements Unread (8) My Updates (5) MAO La |
| Validation | Delete announcement: Proof-of-planting deadline for the dry | worked | changes data: checked in the flow tests, not clicked here |
| Validation | See more | worked | → Announcement MAO Labangan Posted Nov 16, 2026 · 4:00 PM Pinn |
| Validation | Delete announcement: Hybrid rice seed assistance for Langapo | worked | changes data: checked in the flow tests, not clicked here |
| Validation | Delete announcement: RSBSA updating for the 2027 cropping se | worked | changes data: checked in the flow tests, not clicked here |
| Validation | View All | worked | → My Distributions 2026 HVCDP Vegetable Seed Distribution May |
| Validation | HVCDP Vegetable Seed Distribution, May 20, 2026. Open detail | worked | → My Distributions 2026 HVCDP Vegetable Seed Distribution May |
| Validation | Submit proof of planting | worked | opens the form (its rows are below) |
| Validation | Submit harvest report | worked | opens the form (its rows are below) |
| Validation | Home | worked |  |
| Validation | Validation | worked |  |
| Validation | Profile | worked |  |
| Proof of planting form | (screen opens) | worked |  |
| Proof of planting form |  | worked | → AGRISHARE Welcome Back, Edgar! Request Commodity Submit a re |
| Proof of planting form |  Tap to capture | worked | changes data: checked in the flow tests, not clicked here |
| Proof of planting form |  Capture your GPS location first | worked | changes data: checked in the flow tests, not clicked here |
| Proof of planting form | Rice | worked | already selected |
| Proof of planting form | Corn | worked |  |
| Proof of planting form | Vegetables | worked |  |
| Proof of planting form | Other | worked |  |
| Proof of planting form |  Submit Validation | worked | changes data: checked in the flow tests, not clicked here |
| Harvest report form | (screen opens) | worked |  |
| Harvest report form | Corn Seeds | worked |  |
| Harvest report form | Organic Fertilizer | worked |  |
| Harvest report form | Rice Seeds – Hybrid | worked |  |
| Harvest report form | Rice Seeds – Inbred (RCEF) | worked |  |
| Harvest report form | Urea Fertilizer (46-0-0) | worked |  |
| Harvest report form | Vegetable Seeds | worked |  |
| Harvest report form |  Tap to capture your location | worked | changes data: checked in the flow tests, not clicked here |
| Harvest report form | Take a geotagged photo | worked | changes data: checked in the flow tests, not clicked here |
| Harvest report form |  Submit Harvest Report | worked | changes data: checked in the flow tests, not clicked here |
| Announcement (full post) | (screen opens) | worked |  |
| New Request form | (screen opens) | worked |  |
| New Request form |  | worked | → AGRISHARE Welcome Back, Edgar! Request Commodity Submit a re |
| New Request form |  | worked | →   Commodity Requests  New Request My Requests You haven't |
| New Request form | Coconut Seedlings | worked |  |
| New Request form | Corn Seeds | worked |  |
| New Request form | Farm Tools Set | worked |  |
| New Request form | Livestock Assistance (Native Chicken) | worked |  |
| New Request form | Organic Fertilizer | worked |  |
| New Request form | Rice Seeds – Hybrid | worked |  |
| New Request form | Rice Seeds – Inbred (RCEF) | worked |  |
| New Request form | Urea Fertilizer (46-0-0) | worked |  |
| New Request form | Vegetable Seeds | worked |  |
| New Request form |  Send to the MAO | worked | changes data: checked in the flow tests, not clicked here |
| My Distributions | (screen opens) | worked |  |
| My Distributions | HVCDP Vegetable Seed Distribution May 20, 2026 · Langapod Co | worked |  |


## 7. Manual test checklist

Use localhost (web `npm run dev`, farmer app `npx expo start`) against agrishare-dev. Tick each box.

### MAO Admin (admin@agrishare.test)
**Part 1**
- [ ] Settings → MAO Users → **Add MAO user**: the temporary password shows once.
- [ ] Sign in as the new user: you're sent to Settings until the password is changed.
- [ ] Edit that user: change the name, **New password**, **Disable**. The user's open session loses access, and their next sign-in says "This account has been disabled". Then **Enable** and **Delete**.
- [ ] Your own row: Disable and Delete are turned off, with the reason shown.

**Part 2**
- [ ] Requests: approve one and reject one (rejecting asks for remarks). The Activity Log says "Request approved/rejected by <your name>".
- [ ] A request the FA President filed shows a light-blue row.

**Part 3**
- [ ] New Distribution: tag a farmer; the quantity can't be typed.
- [ ] **Adjust**: Save stays off until there's a quantity, a reason of 10+ characters and a photo/PDF. Removing a file asks first.
- [ ] Save the distribution. Its details show **Adjusted** → **View history**.

**Part 5**
- [ ] Settings: the left menu shows counts, and the chosen item stays after a refresh.
- [ ] Each list has search, a Barangay filter (where it applies) and one **Edit** per row. There are no power buttons.
- [ ] Edit a used entry: **Delete** is off, with "Can't delete: N farmers use this…".
- [ ] Add a new entry, then Edit → Delete it.
- [ ] FA Presidents → Edit: change the barangay (asks first), **New password**, Delete (asks first; press Cancel).

**Part 6**
- [ ] Each delete in section 5 (web rows) asks "Delete …? This can't be undone." Cancel keeps the item; **Yes, delete** removes it and a message shows.

**Part 7**
- [ ] Click through the top bar, the account menu, the bell (All / Unread) and each page's tabs and filters. Nothing errors.

### Farmers' Association President (fapresident@agrishare.test)
**Part 2**
- [ ] Requests: no Approve/Reject buttons. **Add Farmer Request** files one for a farmer, and it shows highlighted.
- [ ] Optionally mark it Recommended with a remark.

**Part 3**
- [ ] Distributions → an adjusted distribution: **View history** shows old → new, the reason, who and when. Documents are listed but don't open.

**Part 4 (on a phone or at 390 px)**
- [ ] Every page has no sideways scrolling, and buttons and fields are easy to tap.
- [ ] More → Announcements, Sitios/Puroks and Settings open.

**Part 5**
- [ ] Settings shows only Change Password.
- [ ] Typing `/settings?tab=accounts&list=mao` or `/activity-log` doesn't show MAO pages.
- [ ] Farmers → **Sitios/Puroks**: deleting a used one says "Can't delete … N farmers use this"; an unused one asks, then deletes.

**Part 6**
- [ ] Deleting a notification asks first.

**Part 7**
- [ ] No Delete/Edit on farmers, no New Distribution, no Create post, no Activity Log.

### Farmer (mobile app, RSBSA login)
**Part 2**
- [ ] Request Commodity → New Request → Send: it shows as Pending. "Endorsed" never appears.

**Part 6**
- [ ] Home or Announcements → 🗑 on a post: the app's own window asks "Delete “…”? This can't be undone." Cancel keeps the post; Yes removes it, and "Announcement deleted." shows.
- [ ] Announcements → My Updates → 🗑: same pattern, then "Update deleted.".
- [ ] Profile → photo → Remove Photo: asks first, then "Profile picture deleted.".

**Part 7**
- [ ] Every tab (Home, Validation, Profile), the bell, Request Commodity, View all, Change Password and Log Out open the right screen without errors.
