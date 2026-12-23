# TakTorng — Social Feed

A mobile-first social feed for **TakTorng**, built with Next.js 16 (App Router, Turbopack), Tailwind CSS v4, and Supabase (Auth, Postgres with Row Level Security, Storage, Realtime, `@supabase/ssr`). Users sign up, sign in, write text posts with up to 5 photos or one video, like and comment on them, browse people and public profiles, edit their own name/bio/avatar, view photos full-screen, and delete their own posts or comments. Chat, search, follows, reposts, share, notifications and account deletion are out of scope.

This README covers the auth setup plus the feed built in phases: **A** (database, storage buckets, RLS — applied live), **B1** (feed UI, composer, likes, delete, pagination), **B2** (comments, realtime "new posts" pill, people list, `/u/[username]` profile, profile tab with edit + logout), **C** (post-login/signup full-screen welcome that hands off from the splash into the preloaded feed) and **D** (multi-photo posts up to 5, single-video posts with inline player, full-screen swipeable photo viewer).

## Screens and routes

| Route | Access | What it does |
| --- | --- | --- |
| `/` | Signed in only | Feed tab: frosted sticky header with my avatar (→ `/profile`) and `<Logo />`; newest-first post rows (avatar or initials, bold name, `@username`, relative time, plain-text body, media: up to 5 photos in a tappable grid that opens the full-screen viewer, or one inline video player); optimistic like toggle and comment count with rollback + toast; `...` on my own posts opens a delete bottom sheet with confirmation; comment icon opens the full-screen pushed post screen (post on top, oldest→newest compact comments, 500-character composer, optimistic add/delete, bottom-sheet delete for my own comments); 56 px `+` FAB opens the composer bottom sheet (textarea up to 2000 chars, up to 5 photos or one video with previews, remove buttons and inline errors); cursor infinite scroll in pages of 20 with skeletons, "load more" error + retry, empty state and full error state with retry; Realtime subscription watches new posts and shows a "1 new post" / "N new posts" pill that merges newer pages on tap and scrolls to top. |
| `/people` | Signed in only | People tab: sticky frosted "People" header and a flat list of profiles (avatar, name, `@username`, one-line bio, "You" badge on my row, chevron). Each row opens `/u/[username]`; failed initial load shows an error state with Retry; empty state when no profiles exist. |
| `/profile` | Signed in only | Profile tab: my avatar (84 px), name, `@username`, bio (or "No bio yet."), "Edit profile" and "Log out" buttons, then my posts with the same like/comment/delete actions as the feed. "Edit profile" opens a bottom sheet for display name (1–50), bio (≤160 with counter) and avatar upload (JPG/PNG/WebP ≤2 MB, preview, replace/remove, old file deleted after save). |
| `/u/[username]` | Signed in only | Public pushed profile screen (no bottom nav): slides in from the right on arrival and slides back on the header back button; shows that user's avatar/name/handle/bio and their posts with pagination. Edit/logout are hidden; my own posts keep `...`. Unknown usernames show the "User not found" screen with a link to `/people`; a cold deep link's back button falls back to `/people`. |
| `/login` | Signed out only | Email + password sign in, eye toggle, inline errors, "Forgot password?" and "Create account" links. Shows an inline "link expired" message when Supabase bounces back with `?error=link`. |
| `/signup` | Signed out only | Name, username (debounced live availability check), email, password with live strength hint, confirm password. |
| `/check-email` | Public | "Check your email" screen showing the address the link was sent to, a resend button with a 60-second countdown, back-to-login and start-over links. |
| `/forgot-password` | Signed out only | Requests a password reset email. Always shows the same neutral success message, whether or not the address has an account. |
| `/reset-password` | Signed in only | Set a new password (with strength hint and confirm field). After success it auto-redirects to `/`. |
| `/terms`, `/privacy` | Public | Placeholder legal pages linked from signup. |
| `/auth/confirm` | Route handler | Verifies signup email links → redirects to `/?welcome=1` (the feed shows the welcome once and clears the marker; failure → `/login?error=link`). |
| `/auth/recovery` | Route handler | Verifies password-recovery links → redirects to `/reset-password` (failure → `/forgot-password?error=link`). |

Route protection lives in `proxy.ts`: signed-in users visiting `/login`, `/signup`, `/forgot-password` are redirected to `/`, and signed-out users visiting `/`, `/people`, `/profile`, `/u/*` or `/reset-password` are redirected to `/login`. The check always asks the Auth server (`supabase.auth.getUser()`), never trusting the raw cookie; the feed, people, profile and public-profile pages repeat the same check on the server before loading data and redirect signed-out visitors to `/login`.

## Requirements

- Node.js 20.9 or newer (Next.js 16 requirement)
- A Supabase project (hosted, or local via the Supabase CLI)

## Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables

Copy `.env.example` to `.env.local` and fill in the two values from **Supabase Dashboard → Project Settings → API**:

```bash
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon / publishable key>
```

- Only the public **anon** key is used anywhere in this app. Never add a service role key.
- `NEXT_PUBLIC_SITE_URL` is optional. Set it to the canonical origin (e.g. `https://tak-torng.vercel.app`) to pin the origin used in auth email links; without it the validated request host is used.
- `NEXT_PUBLIC_*` values are inlined into the browser bundle, so set them **before** `npm run build` (the production server also reads them at runtime).
- If either value is missing, the whole app shows a friendly full-screen setup message instead of failing.
- `.env.local` is git-ignored.

### 3. Apply the database migration

The migrations at `supabase/migrations/` create:

