# TakTorng — Master Test Plan

Last updated: 2027-01-02 (after commit `d66f66c`)

This document is the single reference for how TakTorng is verified: environments, safety rules, test levels, domain-by-domain test suites, execution cadence, release gates, and current coverage status.

---

## 1. Purpose & scope

Verify the whole product end-to-end:

- Authentication & account flows
- Feed, post media, comments, reposts, search
- Social graph & profiles
- Notifications
- Direct and group chat
- End-to-end encryption (Phase 1: 1:1 direct chat text)
- Presence / last seen
- Web Push & PWA
- Cross-cutting UX, accessibility, and design rules
- Security, RLS, and data integrity
- Performance, reliability, and deployment/migration discipline

Out of scope for automated browser tests:

- Real closed-app push delivery on physical iOS/Android devices
- Real SMTP delivery to arbitrary recipients
- Full screen-reader audits on real assistive technology

These are covered by the manual/device checklist in section 5.

---

## 2. Environments & data

### Local production

```bash
npm run typecheck
npm run build
npm run start -- -p 3100
```

Health gate: `GET http://localhost:3100/login` must return `200` before running any E2E suite.

### Live

- App: `https://tak-torng.vercel.app`
- Supabase project: `hjfophaneotndhcubuag`
- Because the local network intermittently times out/resets to Supabase/Vercel, Chromium probes use:

```text
--host-resolver-rules=MAP tak-torng.vercel.app 64.29.17.3, MAP hjfophaneotndhcubuag.supabase.co 172.64.149.246
```

### Mock backend

Playwright route mocking is used for deterministic UI/edge-state coverage (loading, errors, empty states, presence mocks, alert queue timers). Mock suites live outside the repository under the temp E2E folder.

### Test identities & fixtures

- Identity A: `b1ntjnd`, id `f373d1e4-1183-408a-8534-aab41156aa09`
- Identity B: `tkmjnw3`, id `d23c5c9e-1372-4093-a5b9-224128cac2db`
- Password: stored in the out-of-repo `b1-users.json` (test-only)
- Test DM conversation: `fd8d02d3-1711-49f1-a25d-15374d809483`
- Throwaway groups are prefixed `QA ` (or `H2 QA `) and drained by having every member leave.

### Safety rules

- **Never touch the real user `brosivy84` (`664c9e47-3f42-483f-a635-ad738ac0e9fc`).**
- **Never use or commit the Supabase service role key.**
- Run `reset_chat_devices` on A/B before and after E2EE runs so runs start and end clean.
- Clean up test posts, storage objects, messages, and groups after runs.
- Soft-deleted chat tombstones and membership rows remain by design (clients cannot hard-delete).
- Never commit VAPID private keys or push dispatch secrets; they live only in Vercel env vars.
- Schema changes require manual application in the Supabase SQL Editor and live confirmation before pushing dependent code.

---

## 3. Entry / exit criteria

### Entry

- `npm run typecheck` and `npm run build` pass.
- Any new migration is applied live and probe-confirmed (structure, grants, RLS, RPCs, triggers).
- Local production server is healthy.
- Required env vars are present (Supabase URL/anon key, push dispatch secret, VAPID keys).

### Exit (release gate)

- All P0/P1 suites green on local production and against production where applicable.
- Live migration/security probes green for any schema/API change.
- Zero unexpected browser page errors or console CSP errors.
- Accessibility and mobile viewport spot-checks pass (320/360/390 px, reduced motion, keyboard).
- Known limitations documented in README / checkpoint.

---

## 4. Test levels

| Level | Description |
| --- | --- |
| L1 Unit (Node) | Crypto primitives (wrap/unwrap, envelope round-trip, tamper/AAD failure, backup wrap), service bootstrap/recovery/reset logic, encoding, push payload composition/validation, presence formatting. |
| L2 API/DB probes | Migration structure, RPC authorization, RLS (anon / authenticated / owner / non-owner), storage policies, trigger chains. |
| L3 UI E2E mocked | Deterministic flows, error/empty/loading states, edge cases, accessibility tree/keyboard, mocked timers/network. |
| L4 Integration E2E | Local production build + live Supabase in real Chrome: multi-context two-user realtime flows, encryption, presence, alerts, push route validation. |
| L5 Production smoke | Live deployment checks: headers, manifest, static assets, key copy/chunks present, critical API/DB behavior. |
| L6 Manual device checks | iOS Safari, Android Chrome, installed PWA/Home Screen push, real email flows, screen reader. |

