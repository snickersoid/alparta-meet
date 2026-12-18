# ALPARTA Meet - API contract (v1.2)

The frontend (`frontend/`) and infrastructure (`infra/`) work strictly according to this file. Contract changes are made only by editing this file (changelog at the bottom).

## Running and addresses
- Service: Node 20 + Fastify + SQLite (`better-sqlite3`), database `data/meet.db` (override with `DB_PATH`).
- **Default port: 127.0.0.1:3471** (`PORT`, `HOST`). The service listens on localhost only; it is exposed through nginx.
- All API paths are prefixed with `/api`. nginx proxies `/api/` -> `http://127.0.0.1:3471/api/` (with X-Forwarded-For / X-Real-IP headers). The frontend (`frontend/`) is served by nginx; SPA routes (including `/b/<token>`, the booking management page) are resolved by the frontend, so nginx must return index.html for unknown paths outside `/api/`.
- Format: JSON UTF-8. Times in the API are ISO 8601 UTC (`2026-12-03T07:00:00.000Z`). The client display time zone is passed as the `tz` parameter (IANA, e.g. `Europe/Moscow`); default `Europe/Moscow`.
- Errors: HTTP 4xx/5xx, body `{"error":"code","message":"human-readable text"}` (message text is in Russian). Codes: `bad_request`, `unauthorized`, `forbidden`, `not_found`, `slot_taken` (409), `too_soon`, `too_far`, `rate_limited` (429), `already_cancelled`, `spam`.
- CORS: allowed origins are `https://alparta.ru`, `https://www.alparta.ru` and the service domain (`PUBLIC_ORIGIN` in `.env`). Public endpoints work from these origins without cookies.
- Cabinet authorization: `Authorization: Bearer <token>` (token from `/api/auth/login`, valid for 30 days).