- **`public.profiles`** - `id` (uuid, primary key, references `auth.users` with `on delete cascade`), `username` (unique, lowercase, `^[a-z0-9_]{3,20}$`), `display_name` (1-50 characters, trimmed), `created_at`; plus `avatar_url` (path inside the `avatars` bucket under the user's own `<uid>/` folder) and `bio` (up to 160 characters) added by the feed migration.
- **Feed tables** (`20261222000000_feed_schema.sql`):
  - `public.posts` — `id`, `author_id` (→ `auth.users`, cascade), `body` (0-2000 characters, default `''`), `image_path` (legacy single-image column from before phase D, backfilled into `post_media`; new posts leave it null), `created_at`. Check constraints cap body length at 2000. `posts_body_or_image` is dropped in phase D; `create_post()` enforces "body or media" instead.
  - `public.likes` — primary key `(post_id, user_id)`, both cascading deletes. One like per user per post.
  - `public.comments` — `post_id`, `author_id`, `body` (trimmed, 1-500 characters, no leading/trailing whitespace), `created_at` (used by the post screen in phase B2).
  - **RLS** — all three tables are readable by `authenticated`; inserts must be as yourself (`author_id = auth.uid()` / `user_id = auth.uid()`); deletes are allowed only for your own rows; posts have **no update policy** and no client update grant, so a post can never be edited (not even by its author). `anon` has no access.
  - **Realtime** — `posts`, `likes` and `comments` are added to the `supabase_realtime` publication (the feed listens for `INSERT` on `posts` to show the live "new posts" pill).
  - **`public.get_feed(p_limit integer, p_before_created_at timestamptz)`** — `security invoker` RPC (runs under the caller's RLS) returning the newest posts first with author `username`, `display_name`, `avatar_url`, `like_count`, `comment_count`, `liked_by_me` and the ordered `media` jsonb array (`id`, `kind`, `path`, `position`). Limit is clamped to 1-30; `p_before_created_at` is the keyset cursor (pass the last post's `created_at`, `null` for the first page). The app fetches 21 rows per page and shows 20 so it knows whether more exist.
  - **Storage buckets** — `post-images` (public read, 5 MB limit, JPG/PNG/WebP only) and `avatars` (public read, 2 MB limit, JPG/PNG/WebP only). Storage policies let signed-in users upload only inside their own `<uid>/` folder, delete only their own files, and update only their own files (`avatars`). Deleting a post removes its media through the Storage API after the row delete; changing/removing an avatar uploads to `avatars/<uid>/<uuid>.<ext>` and removes the previous file after the profile row is saved (Storage files are never deleted by SQL). Deleting a whole account is not implemented yet.
- **Phase D media tables** (`20261223000000_post_media.sql`):
  - `public.post_media` — `id`, `post_id` (→ `posts`, cascade), `author_id` (→ `profiles`, cascade), `kind` (`image` | `video`), `storage_path` (unique, under the author's own `<uid>/` folder), `position` (`0`–`4`), `created_at`. Up to 5 images, or a single video, per post. Existing `posts.image_path` values were backfilled into `post_media` (position 0). Authenticated users can read all rows; there are no client insert/update/delete grants (rows are created by `create_post()` and removed by the post cascade).
  - **`public.create_post(p_body text, p_media jsonb default '[]')`** — `security definer` RPC that trims the body (≤2000 chars), requires a body or media, allows at most 5 items, rejects a video mixed with anything else, validates that every path lives in the caller's own `<uid>/` folder, and inserts the post + ordered media rows atomically. Direct `INSERT` on `posts` is revoked; `create_post` is the only way to create a post. Returns the created row with its ordered `media` array.
  - **Storage** — new public `post-videos` bucket (25 MB limit, `video/mp4` and `video/webm`); the storage read/upload/delete policies cover `post-images`, `avatars` and `post-videos` under the caller's own folder. Deleting a post removes all its photos/video through the Storage API after the row is deleted.
- **Row Level Security** - any authenticated user can read all profiles, and profiles are read-only to clients: `authenticated` has only `SELECT`; `anon` and `public` have no access. Rows are created exclusively by the signup trigger. The hardening migration (`20261221000000_harden_profiles.sql`) also revokes default `ALL` grants for future objects in `public` and locks down the helper `rls_auto_enable()` function.
- **Profile creation on signup** — trigger `on_auth_user_created` on `auth.users` calls `public.handle_new_user()`, which copies `username` and `display_name` out of the signup metadata into `public.profiles` in the same transaction as the user insert. That makes profile creation atomic, and it works even when email confirmation is on and the new user has no session yet (RLS would block a client-side insert then).
- **Username availability check** — `public.is_username_available(candidate text)` is a `security definer` SQL function executable by `anon` and `authenticated`. It lets the signup screen check `public.profiles` without exposing any rows to anonymous visitors. It returns `true` only for a well-formed, unused username.

Apply it either way:

```bash
# Supabase CLI, with the project linked
supabase db push
```

or paste the contents of the file into **Supabase Dashboard → SQL Editor** and run it. All statements are written to be safely re-runnable.

> Note: Supabase's default `public` schema grants would expose new tables to `anon` through the Data API, so the first migration explicitly revokes table access from `public`/`anon`, and the hardening migration leaves `authenticated` with `SELECT` only.

### 4. Configure Supabase Auth

In **Authentication → URL Configuration**:

- **Site URL**: your app origin (`http://localhost:3000` in development, `https://your-domain` in production).
- **Redirect URLs** — add all four:
  - `http://localhost:3000/auth/confirm`
  - `http://localhost:3000/auth/recovery`
  - `https://your-domain/auth/confirm`
  - `https://your-domain/auth/recovery`

  The app sends `emailRedirectTo = <origin>/auth/confirm` on signup/resend and `redirectTo = <origin>/auth/recovery` on password reset. Anything not on this allow-list is ignored by Supabase and replaced with the Site URL.

In **Authentication → Sign In / Providers → Email**:

- Keep **Email** enabled and **Confirm email** turned on. That is what produces the signup → check-email → verify → login flow this app is built around. (If you turn confirmation off, signup simply signs the user in and lands on `/`.) The project in this repo currently has it off temporarily while on Supabase's built-in email sender — see "Verification status" at the end.

**Email templates** (`Authentication → Email Templates`):

- The app accepts both link styles: `?code=…` (Supabase's default templates, PKCE flow) and `?token_hash=…&type=…` (custom templates).
- **Use the `token_hash` links.** Default PKCE links only work in the same browser that requested the email, because the PKCE verifier lives in that browser's cookie. Opening the email on another device, in another browser, or in the Gmail/Outlook in-app browser lands on "That link is invalid or has expired." — this was the cause of the reported password-reset failures.
- Recommended templates:

  Confirm sign up:

  ```html
  <a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email">Confirm your email</a>
  ```

  Reset password:

  ```html
  <a href="{{ .SiteURL }}/auth/recovery?token_hash={{ .TokenHash }}&type=recovery">Reset password</a>
  ```

  `{{ .SiteURL }}` must be the public app origin. With these links the route handlers verify the token on the server (`verifyOtp({ token_hash, type })`), set the session cookies, and redirect, so the link works on any device. `type=signup` is also accepted for confirmation links.
- Template editing is only unlocked once **custom SMTP** is configured. Removing custom SMTP resets the templates back to Supabase's defaults (verified on this project), so keep custom SMTP configured once you switch to these links.

**Email delivery — read before testing with real inboxes:**

- Supabase's **built-in SMTP service is a demo-only sender**. It only delivers to addresses of your Supabase organization's team members (other addresses fail with "Email address not authorized") and it is limited to **2 emails per hour** on every plan. When the quota is spent, signup / resend / password reset return `429 over_email_send_rate_limit`. Its mail also comes from `noreply@mail.app.supabase.io`, so it often lands in Spam or Promotions even for team members — check those folders.
- For real users (and for testing with any inbox), configure **custom SMTP** in **Authentication → Emails → SMTP Settings** (Resend, Brevo, SendGrid, AWS SES, Postmark, ZeptoMail, Gmail app password, …), then raise the email rate limit if needed. With the SMTP settings saved, Supabase sends to every address and the limit becomes 30/hour by default.
- The app reports these cases inline: `429` → "Too many attempts. Please wait a moment and try again."; sender failures such as an unauthorized recipient → "We couldn't send the email right now. Please try again in a moment." (instead of blaming the username or showing a generic error).

### 5. Logo

`<Logo />` (`components/logo.tsx`) loads **`/logo.svg`**, and `public/logo.svg` is included: the TakTorng mark on a transparent background (a 512 px PNG embedded in an SVG wrapper so it renders cleanly in light and dark mode and works as the favicon too). To swap it later, replace `public/logo.svg` with any square SVG. If the file is ever missing, every logo spot renders a neutral placeholder box of the same size. The brand name comes from the `app.name` translation key.

### 6. Run

```bash
npm run dev
```

Open http://localhost:3000.

Production:

```bash
npm run build
npm run start
```

Make sure `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are set in the environment when building.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Development server (Turbopack). |
| `npm run build` | Production build. |
| `npm run start` | Serve the production build. |
| `npm run typecheck` | `tsc --noEmit`. |

## How the auth logic works

- **Server Actions** (`lib/auth/actions.ts`) — every mutation is a server action that re-validates its input with the shared rules in `lib/validation.ts` (the same rules drive the inline client-side errors) and returns `{ ok, fieldErrors?, formError? }` where errors are translation keys:
  - `signUpAction` — checks username availability through the RPC, calls `signUp` with `{ username, display_name }` metadata (the DB trigger creates the profile), and maps failures to inline field errors: `emailInUse` for duplicates (Supabase's obfuscated placeholder user with no identities, or `user_already_exists`/`email_exists`), `usernameTaken` when the trigger rejects a username claimed between the live check and submit, `passwordWeak`, rate limits.
  - `signInAction` — wrong email and wrong password both return the same generic "Incorrect email or password" message; nothing indicates which part was wrong. Unconfirmed accounts get a specific message with a link to `/check-email` for resending.
  - `signOutAction` — signs out on the server, clearing the session cookies.
  - `resendVerificationAction`, `requestPasswordResetAction` — always report neutral success for non-rate-limit outcomes so the screens can't be used to probe which addresses exist.
  - `updatePasswordAction` — confirms a real session exists first, maps `same_password` to an inline error under the new password field, and rate limits.
  - `checkUsernameAction` — live availability for the signup form.
- **Signup form** (`components/auth/signup-form.tsx`) — username input is sanitized to lowercase `[a-z0-9_]`, the availability check is debounced (450 ms), and stale responses are ignored. Password strength is computed live (`lib/password-strength.ts`): a 4-segment bar plus a hint ("Weak password", "Fair password", "Good password", "Strong password"); under 8 characters the hint says "Use at least 8 characters."
- **Resend countdown** (`components/auth/resend-verification.tsx`) — 60-second countdown based on a target timestamp (so it stays accurate across rerenders), disabled button until it expires, then a working resend that reports success inline.
- **Email callbacks** (`lib/auth/callback.ts`, used by `app/auth/confirm/route.ts` and `app/auth/recovery/route.ts`) — accept both `?code=…` (default templates / PKCE) and `?token_hash=…&type=…` (custom templates). Cookies and no-cache headers are copied onto the redirect response. Invalid, expired, reused or missing-link parameters redirect to the failure URL with an inline message; destination paths are fixed local paths, so the callbacks cannot be used as an open redirect.
- **Splash** (`components/splash.tsx`) — shown only while the real session check (`supabase.auth.getUser()`) is running, capped at 1 second, fades out with a 200 ms opacity transition, and is skipped for the rest of the tab session via `sessionStorage["taktorng:splash-shown"]`. It uses the same blue `bg-primary` stage and 112 px logo position as the welcome (`components/brand-stage.tsx`); when a welcome is queued or on screen it stays hidden so the two never stack. With `prefers-reduced-motion: reduce` it shows the static logo and is removed without a fade.
- **Welcome** (`components/welcome.tsx`, `lib/welcome.ts`) — full-screen `bg-primary` (`#3390ec`) overlay rendered by the feed page (`app/(app)/(tabs)/page.tsx`) over the already preloaded feed. After a successful password login or an auto-session signup, the auth form calls `requestWelcome()` (sets `sessionStorage["taktorng:welcome-pending"]`) just before navigating to `/`; the overlay consumes and removes that marker on mount, so it plays once per login and never on refresh or tab navigation. Email-confirmation links arrive at `/?welcome=1` instead: the overlay is server-rendered for that request (no flash before hydration) and clears the query marker with `history.replaceState` without a navigation. Greeting is `welcome, {display_name}` from the user's profile row (plain text; empty/missing name → just `welcome`). Timeline: logo spring-in 400 ms (`welcome-logo-in`), greeting fade-up 300 ms after a 100 ms delay (`welcome-text-in`), 1.2 s hold, 300 ms fade-out (`welcome-fade-out`) — about 1.9 s total, under the 2 s cap. Any tap/click, Enter/Space or Escape skips it immediately; body scroll is locked while it is visible. With `prefers-reduced-motion: reduce` the logo and text are shown static and the overlay is removed after the hold with no animation.
- **Missing config** — `app/layout.tsx` checks the env vars on the server; when they are missing it renders only `components/config-missing.tsx` (a friendly full-screen message) and skips the auth pages and route guards. `app/layout.tsx` is `force-dynamic`, so runtime env, cookies, and redirects are evaluated per request.

## Project structure

```
app/
  layout.tsx                  root layout, metadata, max-w-md column, config check, history tracker, splash mount
  globals.css                 design tokens (light/dark), theme mapping, motion + sheet/screen/pill animations
  (app)/
    (tabs)/
      layout.tsx              shared tab layout: children + fixed bottom nav
      page.tsx                / — feed (server-loads my profile + first page, renders <Welcome /> over <Feed />; consumes ?welcome=1)
      people/page.tsx         /people — server-loads profiles, renders <PeopleDirectory /> (+ loading.tsx skeleton)
      profile/page.tsx        /profile — server-loads my profile + first posts, renders <ScreenHeader /> + editable <ProfileScreen /> (+ loading.tsx skeleton)
    u/[username]/
      page.tsx                /u/[username] — server-loads that profile + first posts, renders <PushedScreen /> + <ProfileScreen />
      not-found.tsx           "User not found" screen inside the pushed layout
      loading.tsx             profile-shaped skeleton while /u/[username] loads
  (auth)/
    layout.tsx                shared auth-column wrapper
    login/page.tsx            /login
    signup/page.tsx           /signup
    check-email/page.tsx      /check-email
    forgot-password/page.tsx  /forgot-password
    reset-password/page.tsx   /reset-password
  terms/page.tsx              /terms placeholder
  privacy/page.tsx            /privacy placeholder
  auth/
    confirm/route.ts          signup / email confirmation callback
    recovery/route.ts         password recovery callback
components/
  logo.tsx                    /logo.svg with neutral placeholder fallback
  brand-stage.tsx             shared logo + text stage used by the splash and welcome (same logo position)
  splash.tsx                  first-load splash overlay
  welcome.tsx                 post-login/signup full-screen welcome overlay (spring logo, greeting, tap/Escape skip)
  config-missing.tsx          friendly full-screen message when keys are missing
  auth/                       login, signup, forgot/reset password, resend, logout, header, strength bar
  app/
    avatar.tsx                circular avatar: image (storage path or absolute/blob/data URL) or initials on a palette color picked by username hash
    bottom-nav.tsx            fixed frosted tab bar (Feed / People / Profile), active tab #3390ec
    screen-header.tsx         frosted sticky header with bold centered screen title + optional left/right slots
    pushed-screen.tsx         client pushed route wrapper: slides in from the right, back slides out then router.back() or fallback href
    history-tracker.tsx       installs the per-document history index used by pushed screens
  feed/
    feed.tsx                  client orchestrator: list, infinite scroll + skeleton/retry, Realtime "new posts" pill, FAB, shared post actions, post screen mount
    feed-header.tsx           sticky frosted header: avatar link → /profile + centered <Logo /> + app name
    post-row.tsx              post row: avatar, name, @username, relative time, body, PostMedia, like + comment buttons, ... on own posts
    post-media.tsx            post attachments: 1–5 photo grid (tappable → viewer) or one inline video player
    photo-viewer.tsx          full-screen dark photo viewer: swipe, arrows, counter, Escape/close, focus + scroll lock
    post-skeleton.tsx         skeleton row matching the real post layout
    post-detail.tsx           full-screen pushed post screen: post + PostMedia, like, comments list (skeleton/error/empty), 500-char composer, optimistic add/delete, delete-comment sheet
    delete-comment-sheet.tsx  "Comment options" bottom sheet: quote, Delete comment, loading + inline error
    composer-sheet.tsx        "New post" bottom sheet: textarea, counter, up to 5 photo previews or one video preview with remove, uploads + create_post RPC
    delete-post-sheet.tsx     "..." bottom sheet for own posts: Delete post → confirm → inline error if it fails
  people/
    people-directory.tsx      client people list: links to /u/[username], You badge, loading skeleton + retry/error/empty states
  profile/
    profile-screen.tsx        profile card (avatar, name, handle, bio), edit + logout on /profile, own post list via ProfilePosts
    profile-posts.tsx         client author post list: cursor pagination, optimistic like/comment/delete, post screen + delete sheet + toast
    edit-profile-sheet.tsx    "Edit profile" bottom sheet: name, bio counter, avatar upload/preview/remove, validation, saving + inline errors
  ui/                         action button (incl. danger variant), text/password fields, form message, icons,
                              bottom-sheet primitive, toast
lib/
  auth/actions.ts             server actions
  auth/callback.ts            shared callback handler
  auth/origin.ts              public origin of the current request
  auth/types.ts               action result types
  feed/constants.ts           page size, body/comment max, media max (5), buckets, size limits, allowed image/video types
  feed/types.ts               FeedUser / FeedProfile / FeedPost / FeedMedia / FeedComment row types
  feed/media.ts               mediaBucket + normalizeMedia (orders/validates media arrays from RPC or embedded post_media)
  feed/query.ts               fetchFeedPage (get_feed RPC), fetchUserPostsPage (author posts + post_media + like/comment aggregates), fetchComments
  feed/use-post-actions.ts    shared optimistic like toggle, delete my post (+ media cleanup), comment count adjust + toast errors
  feed/storage.ts             validateImageFile/validateVideoFile, extension helpers, publicStorageUrl, deleteMediaFiles
  feed/format.ts              display name / initials helpers
  feed/time.ts                relative "just now / 5m / 3h / date" formatting
  history-depth.ts            history pushState/replaceState index stamping so pushed screens know if they can go back in-app
  welcome.ts                  one-shot welcome handshake (sessionStorage pending marker, ?welcome=1 URL marker, splash coordination)
  password-strength.ts        strength scoring
  validation.ts               shared validation + input sanitizers
  i18n.ts                     t(key, vars) from messages/en.json
  supabase/config.ts          env reading / validation (anon key only)
  supabase/client.ts          browser client singleton
  supabase/server.ts          server client bound to Next cookies
messages/en.json              every user-facing string (en only), including feed/post/comments/people/profile/nav keys
proxy.ts                      route guards (Next.js 16 middleware) for auth + /people + /profile + /u/*
supabase/migrations/
  20261220000000_auth_profiles.sql
  20261221000000_harden_profiles.sql
  20261222000000_feed_schema.sql
  20261223000000_post_media.sql
public/logo.svg               TakTorng mark (transparent, 512px PNG in an SVG wrapper)
```

## Design and accessibility notes

- **Tokens:** all colors are CSS custom properties in `app/globals.css`, exposed as Tailwind utilities via `@theme inline`. Components use tokens only (`bg-surface`, `text-primary`, …) and never hardcode colors. Dark mode follows the operating system (`prefers-color-scheme: dark`). Core tokens: primary `#3390ec`, surface `#f4f4f5`, background `#ffffff` (light); dark uses a near-black panel `#0f131a` on a `#07090d` page with `#1a212c` surfaces.
- **Layout:** mobile-first, a `max-w-md` column at `100dvh`. On desktop the white column is centered over a soft gray page with 1px borders. The login screen has a soft radial glow circle behind the logo. No logo or icon is copied from Telegram — icons are small generic SVGs in `components/ui/icons.tsx`.
- **Touch targets:** inputs and primary buttons are 48 px tall (fields are fully rounded pills); icon buttons (password eye toggle, back arrow) are 44×44 px; text links have at least a 44 px tall hit area where they are standalone controls. Inputs use a 16 px font on every screen so iOS Safari and Android Chrome don't zoom on focus.
- **Motion:** interactive elements use the `.press` class — `transform` and `opacity` only, 150 ms, pressing scales to `0.97`; the `+` FAB uses `.spring-press` (a springy scale on press). Bottom sheets slide up / fade in (backdrop + panel transform/opacity, ~200 ms in, ~220 ms out); the full post screen and pushed `/u/[username]` screen slide in from the right (`screen-in`, 220 ms, transform only) and out to the right (`screen-out`, 200 ms) before navigating back; the new-posts pill animates in (`pill-in`, transform/opacity, 200 ms); the photo viewer fades in (`viewer-in`, opacity, 160 ms) and its slide track moves with `transform` only (200 ms); toasts, the like "pop" on the heart, and press feedback all stay within 250 ms. Splash fade is a 200 ms opacity transition; strength bars animate `transform` in 200 ms. The welcome screen uses `transform` + `opacity` only: logo spring `welcome-logo-in` 400 ms, greeting `welcome-text-in` 300 ms (100 ms delay), and a 300 ms `welcome-fade-out` before it unmounts (hold 1.2 s between entry and fade). `prefers-reduced-motion: reduce` disables all of it (sheets, post screen, pushed profile, pill, viewer fade/slide, splash fade and welcome animations are static/instant).
- **Pushed screens & comments:** `/u/[username]` and the post screen are full-height `max-w-md` overlays with frosted headers, a 44 px back button, body scroll lock, focus move/restore and Escape to close. The post screen keeps the post pinned at the top, lists comments oldest→newest in a compact chat style (32 px avatar, plain-text body, relative time), and fixes a 500-character 16 px composer above the safe area with a counter and inline error. Comment add/delete are optimistic with rollback and count reconciliation against loaded rows; only my own comments expose a "Comment options" button opening the shared delete bottom sheet. Realtime uses a `postgres_changes` `INSERT` subscription on `public.posts` (after sending the session token to the Realtime socket so the first join is authorized), ignores my own inserts, dedupes by post id, and removes the channel on leave; tapping the pill refetches newer pages until it overlaps the current list, prepends them in order, and jumps to the top.
- **Feed layout:** mobile-first `max-w-md` column, sticky frosted header (`sticky top-0` + `backdrop-blur`), flat post rows separated by thin dividers (no card shadows), 40 px circular avatars with initials on a per-username palette color (image falls back to initials on error), muted `@username` + `·` + relative time, plain-text body (`whitespace-pre-wrap break-words`, never HTML), media in a rounded frame (`aspect-[4/3]`): one photo fills it, 2–5 photos use a gap-1 grid (1 large tile for 3/5 photos, 2×2 for 4), each tile `loading="lazy"` + `decoding="async"` and tappable to open the viewer; videos use an inline `aspect-video` player with native controls, `playsInline` and `preload="metadata"`. The fixed frosted bottom nav, 56 px FAB and bottom sheets respect `env(safe-area-inset-bottom)`; the FAB sits above the nav within the column width. Bottom sheets portal to `document.body`, lock scroll, move focus in/out, close on Escape / backdrop tap (unless busy), and trap Tab. Feed content has extra bottom padding so the last post is never hidden behind the FAB/nav.
- **Photo viewer (phase D):** full-screen portal above pushed screens (`z-50`, fixed, `--viewer` near-black in both themes with `--viewer-foreground` white controls), header counter "n / total" and 44 px close button, arrows (disabled at ends), swipe left/right (48 px threshold, vertical drags ignored), ArrowLeft/ArrowRight/Escape keyboard handling in the capture phase so Escape closes only the viewer and never the post screen underneath. The slide track moves with `transform` only (`viewer-track`, 200 ms) and fades in with `viewer-in` (opacity, 160 ms); reduced motion sets both to none/0 s. Body scroll is locked, focus moves to the close button and returns to the tapped photo on close. Composer previews use local `blob:` URLs that are revoked on remove/close/unmount; uploads go to `post-images`/`post-videos` under `<uid>/`, then one `create_post` RPC call, with orphaned uploads cleaned up if the RPC fails.
- **Tokens added for the feed:** `--danger`, `--danger-foreground` (white in light, very dark in dark), `--scrim` for sheet backdrops, `--viewer` / `--viewer-foreground` for full-screen media surfaces, and `--avatar-1` … `--avatar-8` with `--avatar-foreground` for initials. The CSP `img-src` and `media-src` allow the configured Supabase origin (plus `data:`/`blob:` for local previews) so Storage photos and videos load. The root column uses `overflow-x-clip` so the pushed-screen slide never creates a horizontal scrollbar.
- **Profiles:** the people list server-loads up to 200 profiles newest-first (`id, username, display_name, avatar_url, bio`) and rows link to `/u/[username]`. The profile card shows an 84 px avatar, bold name, `@username` and bio (plain text, `profile.noBio` hint on my own profile); on `/profile` it adds full-width "Edit profile" and "Log out" buttons. Saving the edit sheet updates the header and my visible post author name/avatar immediately, calls `router.refresh()` to refresh server data, uploads new avatars to `avatars/<uid>/<uuid>.<ext>`, and removes the old file best-effort after the row saves (a failed save removes the just-uploaded file). A cold-loaded `/u/[username]` back button replaces to `/people`; an in-app arrival uses `router.back()` (tracked by `lib/history-depth.ts`).
- **Forms and errors:** errors show inline under the relevant field (`id="<field>-message"`, referenced by `aria-describedby`) with `role="alert"`; form-level feedback uses `role="alert"` for errors and `role="status"` for success. Buttons show a spinner + label while pending and are disabled during submit. No `alert()` anywhere.
- **Translations:** all user-facing text lives in `messages/en.json` (flat keys) and is read through `t()` from `lib/i18n.ts`, including `app.name` ("TakTorng"), validation messages, and error messages. No user-facing string is hardcoded in components.

## Security hardening

- **HTTP headers (`next.config.ts`):** Content-Security-Policy (`default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, connections limited to this origin and the Supabase project), HSTS (`max-age=63072000; includeSubDomains; preload` in production), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` (and `no-referrer` on `/auth/*`), a restrictive `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, and `X-Powered-By` removed. Next.js requires inline scripts for its RSC/hydration bootstrap, so `script-src` keeps `'unsafe-inline'` but allows no third-party script origins.
- **Session cookies (`lib/supabase/cookie-options.ts`):** shared `Secure` (in production), `SameSite=Lax`, `Path=/` flags across the browser client, server client, proxy and auth callbacks.
- **Auth callbacks (`lib/auth/callback.ts`):** only local same-origin paths are accepted as redirect targets; callback responses are `no-store`, `no-referrer` and `noindex`; both PKCE and `token_hash` links are verified without trusting the token in any client-side code.
- **Origin resolution (`lib/auth/origin.ts`):** `NEXT_PUBLIC_SITE_URL` pins the canonical origin when set; otherwise `Host`/`X-Forwarded-Host` are format-validated and the `Origin` header is only trusted when its host matches the request host.
- **Passwords:** 8-character minimum enforced in the app and in Supabase (`password_min_length = 8`); max 72 characters (bcrypt limit). Validation runs in both browser and server actions. Sign-in no longer enforces the new-password minimum, so older accounts are never locked out.
- **Password reset:** Supabase `security_update_password_require_current_password = true`, so only a genuine recovery-link session can set a new password without the current one (a stolen normal session cannot). After a successful reset the app keeps the current device signed in and revokes all other sessions (`signOut({ scope: "others" })`).
- **Tokens and sessions:** refresh-token rotation is on with `security_refresh_token_reuse_interval = 0` (any reuse revokes the session family), `mailer_otp_exp = 3600`, password-change notification emails are enabled, anonymous sign-ups and manual account linking are disabled.
- **Input handling:** every server action re-validates all input, email/username are normalised server-side, forms cap field lengths, and server action bodies are limited to 256 KB.
- **Least privilege:** no service role key exists in the app or its environment; `profiles` is read-only to clients; `handle_new_user()` and `rls_auto_enable()` are not executable by client roles; `is_username_available()` is the only anonymous RPC.
- **Privacy:** `robots.txt` disallows everything and pages are `noindex, nofollow`; error messages never reveal whether an email exists (except the neutral forgot-password success message).

## Manual test checklist

1. **Signup → verify → login → logout:** create an account, land on `/check-email`, open the link from the email, arrive at `/` with "Hi, <name>" and `@username`. Log out → `/login`. Visiting `/` or `/reset-password` while signed out redirects to `/login`; visiting `/login`, `/signup`, or `/forgot-password` while signed in redirects to `/`.
2. **Two accounts + wrong password:** with two accounts, a wrong password shows the inline generic error ("Incorrect email or password."); a non-existent email shows the same message. An unconfirmed account shows the confirmation message with a link to resend.
3. **Taken username:** typing a taken username shows the inline error during the live check; submitting a username claimed in the meantime is still rejected inline by the server action.
4. **Duplicate email:** signing up again with an existing email shows the inline email error and does not create a third user.
5. **Resend:** the resend button counts down 60 seconds, then can be pressed and reports success (subject to Supabase's own email rate limits).
6. **Forgot / reset password:** request a reset for a real and a non-existent address (same neutral message); open the recovery link, arrive at `/reset-password`, try an empty/short/mismatched password (inline errors), the same password as the current one (server inline error), then a valid new one → success panel → auto-redirect to `/`; old password fails, new password works.
7. **Expired or reused links:** opening `/auth/confirm` or `/auth/recovery` with a bad, expired, or missing token lands on `/login?error=link` or `/forgot-password?error=link` with an inline message.
8. **Mobile:** on iOS Safari and Android Chrome, focusing any input does not zoom the page, nothing overflows horizontally.
9. **Dark mode and desktop:** switch the OS between light and dark — every screen follows; on a desktop width the column is centered on the gray page.
10. **Missing keys:** temporarily rename `.env.local` and reload — the friendly setup message is shown instead of errors.
11. **Splash:** a fresh tab shows the splash (logo + brand name) only while the session check runs, capped at about 1 second; a reload in the same tab does not show it again.
12. **Feed basics (phase B1):** sign in and land on `/` — header shows my avatar (links to `/profile`) and the logo + "TakTorng"; bottom nav has Feed / People / Profile with the active tab in `#3390ec`. With no posts the empty state offers "Write a post", which opens the composer sheet. Tap the 56 px `+` FAB, type text, optionally pick a JPG/PNG/WebP up to 5 MB (preview appears, × removes it; a non-image or oversized file shows an inline error), watch the 2000-character counter, then Post: the sheet closes and the new post appears on top with the image loaded. Reload — it persists.
13. **Likes and deletion:** tap the heart — count updates optimistically, stays after refresh, and is still 1 when tapped again from the same account (one like per user per post); a failed request rolls back and shows a small toast (no `alert()`). `...` appears only on my own posts and opens the options sheet → Delete post → confirmation (Cancel keeps it). Deleting removes the post immediately, closes the sheet, and removes its image from Storage; if the delete fails the post returns and an inline error stays in the sheet. Another account sees my post but has no `...` and cannot edit or delete it (RLS + no update grant); a 3000-character post is rejected by the database.
14. **Pagination, errors and sheets:** with more than 20 posts, scrolling down loads the next page (spinner skeleton rows, max 30 via RPC), "You're all caught up" appears at the end, and a failed load shows an inline "load more" error with Retry. Tapping outside a sheet, pressing Escape, or using the × closes it (the sheet slides away); tapping the sheet itself does not. All controls remain usable in dark mode and with reduced motion (animations off, sheet closes instantly).
15. **Comments and the post screen (phase B2):** tap the comment icon on any row — the full post screen slides in from the right with the post on top and comments oldest→newest (loading skeleton, error + Retry, or "No comments yet"). Type up to 500 characters (counter shows n/500 and turns red at the limit); the send button stays disabled for blank/whitespace input. Sending adds the comment immediately (optimistic), then persists; a failed send removes it, restores the draft, rolls back the count and shows an inline error. Only my own comments show `...`; it opens the delete-comment bottom sheet ("Delete this comment?") where deleting removes it optimistically, shows "Deleting…", rolls back with an inline error on failure, and updates the heading count. Back or Escape closes the screen and slides it out; the feed row's comment count matches the loaded list.
16. **Realtime pill:** keep two accounts signed in on separate browsers/devices at `/`. When account A creates a post, account B (scrolled anywhere) sees "1 new post" (then "2 new posts", …) in a pill near the top without the feed jumping; A never sees a pill for their own post. Tapping the pill loads the new posts at the top in order without duplicates and scrolls to top; leaving the feed and returning unsubscribes/resubscribes with no stale pill. A failed pill refresh keeps the pill and shows a small toast.
17. **People and public profile:** the People tab lists every profile with avatar, name, `@username`, one-line bio, a "You" badge on my row and a chevron. Tapping a row opens `/u/[username]` sliding in from the right with no bottom nav, showing that person's header and posts newest-first (paginated, end marker after the last page; loading skeleton on slow loads; unknown usernames show "User not found" with a link to People). Likes and comments on those rows use the same optimistic actions; `...` appears only on my own posts; edit/logout are hidden. Back slides out to `/people` (browser back works too); a directly loaded `/u/[username]` back button also lands on `/people`.
18. **Profile tab, edit and logout:** `/profile` shows my avatar, name, handle, bio (or "No bio yet."), "Edit profile", "Log out" and my posts. The edit sheet caps name at 50 (empty rejected), bio at 160 with a counter, and accepts JPG/PNG/WebP up to 2 MB with preview and remove; invalid type/size and save failures show inline errors, buttons show loading states, and a failed save leaves the profile unchanged and cleans up the uploaded file. After saving, my card and my post rows update immediately and other accounts see the new name/bio/avatar; replacing or removing the avatar removes the old Storage file. "Log out" signs out and returns to `/login`.
19. **Welcome screen (phase C):** after signing in (or an immediate-session signup) the full-screen `#3390ec` welcome appears with the logo springing in (~400 ms), "welcome, {your display name}" fading up (~300 ms), a ~1.2 s hold, then a ~300 ms fade into the already-loaded feed — ~1.9 s total. The logo sits exactly where the splash logo was, and the splash does not appear under/over it. Tapping anywhere, pressing Enter/Space or Escape skips it immediately. Refreshing or moving between tabs does not replay it; logging out and back in does. An email-confirmation link lands on `/?welcome=1`, shows the same welcome (server-rendered, no splash) and cleans the URL. A profile with no display name shows just "welcome". With reduced motion the logo and text are static and the overlay simply disappears after the hold. Dark mode keeps the same blue screen with white text; long names wrap without moving the logo or overflowing.
20. **Multi-photo and video posts (phase D):** open the composer and pick 6 photos at once — only 5 are kept and an inline "You can add up to 5 photos." error appears; the previews show "5 of 5 photos", each has a 44 px remove button, Add photos and Add video are disabled at the limit, and removing one updates the count and clears the error. Attaching a video while photos exist is rejected; with no photos, pick an MP4/WebM up to 25 MB (invalid type/oversize show inline errors, preview plays locally with a remove button). Post: the sheet closes and the post appears on top with a 3-column 5-photo grid (or an inline video player with controls). Tap any photo to open the full-screen dark viewer at that photo; swipe left/right or use the arrows/arrow keys to move, the counter updates, Escape or × closes it (and Escape inside the viewer opened from the post screen closes only the viewer). The same grid renders in the post screen, on `/profile` and `/u/[username]`, and after a reload. Deleting the post removes the row, its `post_media` rows and all stored photo/video files. Reduced motion makes the viewer static; dark mode keeps the viewer dark. Existing single-image posts still display.

## Verification status and limitations

- `npm run typecheck` and `npm run build` pass (all routes dynamic).
- **Phase A (feed schema, applied live via SQL Editor):** migration parsed cleanly with `pgsql-parser` (54 statements + `get_feed` body) before being run on `hjfophaneotndhcubuag`.
- **Phase B1 (feed UI, verified live against the Supabase project on a local production build, real Chrome via Playwright):** the run passes all checks (103/103) across two signed-in identities in separate browser contexts, covering: header `<Logo />` + avatar link (44 px target, sticky + frosted), bottom nav labels/hrefs/active color/tap targets, empty state and its "Write a post" button, outside-tap closes the sheet, composer sheet animation/title/handle, 16 px textarea, Post disabled when empty, 2000-character counter, non-image and >5 MB rejection with inline errors (no preview), valid image blob preview + remove + re-add, upload to `<uid>/<uuid>.png` under `post-images`, post row rendering (name, `@username`, text-only without image, lazy 4:3 image), persistence after refresh; like optimistic 0→1, one `(post_id, user_id)` row (duplicate rejected with 409), unlike 1→0, intercepted failed like rolls back to 0 with a toast; a second user sees the post + image (CSP allows the Storage origin), likes it optimistically (count 2 after refresh), has no `...` on the first user's post, creates a text-only post that appears on top for the first user without `...`; database/RLS enforcement: B cannot delete A's post (0 rows), cannot edit A's post, even A cannot update a post, cannot insert a post or like as A (403), 3000-char and empty posts rejected by check constraints, `image_path` must be inside own folder, bio >160 rejected, username not updatable, Storage rejects non-image MIME and >5 MB, B cannot upload into A's folder (RLS), B cannot remove A's image; `...` sheet (options → confirm → Cancel keeps → Delete with "Deleting…" loading state → post/row/image removed, likes cascade); failed delete restores the post at its old position with an inline error; pagination with 25+ posts: first page 20 newest-first, RPC receives `p_limit: 21` + `p_before_created_at` cursor, failed pagination shows inline error, Retry re-requests (skeleton rows visible while delayed), all remaining posts load and "You're all caught up" appears; People/Profile placeholders with correct active tab, "Back to feed", header avatar → `/profile`, Feed tab back to `/`; dark mode tokens on body/sheet/textarea with flat rows; reduced motion disables sheet animations and closes instantly; zero console/page errors on every non-failure page. All test posts, likes and Storage files were removed afterwards (DB: 0 posts, 0 likes).
- **Phase B2 (comments, realtime pill, people, public profile, profile edit/logout — verified live against the Supabase project on a local production build, real Chrome via Playwright):** the run passes all checks (**162/162**) across two throwaway accounts in separate browser contexts: post screen slide-in/out timing, body lock, header/back/escape close, 16 px composer with 500-char cap/counter, whitespace send disable, optimistic add + failure rollback + restored draft + inline error, plain-text comment rendering (no HTML injection), persisted comments, delete-own via bottom sheet with "Deleting…" loading, failure rollback/inline error and success, like toggle inside the post screen updating the feed row, reply count reconciliation when the feed's cached count is stale; Realtime "1 new post"/"2 new posts" pill for the other user only, no auto-scroll, tap merging in order without duplicates and scrolling to top, failed refresh toast + retained pill + retry, unsubscribe on leaving/returning with no stale pill; people list data/header/tap targets/You badge, `/u/[username]` slide-in/out, header/back, view-only controls, newest-first posts, like failure rollback + toast + persistence, comment add/count persistence, pagination to 22 posts with end marker, browser back, cold deep-link back fallback to `/people`, unknown-user "User not found" screen and link, own `/u` view-only except own-post delete; `/profile` card, own post delete, edit sheet prefill/fonts/160-char bio cap + counter/empty-name validation; avatar JPG/PNG/WebP checks, invalid type and >2 MB inline errors, preview/remove/reselect, save loading state, failed PATCH leaving the profile intact and removing the uploaded file, successful save updating card + post rows immediately, HTML-escaped bio, uploaded avatar public 200, other user seeing updates, old avatar file deletion on replace and remove, clearing bio, logout + logged-out redirects for `/profile`, `/people`, `/u/[username]`; REST/RLS checks: comment as another user 403, >500-char and padded comments 400, cross-user comment delete 0 rows, cross-user profile PATCH returns no rows and changes nothing, username immutable, >160 bio 400, cross-user avatar upload denied, own upload accepted, cross-user storage delete blocked, own delete works; dark mode tokens on feed/post screen/sheet/people/pushed profile/edit sheet, reduced motion disables screen/sheet/pill motion and closes instantly, press transitions 0s; zero unexpected console/page errors. All B2 test posts, comments, likes, avatars and storage files were removed afterwards (DB: 0 posts, 0 comments, 0 likes; throwaway profiles restored).
- **Phase C (post-login/signup welcome screen — verified live against the Supabase project on a local production build, real Chrome via Playwright):** the run passes all checks (**45/45**): splash renders the shared blue `#3390ec` with the 112 px logo at (139, 306) and marks the tab; after login the welcome fills the 390×844 viewport at z-50 in `rgb(51,144,236)` with white text, greets `welcome, {display name}`, puts the logo at the exact splash position with `welcome-logo-in 0.4s` and the text on `welcome-text-in 0.3s` after `0.1s`, runs for ~1.9 s (measured 1911 ms), fades out over ≥250 ms, locks body scroll (wheel does not move the feed), and then releases the lock with a clean `/` URL and the pending marker consumed; the feed is already mounted behind the overlay and navigation works right after; tab navigation and refresh do not replay the welcome or splash; tap skip removes it in <30 ms and the feed is immediately clickable; Escape also skips; `/?welcome=1` server-renders the overlay (HTML contains the welcome + greeting and no splash), shows the blue welcome with no splash, cleans the URL to `/`, and refreshing afterwards does not replay it; reduced motion renders the logo and text with `animation: none`, keeps the design, removes it after the ~1.2 s hold and leaves the feed clickable; dark mode keeps the blue/white welcome; a 50-character display name is shown in full, wraps without moving the logo and causes no horizontal scroll (the name was restored); zero unexpected console or page errors. No posts or other data were created; the sweep confirmed the test accounts' posts/comments/likes unchanged (0 for A and B).
- **Phase D (multi-photo + video posts, photo viewer — migration applied live via SQL Editor; verified against the Supabase project on a local production build, real Chrome via Playwright):** `20261223000000_post_media.sql` was parsed with `pgsql-parser` before applying; the live checks pass **66/66** plus **8/8** touch-swipe checks. Covered: direct `INSERT` on `posts` is revoked (403) and `create_post` rejects >5 items, video+photo mixes, foreign-folder paths and empty posts; legacy single-image posts render after the `image_path` → `post_media` backfill; composer rejects invalid image types without previews, keeps the first 5 of 6 selected photos with the limit error, shows 5-of-5 / 4-of-5 counts, disables Add photos/Add video appropriately, has 44 px remove controls, rejects mixing a video while photos exist, and has no horizontal overflow with 5 previews; publishing 5 photos stores 5 ordered `post_media` rows under the author's folder, serves all 5 public files (200), renders the 3-column large-left grid in the feed, returns the ordered media array from `get_feed`, and all photos load; the viewer is a full-screen dark (`rgb(9,9,11)`) fixed overlay at z-50 with a 44 px close button, locks scroll, starts at the tapped photo, disables previous at the start, moves via next/prev/ArrowRight/ArrowLeft (track `translateX(-100%)`), shows descriptive alts/labels, closes on Escape restoring scroll and focus, and is static (`animation: none`, `transition: 0s`) under reduced motion while staying dark with white controls in dark mode; SSR reload, the post screen, `/profile` and `/u/[username]` all render the 5-photo grid and open the viewer at the tapped index, and Escape inside the viewer opened from the post screen does not close the post screen; deleting the post cascades its `post_media` rows and removes all 5 stored photos (public URLs stop returning 200) with the confirmation mentioning photos/video; video composer rejects non-video files, previews a local blob with controls/muted/playsInline, disables photo/video add buttons, publishes one `post_media` video row, serves the public video file (200), renders an inline `<video controls playsinline preload="metadata">` with accessible label that loads metadata and is playable (duration 1.05 s), survives SSR reload, and deleting it removes the stored video; a mobile touch run additionally verified the 3-photo grid layout, swipe left/right, edge resistance and vertical-drag rejection; zero console/page errors. All test posts/media/files were removed and the throwaway profiles restored afterwards.
- The full flow above was exercised end-to-end in a real Chrome browser against a local mock Supabase server (Auth + the few PostgREST endpoints the app uses), covering signup, both callback link styles, login/logout, resend countdown, duplicate/taken username, password reset (including same-password and expired links), dark mode, desktop and mobile layouts, reduced motion, and splash timing. That mock lived outside the repository and is not part of the project.
- **Against the live Supabase project** (`hjfophaneotndhcubuag`): the publishable key is wired in `.env.local`, the migration is applied (`is_username_available` responds, `profiles` is not readable by `anon`), **Site URL** is `https://tak-torng.vercel.app`, and the redirect allow-list covers `https://tak-torng.vercel.app/**`, `http://localhost:3000/**` and `http://localhost:3100/**`.
- **On the live Vercel deployment** (`https://tak-torng.vercel.app`): signup → home with name and username → logout → login → reset password → old password rejected → login with the new password, signed-in redirects, zero console errors, and `/logo.svg` were verified in a real Chrome browser. Server-rendered forms declare `method="post"` and their submit buttons stay disabled until hydration, so a click before hydration can never submit a password into the URL.
- **Email link flows (live, against the real project):** with custom SMTP temporarily pointed at an Ethereal test relay and the `token_hash` templates above, the password-recovery flow was exercised in real Chrome in both scenarios — the same browser that requested the link and a brand-new browser context (the "other device" case) — **7/7 checks each**: forgot-password neutral message → email link → `/reset-password` → password updated → home → old password rejected → new password logs in. Signup confirmation was exercised end-to-end (**11/11**): signup → `/check-email` → confirmation email → link opened in a fresh browser → home with name and username → reused link shows the inline "link expired" message → logout → login. Resend verification was exercised live too (**10/10**): 60s countdown → resend → second email → its link confirms the account in a fresh browser. Bad/missing tokens on both callbacks redirect to the inline "link expired" screens.
- **Final live email state:** Supabase's built-in SMTP is in use (no custom SMTP configured), so the `token_hash` templates are not saved - the project is back on the default `{{ .ConfirmationURL }}` templates. **Confirm email is OFF** (`mailer_autoconfirm = true`) so signup still signs users in while the built-in sender cannot reach arbitrary addresses; the built-in limit is 2 emails/hour and only organization team addresses receive mail. In this state a reset link works only in the same browser that requested it. To enable delivery to every user, device-independent links, and email confirmation: add custom SMTP credentials (see "Email delivery" above), re-save the two `token_hash` templates, set **Confirm email** on, and raise the email rate limit.
- **Security verification (live):** an automated real-Chrome smoke test against both a local production build and `https://tak-torng.vercel.app` passed **23/23**: all security headers present, `/robots.txt` disallow, `noindex`, signup → home → logout → wrong password inline error → login → forgot-password render, bad recovery token redirect with `no-store`/`no-referrer`, session cookies `Secure` + `SameSite=Lax`, and zero CSP or unexpected console errors. Password recovery was re-run after enabling `security_update_password_require_current_password` (temporary Ethereal relay + `token_hash` templates, brand-new browser context): **7/7** passed, so recovery sessions are correctly allowed to set a new password while normal sessions are not. The temporary relay and test accounts were removed afterwards.
- **Applied live config:** `password_min_length = 8`, `security_update_password_require_current_password = true`, `security_refresh_token_reuse_interval = 0`, `refresh_token_rotation_enabled = true`, `mailer_notifications_password_changed_enabled = true`, `external_anonymous_users_enabled = false`, `security_manual_linking_enabled = false`, `mailer_autoconfirm = true`, built-in SMTP. Database: `profiles` grants to `authenticated` are `SELECT` only, the only policy is the `SELECT` policy, and `anon` has no table privileges.
- **Plan limitations (Supabase Free):** HaveIBeenPwned leaked-password protection and session timebox/inactivity limits require Pro (`entitlement_required`), so they are off. MFA (TOTP) is enabled on the project but this app has no enrollment UI yet. The CSP keeps `'unsafe-inline'` for scripts because Next.js inlines its RSC bootstrap; tightening it further would need a nonce-based CSP in the proxy. Real email delivery still requires custom SMTP credentials as described above.
