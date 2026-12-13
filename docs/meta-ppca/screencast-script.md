# Screencast script – Page Public Content Access

Meta's rules (App Review submission walkthrough): record at 1080p or better; narrow the monitor to width ≤ 1440; use the mouse, big cursor; **no audio needed** (reviewers do not listen); use English UI/captions; **one recording per permission/feature**; record only what is needed; show the app actually using the requested feature. Tip from Meta's guide: add captions/tool-tips when something is not self-explanatory. Keep the video publicly viewable by the reviewers (link or upload in the form).

**Specific problem to address:** our app is a backend job with no end-user UI and no Facebook Login. PPCA is a *feature* (not a user-granted permission), so there is no consent screen to show. The recording therefore shows (1) the app and its configuration in the dashboard, (2) the actual Graph API call to a public Page feed, (3) the processing of the result and (4) the human-visible output. Add a caption at the start explaining this in one sentence.

Length target: 3–5 minutes. Use text overlays (captions) at each step.

## Preparation (before recording)
1. Use a public Page for the demo. Before approval you may only read Pages whose admin has a role on the app – use the owner's own Page "Kaszubski Radar" for the first demonstration, and **a second public Page** only if PPCA is already active (not at first submission).
2. Make sure the API call is made within 30 days before the submission.
3. Hide the access token: show it only as masked text. Never show App Secret or tokens on screen. Use a throw-away terminal profile with the token in an environment variable.
4. Prepare the privacy policy and data deletion pages in the browser tabs.

## Steps to record
1. **Title card (caption):** "Kaszubski Radar BOT – non-commercial calendar of Kashubian cultural events. Backend app, no end-user login. Requested feature: Page Public Content Access."
2. **App Dashboard:** open the app "Kaszubski Radar BOT". Show *Settings → Basic*: app name, icon, Privacy Policy URL, Data Deletion URL / instructions, verified business connected (*Verification* section).
3. **App Review → Permissions and Features:** show that only "Page Public Content Access" is being requested.
4. **Public Page in the browser (logged out or normal view):** open a public Facebook Page that announces Kashubian events and scroll to one post announcing a future event. Caption: "Organisers announce events as normal public posts."
5. **The API call:** in a terminal (or Graph API Explorer) run the exact call the app makes: `GET https://graph.facebook.com/v27.0/{page-id}/feed?fields=id,message,created_time,permalink_url,is_published&limit=25` with the token masked. Show the JSON response containing the same post (id, message, created_time, permalink_url). Caption: "Only public post text, date and link are read. No comments, no user data."
6. **The app code path:** show the pipeline module (`pipeline/lib/fb-pages.js`) briefly with the fields constant and the flag `FB_PAGES_ENABLED`; show `sources/fb_pages.json` listing the curated Pages. Caption: "Curated list of public Pages. No private profiles, groups or Facebook Events."
7. **Run the collection step** (workflow "daily", mode collect, dry run – or the same command locally) for this Page. Show the log line "Grok: N events" for the Page source (the post text is turned into structured event facts).
8. **Verification result:** show the daily report (`raport-YYYY-MM-DD.md`) listing the extracted event with date, place and link to the original post, and its status (verified / needs review / rejected). Caption: "The date must be confirmed by a quotation from the post; unverified events are held back."
9. **Output:** show the resulting post on the Facebook Page "Kaszubski Radar": short summary, link to the organiser's original post, note about confirming details with the organiser. Caption: "We republish only a short summary with a link; no images or full texts of other Pages are copied."
10. **Privacy policy and data deletion:** open both URLs in the browser to show they are public and describe the app's use of Meta data and the deletion procedure.
11. **End card:** "Only the /feed endpoint of public Pages is used. No personal data of Facebook users is collected."

## Reviewer instructions (paste into the "App Verification / how to access the app" field)

"This is a back-end application with no public user interface and no Facebook Login for end users; it is operated by its owner only. It runs as a scheduled workflow, reads the /{page-id}/feed edge of a short, curated list of public Facebook Pages and extracts announcements of Kashubian cultural events. Because Page Public Content Access is a feature rather than a user-granted permission, there is no consent screen. The attached screen recording shows the complete flow: the Graph API call, the extraction and verification of event facts, and the resulting summary post on our own Page (https://www.facebook.com/profile.php?id=61597095029750). Privacy policy and data deletion instructions: (URLs – to be filled in). If you need a different way to test, please tell us in the review notes and we will provide it."