---

## 5. Test suites by domain

### A. Authentication & account

- Signup validation, live username availability, duplicate email, password strength, confirm-password, legal links.
- Email confirmation link (fresh browser; reused/expired link shows inline error).
- Login success/failure (wrong password and unknown email show the same generic message); unconfirmed account message.
- Route protection redirects both directions; server-side auth check never trusts the raw cookie.
- Forgot password neutral response; recovery link same-browser and other-browser; reset-password validation, same-password rejection, auto-redirect; old password fails, new password works.
- Resend verification 60 s countdown; logout clears session and push subscription.
- Security headers, CSP, `noindex`, `/robots.txt`, session cookie flags (`Secure`, `SameSite=Lax`).

### B. Feed & posts

- Composer: text limits/counter (2000), empty blocked, up to 5 photos or 1 video, mixed-media rejection, inline type/size errors, remove previews, busy/error states, draft kept on failure.
- Feed rendering: newest-first, 20-row cursor pagination, end marker, skeleton/empty/error+retry, inline video, photo grid.
- Like toggle optimistic + rollback/toast; repost toggle + undo; quote repost create/duplicate-update/error keeps draft.
- Delete own post confirmation, storage cleanup, rollback on failure; `...` only on own posts.
- Comments: pushed post screen, oldest → newest, 500-char limit, optimistic add/delete + rollback, one-level reply threads, counts sync, delete cascade.
- Deep link `/p/[id]`: cold load, invalid/malformed/deleted → Post not found, signed-out redirect.
- Realtime "N new posts" pill: For You and Following scoping, no self-pill, merge without duplicates, scroll-to-top, unsubscribe on leave.
- Pull-to-refresh: arms at top, refetches `get_feed`, no trigger mid-scroll/in inputs, error toast + state reset.
- Swipe/tabs: For You ↔ Following touch swipe, ignored on controls/media/`data-no-swipe`, keyboard ArrowLeft/ArrowRight/Home/End, roving tabIndex, tablist/tabpanel ARIA, reduced-motion behavior.

### C. Media & storage

- Upload validation: avatar JPG/PNG/WebP ≤2 MB; post/chat photos/videos within limits; error copy; previews; cleanup of orphaned files.
- Private buckets with signed URLs; unauthorized direct object access denied.
- Photo viewer: open at index, swipe/arrows/keyboard, counter, Escape layering (viewer over post), reduced motion.
- Avatar cropper: drag/zoom/apply 512×512 JPEG, cancel, focus/keyboard.

### D. Social graph & profiles

- People directory: rows, You badge, optimistic follow, error/empty states.
- Public profile `/u/[username]`: follow/unfollow with count rollback, "Follows you", posts pagination, Followers/Following pushed lists, unknown-user state, back-stack behavior.
- Edit profile: name/bio validation and counters, avatar replace/remove with old file cleanup, cross-account propagation, failure rollback.
- Profile tabs: Posts, Reposts (reposter header + quote + embedded post, un-repost removes), pagination.
- Search: 300 ms debounce, stale-response guard, People suggested/search, Posts search + pagination, blank/empty/error states.

### E. Notifications

- Row types: like/comment/reply/follow/repost; unread tint/dot + screen-reader text; mark-all-read busy state; tap marks read and routes.
- Realtime new rows + unread badge; cross-tab read sync; pagination "Load older"; error/retry/empty states.
- Pull-to-refresh notifications + unread refresh; toast on failure.

### F. Direct & group chat (functional)