## Meeting team (v1.2)
Event type `mode`: `any` (any free member of the pool), `staff` (a specific member), **`team`** (participant rule).
Rule: `rule.groups = [{ name, min, staff_ids:[...] }]` - at least `min` free members are needed from each group. A slot is visible to the client only if ALL groups are satisfied (each member's schedule, exceptions, buffer, min_notice and existing meetings are taken into account). On booking exactly `min` participants are assigned from each group (the least loaded; on a tie, the one who has gone longest without a meeting). A meeting occupies time for every participant; nobody is double-booked (table `booking_participants` + UNIQUE(staff_id,start_ts) among active rows). Managers are added in the admin panel (Event types -> Edit -> groups) without code changes.
A booking has the fields `participants:[{id,name,position,photo_url,group}]` and `hosts` (a string such as "Alice and Bob"); `staff` = the first participant (primary), kept for compatibility. In `/event-types` and the admin panel a team type contains `rule.groups[{name,min,staff[...]}]` (the admin panel also has `staff_ids`); `staff` = union of participants.
Admin: `POST/PUT /api/admin/event-types` accepts `mode:"team"` and `rule:{groups:[{name,staff_ids,min}]}` (full replacement of groups; 400 if min exceeds the number of group members). `staff_ids` is ignored for team.
Cabinet: `/staff/:id/bookings`, the `?staff=` filter and cancel/reschedule permissions depend on participation (a participant sees and can cancel the meeting). Cancellation frees everyone; rescheduling re-selects the team (preferring the previous participants if free). Notifications and reminders (24 h / 1 h) go to all participants; the text, email and .ics contain "Hosts: ...".
Tests: `node test/smoke-team.js`; the `x-smoke-key` header (`SMOKE_KEY` from .env) bypasses the rate limit for tests only.

## Public endpoints

### GET /api/config
```
{ "brand":"ALPARTA", "title":"Book a call", "default_tz":"Europe/Moscow",
  "horizon_days":14, "min_notice_hours":4, "public_origin":"https://...",
  "contacts":{"meeting_url":"https://telemost.yandex.ru/j/ID","telegram":"@handle","telegram_url":"https://t.me/handle","email":"contact@example.com"} }
```

### GET /api/event-types
List of active event types:
```
[{ "id":1, "slug":"intro-30", "title":"...", "description":"...",
   "duration_min":30, "mode":"any|staff", "staff":[{"id":2,"name":"...","position":"...","photo_url":"..."}] }]
```
`mode:"any"` - any free member of the `staff` pool; `mode:"staff"` - a specific member (one entry in `staff`).

### GET /api/slots?type=<id|slug>&from=YYYY-MM-DD&to=YYYY-MM-DD&tz=Europe/Moscow[&staff=<id>]
Free slots. `from`/`to` are dates in the `tz` time zone (inclusive; nothing beyond the horizon is returned). Response:
```
{ "type":{...}, "tz":"Europe/Moscow",
  "days":[ { "date":"2026-12-03", "slots":[ {"start":"2026-12-03T07:00:00.000Z","end":"2026-12-03T07:30:00.000Z","local":"10:00"} ] } ] }
```
For `mode:"any"` there is one slot per time (the staff member is hidden); `?staff=` selects a specific member. Days without slots are present with an empty array.

### POST /api/bookings
Body:
```
{ "type":"intro-30", "start":"2026-12-03T07:00:00.000Z", "tz":"Europe/Moscow",
  "name":"John", "phone":"+79991234567", "email":"a@b.ru"?, "company":"site/company"?,
  "comment":"..."?, "staff":<id>?, "source":"site|widget|manager"?,
  "utm":{"utm_source":"...","utm_medium":"...","utm_campaign":"...","ref":"..."}?,
  "hp":"" }          // honeypot: hidden form field name="hp", must be empty
```
Success 201:
```
{ "booking":{ "id":15, "status":"confirmed", "start":"...Z", "end":"...Z", "tz":"Europe/Moscow",
   "type":{"id":1,"title":"...","duration_min":30}, "staff":{"id":2,"name":"...","position":"...","photo_url":"..."},
   "client":{"name":"...","phone":"...","email":"...","company":"...","comment":"..."},
   "meeting_url":"https://telemost.yandex.ru/j/...",
   "contacts":{"meeting_url":"...","telegram":"@handle","telegram_url":"https://t.me/handle","email":"..."},  // show on the confirmation screen
   "token":"<manage_token>",
   "urls":{ "manage":"<PUBLIC_ORIGIN>/b/<token>", "ics":"<PUBLIC_ORIGIN>/api/bookings/<token>/ics" } } }
```
Errors: 409 `slot_taken` (the slot was just taken - the frontend re-requests slots), 400 `too_soon`/`too_far`, 429 `rate_limited`, 400 `spam`. The phone number is normalized (Russia: `+7XXXXXXXXXX`).

### GET /api/bookings/:token
`{ "booking":{...as above}, "can_cancel":true, "can_reschedule":true }`. 404 for an invalid token.

### POST /api/bookings/:token/cancel
Body `{"reason":"..."?}` -> `{booking}` (status `cancelled`). The slot is released.
### POST /api/bookings/:token/reschedule
Body `{"start":"...Z","tz":"..."}` -> `{booking}` (same token; the same staff member if free, otherwise per the type rule). 409 `slot_taken`.
### GET /api/bookings/:token/ics
`text/calendar` (RFC 5545, UID `booking-<id>@alparta.ru`).

## Authentication
- `POST /api/auth/login` `{"login","password"}` -> `{"token","user":{id,login,name,role:"admin|staff",staff_id}}` (401 on error; rate-limited).
- `POST /api/auth/logout` -> `{ok:true}`
- `GET /api/me` -> `{user, staff:{...}|null}`
- `POST /api/me/password` `{"old","new"}` -> `{ok:true}` (minimum 8 characters)

## Staff cabinet (role staff or admin)
`/api/staff/me/...` = the current staff member; an admin can use `/api/staff/:id/...`.
- `GET/PUT /api/staff/me/availability`
```
{ "weekly": { "1":[{"from":"10:00","to":"13:00"},{"from":"14:00","to":"18:00"}], "2":[...], ... "7":[] },
  "tz":"Europe/Moscow", "buffer_min":10, "min_notice_hours":4 }
```
  1=Mon ... 7=Sun, local time in the staff member's `tz`. PUT takes the same object (full replacement of `weekly`; the rest is optional).
- `GET/PUT /api/staff/me/exceptions`: `[{"date":"2026-12-31","type":"off"}, {"date":"2026-12-28","type":"extra","from":"12:00","to":"16:00","replace":false}]` - PUT is a full replacement. `off` is a day off; `extra` adds a window to the day template (or replaces it when `replace:true`).
- `GET /api/staff/me/bookings?from=&to=&status=` -> `{bookings:[...]}` (with client contacts).
- `POST /api/staff/bookings` - manual booking by a manager. Body as in POST /api/bookings + `staff` (required for admin; for staff it is themselves), `skip_checks:true` (ignore min_notice/horizon), `source:"manager"`. The response is the same as for a public booking.
- `POST /api/staff/bookings/:id/cancel`, `POST /api/staff/bookings/:id/reschedule` `{start}` - by numeric id (staff: own only, admin: any).
- `PUT /api/staff/me/profile` `{name?, position?, photo_url?, telegram_chat_id?, email?, meeting_url?}`

## Admin (admin only)
- `GET/POST /api/admin/staff`, `GET/PUT/DELETE /api/admin/staff/:id` (DELETE = deactivation `active=false`, data is kept). Fields: `name, position, photo_url, telegram_chat_id, email, meeting_url (null = shared), active, tz`. On POST a `login` may be supplied, otherwise one is generated. The POST response contains `credentials:{login,password}` (the password is shown once). `POST /api/admin/staff/:id/reset-password` -> new `credentials`.
- `GET/POST /api/admin/event-types`, `GET/PUT/DELETE /api/admin/event-types/:id` (DELETE = deactivation). Fields: `slug, title, description, duration_min, mode ("any"|"staff"|"team"), staff_ids:[...], active, sort`.
- `GET/PUT /api/admin/settings`: `{ "telemost_url":"https://telemost.yandex.ru/j/ID" (alias shared_meeting_url), "contact_telegram":"@handle", "contact_email":"contact@example.com", "default_tz":"Europe/Moscow", "horizon_days":14, "min_notice_hours":4, "owner_chat_id":"0", "notify_owner":true, "reminders":true }`.
- `GET /api/admin/bookings?from=&to=&staff=&status=&q=` -> `{bookings:[...], total}`; `POST /api/admin/bookings` = same as `/api/staff/bookings`.
- `GET /api/admin/stats` -> `{ upcoming, today, week, cancelled_week, by_staff:[...] }`.

## Rules
- No double booking: a transaction + UNIQUE on (staff_id, start) among active bookings. A staff member's busy time = their bookings + buffer.
- "Any free member": the member with the fewest future bookings is chosen (on a tie, the one who has gone longest without a meeting).
- Video call link: `staff.meeting_url` if set, otherwise `settings.telemost_url`.
- Notifications: Telegram to staff and owner (create/cancel/reschedule), reminders to staff 24 h and 1 h before. Client email goes through a hook (enabled by the `SMTP_*` variables, see `.env.example`).
- Anti-spam: per-IP rate limit (booking 5 per 10 min, login 10 per 10 min), honeypot `hp`, phone validation.
- First run: if there are no users, an `admin` user is created and its generated credentials are written to `ADMIN_FILE` (default `data/admin-credentials.txt`, mode 0600).

## Changelog
- v1: first version; port 3471.
- v1.1: shared video call link = settings.telemost_url; `contacts` block in /config and in bookings; settings contact_telegram, contact_email. CORS is served by nginx (disabled in the app, APP_CORS=0); `GET /api/health`.
- v1.2: meeting team (mode team, group rules, booking participants, booking_participants), fields participants/hosts, notifications to all participants. DB migration (back up data/meet.db first).
