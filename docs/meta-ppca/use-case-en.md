# Use case description – Page Public Content Access (PPCA)

App: **Kaszubski Radar BOT** (Meta app used by the Facebook Page "Kaszubski Radar").
Feature requested: **Page Public Content Access** only. No other permission or feature is requested.

## Text to paste into the "Usage description" field of the submission

Kaszubski Radar is a non-commercial community calendar of events related to Kashubian culture (the Kashubian language, music, folklore, museums, education and heritage) in the Pomeranian region of Poland. It is run by one person and publishes short informational posts on its own Facebook Page. It earns no revenue from advertising or from the data.

Why we need Page Public Content Access: many Kashubian organisations – local branches of the Kashubian-Pomeranian Association, community culture centres, folk bands and choirs – announce their events only as ordinary posts on their public Facebook Pages, and nowhere else. We cannot read those Pages with the permissions available for Pages we do not manage. Our app calls `GET /{page-id}/feed` (fields: id, message, created_time, permalink_url, is_published) for a short, manually curated list of public Pages, reads only the text and date of recent published posts, and looks for announcements of upcoming events.

How the data is used: the post text is passed to a text-extraction step that returns structured event facts (title, date, time, place, link to the original post). Each candidate event is then checked against the post text (the date must be confirmed by a quotation from the post), de-duplicated, and rated on whether it genuinely has a Kashubian element. Only verified events are republished, as a short summary with a link back to the organiser's original post and a note that the organiser should be contacted for ticket or detail confirmation. The operator reviews the daily report of candidate events before publication is enabled for a given source. We do not republish the full post text, photos or videos of other Pages.

What we do NOT do: we do not read comments or reactions, we do not collect, store or profile any personal data of Facebook users, we do not read private profiles, groups or Facebook Events, we do not use the data for advertising, we do not sell or share the data, and we do not contact anyone through Facebook. The only people whose names could appear are organisers or performers who are named by the Page itself in a public event announcement; we keep only the event facts needed for the calendar.

Why the app would be less useful without it: Kashubian events announced exclusively on Facebook Pages would be missing from the calendar, and the community would not learn about them.

Data handling: only public post text and metadata are processed; event facts are stored in an EU-hosted database; raw post text is not stored after extraction. Privacy policy and deletion instructions are linked in the app settings.

## Notes for the form (short answers)

* **Is the app used by anyone other than its owner?** No. It runs as a back-end job (scheduled GitHub Actions workflow). There is no public user interface and no Facebook Login for end users.
* **Allowed usage match:** "Analyze and/or display posts … on Pages" – we analyse public Page posts to extract event announcements and display the resulting event summaries (with link to the original post) on our own Page.
* **Endpoints used:** `/{page-id}/feed` only.
* **Data retention:** event facts kept until the event has passed and for statistics for up to 12 months (see privacy policy draft; adjust before publishing).
* **Contact:** (to be filled by the owner)

## Facts to keep consistent across the form, the screencast and the privacy policy

| Item | Value |
|---|---|
| Purpose | Non-commercial calendar of Kashubian cultural events |
| Data read | Public post text, created time, permalink of Pages' published posts |
| Data NOT read | Comments, reactions, private profiles, groups, Facebook Events, messages |
| Personal data of Facebook users | None collected |
| Recipients | Text-extraction service (xAI API) as processor; EU database (Supabase) as processor; GitHub Actions as runner |
| Human review | Every event is verified automatically against the post text; owner can inspect the daily report |
| Republication | Short summary + link to original post; no copying of images or full text |