- New chat sheet: Direct search / `get_or_create_dm`; New group validation, multi-select count, `create_group_chat`.
- Chat list: flat rows, previews (`You:`, `Sender:`, media labels, empty states), unread count/tint/badge, keyset pagination, encrypted preview decrypt, presence labels, skeleton/error/empty states.
- Thread basics: newest at bottom, day dividers, bubble grouping, timezone hydration (UTC SSR → local), read receipts (1:1 cursor; group double-check), Enter sends / Shift+Enter newline, 4000-char cap, optimistic send with `client_id` idempotency, retry/error, load earlier, new-message pill, typing indicator (direct + group), URL linkification (`noopener noreferrer nofollow`) and literal HTML rendering.
- Media/location/voice: photo/video upload + caption + signed playback, full-screen viewer; voice record (<400 ms discard, 5 min / 10 MB auto-stop, playback progress), permission errors; location message + permission denied/timeout/unavailable.
- Replies/edit/delete: quote resolution and live update on edit, edit re-encrypt/replace, "edited" label, soft-delete tombstone, reply quote clearing, reaction chips add/toggle/aggregate/clear.
- Group info: owner rename/add/remove, non-owner read-only, leave + ownership transfer + last-member deletion, live redirect on removal/rename, member count in header.
- Chat alerts: off-thread in-app banner for 6 s, tap opens + marks read, queue while tab hidden, queue while active banner shown, requeue if tab hides, cap 6, visible same-thread suppression rules.
- Top-right Chat header entry on tab screens, unread badge, ≥44 px; notification bell remains adjacent; bottom nav has 4 tabs.

### G. E2EE

- **Crypto unit:** envelope encrypt/decrypt for multiple targets; tamper/AAD failure; wrong conversation/user/device fails; backup wrap/unwrap/recovery code parsing.
- **Enrollment:** first direct load auto-enrolls and saves backup; device row public-key constraints (`kty=EC`, `crv=P-256`, no `d`).
- **Sending/receiving:** ciphertext-only `messages.body` (`te2ee1.` prefix, `e2ee_version=1`); no plaintext in reply body/preview/push; realtime decrypt on peer; own other active devices decrypt; local preview decrypt; no encryption icons/banners in thread.
- **Edits:** re-encryption; reply quotes update; delete clears `e2ee_version` and body; stored row checks via REST.
- **Fresh context:** locked history, `needs_recovery`, blocked encrypted send with correct error copy, neutral locked UI (never raw ciphertext), recovery code restores history and allows sending.
- **Recovery code errors:** malformed/grouped input normalization, wrong code inline error, no device enrolled on invalid input.
- **Reset:** all old devices revoked, old recovery code rejected, old device sees revoked state and cannot send/decrypt new messages, new key works.
- **Toggle:** off sends plaintext, keeps key/history readable, re-enable encrypts again; per-user preference persistence.
- **Scope boundaries:** group chats stay plaintext with no E2EE label; feed/media/voice/location remain plaintext; push payloads generic.
- **Trust UI:** Encryption settings trust section copy matches keys verbatim (device lock, server sees scrambled text only, scope exclusions); toggle/recovery/reset sheets have loading/error/retry states.
- **Header status hook:** `data-e2ee-status` settles to `ready` / `needs_recovery` / `revoked` after full page loads (E2E synchronization hook).
- **DB probes:** RLS on `chat_devices` and `chat_key_backups`, backup owner-only, reset RPC, encrypted edit/delete validation.

### H. Presence / last seen

- App-wide heartbeat immediately and every 20 s while visible; stops/ignores when hidden; RPC returns server timestamp; monotonic upsert (`greatest`).
- Presence labels: Online (<65 s), then "Active Xm/Xh/Xd ago"; pluralization; locale/timezone sanity.
- Realtime `postgres_changes` delivers updates to another user without REST refetch; chat row / thread header / public profile presence; labels silently hidden when migration/table absent.
- RLS/grants: authenticated read only, direct insert/update 403, anon 401; `touch_user_presence` is `security definer` and derives caller from `auth.uid()`.

### I. Push & PWA

- Manifest/icons/metadata; service worker registration, scope, activation; `showNotification` waits for active worker; install/activate/push/click/rotation handlers; dedupe by messageId; safe payload fallbacks.
- Bell permission state machine: off → allow → busy → on+dot+toast; re-sync without re-prompting; denied explanation; already-granted auto-sync; logout DELETE subscription; unconfigured server error state.
- `/api/push/public-key` configured/no-store/public key only; subscriptions route 400/401/413 validation; dispatch 401 for missing/wrong Bearer, 400 malformed, 200 for valid no-subscription event.
- DB trigger chain → `pg_net` → dispatch → invalid endpoint pruned; generic encrypted alerts.
- **Manual:** closed-app/Home-Screen push on Android Chrome and iOS Safari (Add to Home Screen), notification tap focuses/opens the correct thread.

### J. Cross-cutting UX, accessibility & design

- Mobile-first `max-w-md`, `100dvh`, no horizontal overflow at 320/360/390 px; safe-area insets; inputs ≥16 px (no iOS zoom); tap targets ≥44 px.
- Icon-only bottom nav: 4 tabs, accessible names, badges, drag/slide/hide/show/focus, bubble transition `0.22s`, active states, reduced motion.
- Press feedback `0.97`, transform/opacity-only animations, `prefers-reduced-motion` disables motion.
- Frosted sticky headers, flat rows, bottom sheets, pushed-screen slide transitions, skeletons matching rows, `<Logo />`, plain-text-only user content (no HTML injection), no hardcoded component colors, no `alert()`, all copy from `messages/en.json`.
- Keyboard: tab order, Escape closes sheets/viewers, focus trap/return, tablist arrows/Home/End.
- Screen reader: live regions for banners/errors, unread/accessibility labels, form errors tied to inputs.
- Pull-to-refresh does not conflict with sheets/inputs/horizontal swipe; swipe has no scroll jank.

### K. Security, privacy & data integrity

- RLS on every table: anon denied; authenticated limited to own reads/writes; non-owner mutations fail; RPC authorization (group owner checks, self-removal, DM vs group constraints).
- Storage policies: private buckets, signed URLs only, path ownership.
- XSS: HTML/script input stored and rendered literally everywhere (posts, comments, chat, profile, group name).
- No secrets in repo/README/client bundles; no service role key; push dispatch bearer secret verified; only the public VAPID key exposed.
- Auth callback error handling and `no-store` / `no-referrer`.
- Data cleanup: deleted posts remove media rows/objects; soft-deleted chat tombstones; migration idempotency/re-runnability.

### L. Performance & reliability

- Feed/chat initial load and pagination latency; no layout shift on hydration; image/media lazy behavior; scroll smoothness on long lists (stable row keys).
- Realtime reconnect/catch-up after offline → online; duplicate message prevention (`client_id`, subscription ready catch-up).
- Failure injection: network timeouts/resets on Supabase/Vercel; optimistic rollback/toasts; retries don't duplicate.
- Build sanity: typecheck/build clean, route count, no hydration warnings (#418).

### M. Deployment & migration discipline

- For each schema migration: manual SQL Editor apply → live probe (structure, grants, RLS, RPCs, triggers) → only then push dependent code.
- Post-deploy check: confirm new copy/chunks/headers on `/login`, then run production E2E/smokes.
- Rollback awareness: reverting code does not require dropping additive schema; migrations stay re-runnable.
- Environment checks: required Vercel env vars present; friendly missing-config screen works when `.env.local` is absent.

---

## 6. Execution matrix

| Priority | When | Suites |
| --- | --- | --- |
| P0 | Every commit | `npm run typecheck`, `npm run build`, crypto/service unit tests, mocked E2EE UI suite (`j-e2ee-mock-ui.js`, 149 checks). |
| P0 | Every deploy | Migration probes if schema changed, live E2EE E2E (`j-live-e2ee.js`, 131 checks), live presence QA (`new-ux-live-presence.js`, 7 checks), security headers smoke. |
| P1 | Every UX/feature change | `new-ux-qa.js` (27 checks), `new-ux-alert-qa.js` (10 checks), affected domain E2E (feed/auth/chat/push/notifications). |
| P2 | Weekly / pre-release | Full local production regression sweep, viewport layout checks (320/360/390), dark-glass/theme QA, accessibility pass. |
| P3 | Pre-release manual | Physical iOS/Android PWA push, real SMTP email flows, screen-reader pass, low-bandwidth/timezone device checks. |

### Known legacy-suite edits needed

Older suites (`b1-e2e`, `g-e2e`, `h1-e2e`, `h1-live-smoke`, `h3-nav-qa`, `theme-qa`) still assume 5 bottom tabs and/or pre-E2EE behavior (plaintext DB previews, shared second-device key, plaintext alerts/pushes). Update them before using them as regressions.

### External test scripts (not in repo)

The Playwright E2E scripts live under the temp E2E folder (`.../Temp/opencode/taktorng-e2e/`):

- `j-live-e2ee.js` — live/local E2EE E2E
- `j-e2ee-mock-ui.js` — mocked E2EE + UX suite
- `new-ux-qa.js` — new UX batch QA
- `new-ux-alert-qa.js` — hidden-tab alert queue QA
- `new-ux-live-presence.js` — live presence/heartbeat/realtime QA
- `reset-devices.js` — resets A/B devices via `reset_chat_devices`

---

## 7. Defect severity & release blocking

| Severity | Examples | Action |
| --- | --- | --- |
| S1 | Data loss, plaintext leakage of E2EE content, auth bypass, RLS breach, crash on core flow | Block release immediately. |
| S2 | Core flow broken without workaround (send/decrypt/presence/push/refresh), migration mismatch | Block release. |
| S3 | UI/state/edge-case bug with workaround | Fix before release when in touched area. |
| S4 | Cosmetic/copy | Track and batch. |

---

## 8. Current status vs plan (as of `d66f66c`)

### Covered and green

- Auth: live verification recorded in README (signup confirmation 11/11, recovery 7/7 both contexts, resend 10/10, security smoke 23/23); mail flows depend on current Supabase SMTP/confirm settings.
- Earlier phases verified in README: feed/comments/media/reposts (H1/H2/H3 and phase suites), social/search/notifications, direct/group chat, push/PWA routes/handlers/trigger chain + mocked bell, repost quotes/avatar cropper/location.
- Latest batch:
  - `npm run typecheck` + `npm run build` clean (27 routes).
  - Live E2EE E2E: 131/131 (local production and production).
  - Mocked E2EE UI suite: 149/149.
  - New UX QA: 27/27 (local and production).
  - Alert queue QA: 10/10 (local and production).
  - Live presence QA: 7/7 (local and production).
  - Layout check at 320/360/390 px: no overflow/overlap.
  - Migration/API security checks: authenticated read + RPC OK, direct insert 403, anon table/RPC 401.
  - Test identities reset; real user `brosivy84` untouched.

### Still requires manual/device confirmation

- Real closed-app / Home Screen web push on physical iOS Safari and Android Chrome.
- Final custom SMTP production email delivery for arbitrary addresses (currently Supabase built-in SMTP, 2 emails/hour, team addresses only; Confirm email is OFF).
- Full screen-reader sweep on real devices.
- Consolidated rerun of updated legacy 5-tab suites after updating their nav/E2EE assumptions.

---

## 9. Release verification checklist

1. `git status` clean; HEAD intended for release.
2. `npm run typecheck` and `npm run build` pass.
3. Local production server restarted; `GET /login` returns 200.
4. Mock E2EE UI suite + unit tests pass.
5. If schema changed: migration applied in SQL Editor, probe passes, dependent code pushed afterward.
6. Local production live E2EE + presence + UX/alert suites pass.
7. Push to `origin/main`; wait for Vercel deploy; confirm new copy/chunks present on `/login`.
8. Production live E2EE + presence + UX/alert suites pass with zero unexpected page errors.
9. `reset-devices.js` run; test data cleaned; working tree still clean.
10. Update README/checkpoint with results and any new limitations.
