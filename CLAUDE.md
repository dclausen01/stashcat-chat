# CLAUDE.md — BBZ Chat

## Project Overview

`stashcat-chat` is a React 19 + TypeScript web chat client for Stashcat / schul.cloud (BBZ Rendsburg-Eckernförde). It wraps the `stashcat-api` library behind an Express 5 backend that acts as an authenticated proxy, bridging Stashcat's REST API and Socket.io realtime push to the browser via SSE.

- **Frontend**: React 19, TypeScript 5.9, Vite 8, Tailwind CSS v4
- **Backend**: Express 5, tsx (TypeScript runner), multer for uploads
- **Dependency**: `stashcat-api` as a local `file:../stashcat-api` package

---

## Environment Notes

**Bash-Ausgaben funktionieren nicht** in dieser Claude-Code-Umgebung — `Bash` liefert immer `(Bash completed with no output)`. Stattdessen immer mit temporären Dateien arbeiten:

```bash
some-command > /tmp/out.txt 2>&1   # dann mit Read lesen
```

**Build**: Mit `yarn` statt `npm` builden — `yarn build`. `npm run build` funktioniert nicht, weil das Projekt yarn als Paketmanager nutzt.

**Code-Verifikation**: Änderungen werden überprüft durch `yarn build` (muss fehlerfrei durchlaufen) und anschließend Live-Test auf dem Server, den der User durchführt. Kein automatischer Preview-Browser-Test.

**Production-Hosting**: Plesk-NodeJS-Plugin (Phusion Passenger) auf `chat.bbz-rd-eck.com`. App-Root liegt unter `/var/www/vhosts/bbz-rd-eck.com/chat.bbz-rd-eck.com`. Der Node-Prozess wird von Passenger verwaltet (Start/Restart über die Plesk-UI oder `touch tmp/restart.txt` im App-Root). Logs **nicht** an klassischen Plesk-Pfaden — siehe README-Abschnitt „Logs".

---

## Dev Commands

```bash
yarn start       # Start both frontend (port 5173) and backend (port 3001) concurrently
yarn dev         # Vite dev server only (frontend)
yarn server      # Express backend only (tsx server/index.ts)
yarn build       # tsc -b + vite build (production)
yarn preview     # Serve production build
yarn lint        # ESLint
```

The Vite dev server proxies `/backend/api/*` → `http://localhost:3001/api/*`.

---

## Architecture

### React + Express Proxy Pattern

```
Browser
  └── src/api.ts (fetch + Bearer token)
        └── POST/GET /backend/api/*
              └── Express server/index.ts (port 3001)
                    └── StashcatClient (stashcat-api)
                          └── api.stashcat.com / api.schul.cloud
```

- The backend holds one `StashcatClient` instance per user session (keyed by Bearer token).
- Sessions survive server restarts: serialized state is AES-256-GCM encrypted in `.sessions.json` via `server/session-store.ts`.
- E2E decryption is performed server-side (Node.js `crypto`); the browser always receives plaintext.
- Real-time push: `RealtimeManager` (Socket.io) → Express SSE → browser `EventSource`.

### Reply Messages

- When sending a reply, the frontend sets `reply_to_id` on the message options.
- The `stashcat-api` converts this to `reply_to` (Number) in the API request — **the stashcat backend expects `reply_to`, not `reply_to_id`**.
- The SSE echo returns `reply_to: null` for own messages, but `loadMessages()` returns the full `reply_to` object from the server.
- The SSE handler preserves `reply_to` from the existing message when the server returns null.
- The rendering code uses `messageMap` to resolve `reply_to.message_id` to the actual message for display in `ReplyQuote`.

### Message Sending Flow (SSE-basiert, kein Optimistic)

- `handleSend()` ruft `api.sendMessage()` auf und wartet auf das SSE `message_sync`-Event, das die echte Nachricht liefert. Es wird **kein** optimistisches Einfuegen mit temporaeren IDs verwendet.
- Drei Wege fuer Nachrichtenempfang:
  1. **SSE `message_sync`** (< 100ms) — primaerer Kanal fuer neue Nachrichten
  2. **`silentRefresh()`** — laedt fehlende Nachrichten bei Tab-Sichtbarkeit, SSE-Reconnect oder als 30s-Fallback-Polling
  3. **Periodisches Polling** (30–40s mit Jitter) — Safety-Net falls SSE Events verloren gehen
- Bei Sendefehlern wird eine Fehlermeldung angezeigt (5s sichtbar).

### Availability / Online Status

- Users have an **availability status** derived from their `status` text:
  - `"verfügbar"` → `availability: 'available'` (green pulsing dot)
  - `"Bitte nicht stören!"` → `availability: 'do_not_disturb'` (red dot)
  - Any other text → no dot (or gray fallback via `online` prop)
- The `ProfileModal` has two toggle buttons for availability. Clicking one calls `api.setOnlineStatus()` which sends the German status text to `/account/change_status`. The server parses the text to determine notification behavior.
- The **Avatar component** shows colored dots: green (pulsing) for available, red for DND. `availability` prop takes precedence over the legacy `online` boolean.
- The **Sidebar** shows availability dots on conversation avatars. The `online_status_change` SSE event updates availability in real-time for other users.
- OS notifications are shown via `useNotifications` hook only when the tab is hidden (`document.hidden`) and the setting is enabled.

### Session Token

- Generated at login (`crypto.getRandomValues`), returned as `{ token }` to the frontend.
- Stored in `localStorage` under key `schulchat_token`.
- Sent as `Authorization: Bearer <token>` on all API requests.
- Also accepted as `?token=<token>` query parameter for `EventSource` and file download URLs (which cannot set headers).
- Token payload contains either `securityPassword` (legacy login) or `privateKeyJwk` (device-to-device login).
- Sessions survive server restarts only if `SESSION_SECRET` env var is set; otherwise they are ephemeral.

---

## Key Files

```
src/
├── api/                            # Modular API client layer (barrel exports via index.ts)
│   ├── core.ts                     # HTTP helpers (get/post/put/patch/del), token management
│   ├── auth.ts                     # Login, phased login, logout, user, account, companies
│   ├── channels.ts                 # Channel CRUD, members, moderators, favorites, discovery
│   ├── conversations.ts            # Conversations CRUD
│   ├── messages.ts                 # Messages, likes, typing, flagging, video-meeting, upload
│   ├── files.ts                    # File browser, storage, quota, link preview, download URLs
│   ├── broadcasts.ts               # Broadcast CRUD, messages, members
│   ├── calendar.ts                 # Calendar events, RSVP, calendar channels
│   ├── notifications.ts            # Notifications, key-sync
│   ├── polls.ts                    # Polls CRUD, voting, archive, close
│   └── index.ts                    # Barrel exports — all modules re-exported here
├── types.ts                        # ChatTarget, LoginDevice, and other shared types
├── App.tsx                         # Root layout and panel orchestration
├── main.tsx                        # React entry point, context providers
├── pages/
│   └── LoginPage.tsx               # Multi-step login wizard (credentials → method choice → password or device code)
├── components/
│   ├── Sidebar.tsx                 # Channel/conversation list, search, resize (persistent width)
│   ├── SidebarHeader.tsx           # User avatar, name, action buttons (notifications, files, theme, settings, logout)
│   ├── SidebarFooter.tsx           # Broadcasts, calendar, polls footer buttons
│   ├── ChatItem.tsx                # Single chat list item (channel/conversation) with favorite toggle
│   ├── ChatView.tsx                # Message list, send bar, header toolbar, inline cards, date-range search, service link buttons
│   ├── MessageInput.tsx            # Text input, emoji picker, file picker, poll/event creation
│   ├── FileBrowserPanel.tsx        # File browser (folders, upload, download, rename, delete, preview)
│   ├── ChannelMembersPanel.tsx     # Channel member management
│   ├── ChannelDescriptionEditor.tsx# Inline description edit
│   ├── ChannelDropdownMenu.tsx     # Channel toolbar: info modal, markdown export, delete
│   ├── ChannelDiscoveryModal.tsx   # Discover and join public channels
│   ├── NewChannelModal.tsx         # Create channel form
│   ├── NewChatModal.tsx            # New direct message: user search
│   ├── CreatePollModal.tsx         # Create poll form with channel/conversation targeting
│   ├── CreateEventModal.tsx        # Create calendar event with preselected chat context
│   ├── PollsView.tsx               # Poll listing, detail view, voting, voter dropdown
│   ├── CalendarView.tsx            # Calendar (month/week), event detail, RSVP
│   ├── BroadcastsPanel.tsx         # Broadcast messages panel
│   ├── NotificationsPanel.tsx      # Notification center
│   ├── FavoriteCardsView.tsx       # Home view: favorite channels as cards
│   ├── ProfileModal.tsx            # User profile modal
│   ├── FolderUploadProgress.tsx    # Progress indicator for folder uploads
│   ├── LinkPreviewCard.tsx         # OG preview card for URLs in messages
│   ├── Avatar.tsx                  # Avatar with initials fallback
│   ├── SettingsPanel.tsx           # View toggle settings, notification settings
│   └── EmptyState.tsx              # No-chat-selected placeholder
├── context/
│   ├── AuthContext.tsx             # Auth state, login/logout, current user
│   ├── ThemeContext.tsx            # Dark/light toggle (class on <html>)
│   └── SettingsContext.tsx         # UI settings (bubble view, inline images, notifications)
├── hooks/
│   ├── useRealtimeEvents.ts        # SSE EventSource, dispatches events, reconnect detection
│   ├── useNotifications.ts         # Browser Notification API (OS notifications)
│   ├── useFaviconBadge.ts          # Canvas-based red badge on favicon
│   └── useFileSorting.ts           # File browser sorting logic (name, date, size)
└── utils/
    └── fileIcon.ts                 # Extension/MIME → icon name

server/
├── index.ts                        # All Express routes + SSE + realtime bridge + phased login endpoints
├── session-store.ts                # AES-256-GCM encrypted .sessions.json
└── token-crypto.ts                 # AES-256-GCM session token encryption/decryption (stateless)
```

---

## Tailwind CSS v4 Dark Mode

Tailwind v4 does not use `darkMode: 'class'` in a config file. Instead, dark-mode variants are written directly in CSS using the `@variant` directive:

```css
@variant dark (&:where(.dark, .dark *));
```

`ThemeContext` toggles the `.dark` class on the `<html>` element. All dark-mode styles use standard `dark:` Tailwind utilities, which resolve via the above `@variant` rule.

Do not add a `tailwind.config.*` file — v4 is config-file-free by default.

---

## API Layer

`src/api/` is the modular frontend HTTP client layer. All modules talk to the Express backend at `/backend/api` (dev) or `/api` (prod).

**Barrel exports**: `src/api/index.ts` re-exports everything from the sub-modules. Existing imports like `import * as api from '../api'` work unchanged. For better tree-shaking, import directly from a sub-module (e.g. `import { getChannels } from '../api/channels'`).

**Core module** (`api/core.ts`):
- HTTP helpers: `get<T>`, `post<T>`, `put<T>`, `patch<T>`, `del<T>`
- Token management: `persistToken`, `restoreToken`, `clearSession`, `getToken`, `isLoggedIn`

**Phased login functions** (for device-to-device key transfer):
- `loginCredentials(email, password)` — logs in without E2E, returns `preAuthToken`
- `loginFinalizeWithPassword(preAuthToken, securityPassword)` — unlocks E2E with password, returns session token
- `initiateDeviceKeyTransfer(preAuthToken)` — triggers Socket.io key transfer to existing devices
- `loginFinalizeWithDeviceCode(preAuthToken, code)` — decrypts received key with code, returns session token
- `persistToken(token)` — stores token in localStorage and module state

Key patterns:
- File operations that need `DELETE` or `PATCH` use the `del` / `patch` helpers from `core.ts`.
- `fileDownloadUrl(fileId, name)` and `fileViewUrl(fileId, name)` return URLs with `?token=` embedded, used directly as `<a href>` and `<iframe src>`.
- `uploadFile(type, targetId, file, text)` posts to `/upload/:type/:targetId` (sends file as message attachment).
- `uploadToStorage(type, typeId, file, folderId)` posts to `/files/upload` (file browser storage upload).

---

## Server Endpoints

All routes are under `/api/` prefix on port 3001.

| Method | Path | Description |
| ------ | ---- | ----------- |
| POST | `/api/login` | Login with security password (legacy), create StashcatClient, start realtime, return token |
| POST | `/api/login/credentials` | Login without E2E (email+password only), returns `preAuthToken` |
| POST | `/api/login/password` | Finalize login with security password using `preAuthToken` |
| POST | `/api/login/device/initiate` | Trigger device-to-device key transfer via Socket.io, returns immediately |
| POST | `/api/login/device/complete` | Finalize device login with 6-digit code, decrypts key locally, returns token |
| POST | `/api/logout` | Logout, destroy session |
| GET | `/api/me` | Current user info |
| GET | `/api/companies` | List companies |
| GET | `/api/channels/:companyId` | List subscribed channels |
| GET | `/api/channels/:channelId/members` | Channel member list |
| POST | `/api/channels/:channelId/invite` | Invite users to channel |
| DELETE | `/api/channels/:channelId/members/:userId` | Remove member from channel |
| POST | `/api/channels/:channelId/moderator/:userId` | Promote to moderator |
| DELETE | `/api/channels/:channelId/moderator/:userId` | Demote from moderator |
| PATCH | `/api/channels/:channelId` | Edit channel (description) |
| POST | `/api/channels` | Create new channel |
| GET | `/api/channels/:channelId/info` | Get full channel info (type, encryption, member count, description) |
| DELETE | `/api/channels/:channelId` | Delete channel |
| GET | `/api/companies/:companyId/members` | Company member list |
| POST | `/api/conversations` | Create encrypted conversation |
| GET | `/api/conversations` | List conversations |
| GET | `/api/conversations/:id` | Get single conversation with members |
| GET | `/api/messages/:type/:targetId` | Get messages (with auto-decrypt) |
| GET | `/api/messages/:type/:targetId/search` | Date-range message search (with E2E decrypt + optional text filter) |
| POST | `/api/messages/:type/:targetId` | Send message |
| DELETE | `/api/messages/:messageId` | Delete message |
| POST | `/api/messages/:messageId/like` | Like message |
| POST | `/api/messages/:messageId/unlike` | Unlike message |
| POST | `/api/messages/:type/:targetId/read` | Mark as read |
| POST | `/api/typing` | Forward typing indicator via Socket.io |
| GET | `/api/files/folder` | List folder contents |
| GET | `/api/files/personal` | List personal files |
| POST | `/api/files/delete` | Delete file(s) |
| POST | `/api/files/folder/create` | Create new folder |
| POST | `/api/folder/delete` | Delete folder |
| PATCH | `/api/files/:fileId` | Rename file |
| POST | `/api/files/upload` | Upload to file storage (multer) |
| GET | `/api/file/:fileId` | Download / view file (binary stream) |
| POST | `/api/upload/:type/:targetId` | Upload file as message attachment |
| GET | `/api/link-preview` | Fetch OG/meta preview for a URL |
| POST | `/api/video/start-meeting` | Start a Jitsi video meeting via Chat Bot |
| GET | `/api/conference/:chatType/:chatId` | Running LiveKit conference of a chat + participants (`room: null` if none) |
| POST | `/api/conference/:chatType/:chatId/join` | Join (or create) the chat's LiveKit conference → `{url, urlAllowed, token, e2eeKey, room}` |
| POST | `/api/conference/rooms/:roomId/invite` | Ring channel members (`{userIds}`) |
| POST | `/api/conference/rooms/:roomId/link` | Guest invite link for the conference |
| GET | `/api/calendar/events` | List calendar events by date range |
| GET | `/api/calendar/events/:id` | Get single calendar event |
| POST | `/api/calendar/events` | Create event (+ optional chat notification) |
| PUT | `/api/calendar/events/:id` | Edit event |
| DELETE | `/api/calendar/events/:id` | Delete event |
| POST | `/api/calendar/events/:id/respond` | RSVP (accepted/declined/open) |
| GET | `/api/calendar/channels/:companyId` | Channels with calendar events |
| GET | `/api/polls` | List polls (created/invited/archived) |
| GET | `/api/polls/:id` | Get poll detail with questions and answers |
| POST | `/api/polls` | Create poll (+ chat notifications) |
| DELETE | `/api/polls/:id` | Delete poll |
| POST | `/api/polls/:id/vote` | Submit vote |
| GET | `/api/notifications` | List notifications |
| GET | `/api/notifications/count` | Get unread notification count |
| DELETE | `/api/notifications/:notificationId` | Delete single notification |
| DELETE | `/api/notifications` | Delete all notifications (serial — no Stashcat bulk endpoint) |
| POST | `/api/key-sync/accept` | Accept E2E key sync request (encrypt + submit missing keys) |
| GET | `/api/events` | SSE stream for realtime events |

---

## Code Conventions

- **TypeScript strict mode** — no implicit `any`, no unchecked indexing.
- **Functional components only** — no class components.
- **React 19** — use standard hooks (`useState`, `useEffect`, `useCallback`, `useRef`, `useMemo`).
- API response shapes are typed via interfaces in `src/types.ts` (`User`, `Company`, `Channel`, `Conversation`). The `api/` module helpers (`get`, `post`, `del`, `patch`, `put`) return typed responses.
- Context values (e.g. `AuthContext`) are memoized with `useMemo` to prevent unnecessary re-renders.
- Use `clsx` for conditional class names.
- Icon imports come from `lucide-react` (tree-shaken per icon).
- Large components are decomposed into focused sub-components (e.g. `Sidebar` → `SidebarHeader`, `SidebarFooter`, `ChatItem`).

---

## Security Hardening

### SSRF Protection (Link Preview)

The `/api/link-preview` endpoint fetches arbitrary URLs to extract Open Graph metadata. To prevent Server-Side Request Forgery (SSRF), the endpoint:

1. **Validates the URL** against a blocklist of private/internal IP ranges (127.x, 10.x, 172.16-31.x, 192.168.x, 169.254.x, localhost, IPv6 loopback, fc/fd ranges).
2. **Uses `redirect: 'manual'`** instead of `redirect: 'follow'` to inspect redirect targets before following them.
3. **Re-checks the blocklist** on redirect targets to prevent DNS rebinding or redirect-based SSRF.

### Error Response Sanitization

Server error responses (`res.status(500).json(...)`) never include `stack` traces or internal error details beyond the error message. Stack traces are logged server-side via `debugLog()` for debugging but not exposed to clients.

### Unified Error Handling

All catch blocks in `server/index.ts` use the `errorMessage(err, fallback)` helper to safely extract error messages from unknown catch values. This replaces inconsistent patterns like `(e as Error).message` or inline ternaries, ensuring no stack traces leak to clients.

### Rate Limiting

`express-rate-limit` is applied to all `/api/` routes (120 requests per minute per IP). The SSE endpoint (`/api/events`) is exempt because it uses long-lived connections.

### Session Store File Locking

`session-store.ts` uses an async mutex (`withFileLock()`) to serialize all read-modify-write operations on `.sessions.json`, preventing race conditions when multiple concurrent requests save or delete sessions simultaneously.

---

### Iframe-Einbettung (Nextcloud-Integration)

Der Chat kann von fremden Origins per `<iframe>` eingebettet werden, damit er als
Menüeintrag in Nextcloud laufen kann (Ansatz analog zur Rocket.Chat-Integration:
Nextcloud liefert nur den Rahmen, die App bleibt diese Anwendung).

Gesteuert wird das in `server/index.ts` über zwei Env-Variablen:

| Variable | Wirkung |
|---|---|
| `NEXTCLOUD_URL` | Deren Origin darf den Chat automatisch einbetten (dieselbe Env, die auch WebDAV/OnlyOffice konfiguriert). |
| `FRAME_ANCESTORS` | Optionale weitere Origins, kommagetrennt (z. B. eine Test-Instanz). Ungültige Werte werden mit Warnung ignoriert. |

Verhalten:

- **Ohne** erlaubte Fremd-Origin bleibt alles wie vorher: CSP `frame-ancestors 'self'`
  plus `X-Frame-Options: SAMEORIGIN`.
- **Mit** mindestens einer Fremd-Origin wird `frame-ancestors` um diese erweitert und
  `frameguard` abgeschaltet. Das ist notwendig, weil `X-Frame-Options` keine Whitelist
  für Fremd-Origins kennt — ein `SAMEORIGIN`-Header würde den iframe unabhängig von der
  CSP blocken. Die Zugriffskontrolle liegt dann allein bei CSP `frame-ancestors`, das
  von allen aktuellen Browsern unterstützt wird.

Für den produktiven Einsatz empfiehlt sich zusätzlich, den Chat unter derselben Domain
wie Nextcloud zu reverse-proxien. Sonst partitionieren Chrome und Safari das
`localStorage` des Frames pro Top-Level-Site, und der Session-Token aus dem
Direktaufruf gilt im eingebetteten Chat nicht.

## Known Patterns

### isManager Detection

The Stashcat API does not return a clean `isManager: boolean` field. Manager status is detected by checking the `manager` field on a channel member object (not a `role` string from the API response). In `ChannelMembersPanel`, member objects returned by `getChannelMembers()` include a truthy `manager` field for moderators.

### File Listing

The folder listing API (`/folder/get`) returns either `content.file` (singular, one file) or `content.files` (array). The server normalizes this into `{ folder: [...], files: [...] }` before returning to the frontend, so `FileBrowserPanel` always receives an array.

### File Browser Tab Default

When the file browser is opened from a chat/channel (via the icon in the chat header), it **always defaults to the channel/conversation files tab** ("Dateien"), regardless of the previously persisted tab selection. The user can still manually switch to "Meine Dateien" via the tab bar. This is implemented by tracking the `chat.id` via a ref in `FileBrowserPanel` and resetting the tab to `'context'` whenever the chat changes.

### Realtime (SSE + Socket.io)

Two layers:

1. **Socket.io** (`RealtimeManager` from `stashcat-api`): connects to `push.stashcat.com` per session after login. Receives `message_sync` and `user-started-typing` events.
2. **SSE** (`/api/events`): the browser subscribes via `EventSource`. The server's `pushSSE()` helper fans out Socket.io events to all connected SSE clients for that session.

`useRealtimeEvents.ts` opens the `EventSource` and dispatches events to registered handler callbacks. It detects SSE reconnections via an `onopen` handler (which fires when EventSource successfully reconnects after a dropped TCP connection — e.g. after system standby in Electron/BBZ Cloud 2). When a reconnect is detected, it dispatches a synthetic `reconnect` event, allowing consumers (Sidebar, ChatView) to re-fetch missed data automatically.

E2E-encrypted `message_sync` events are decrypted by the server (using `getConversationAesKey()` or `getChannelAesKey()`) before being pushed over SSE.

### Browser OS Notifications

The app uses the browser Notification API (not push/service worker) to show OS-level notifications when new messages arrive while the tab is in the background:

- **Hook**: `useNotifications.ts` encapsulates permission management and `notify()` logic.
- **Permission**: Requested lazily on first `message_sync` event (not on app load) for better UX.
- **Display rules**: Only shown when `document.hidden === true`, `notificationsEnabled` setting is on, and permission is `'granted'`.
- **Tag**: Uses `tag: 'stashcat-msg'` so rapid messages replace each other instead of stacking.
- **Settings toggle**: "Desktop-Benachrichtigungen" in SettingsPanel, persisted in localStorage.
- **Favicon badge**: `useFaviconBadge.ts` draws a red dot with unread count on the favicon via Canvas overlay (independent of OS notifications).

### Video Meetings (Jitsi via Chat Bot)

Stashcat provides video conferencing via a built-in "Chat Bot". The integration automates this flow:

1. **User clicks the Video icon** in the chat header (available in both channels and conversations).
2. **Server sends `/meet`** to the Chat Bot's 1:1 conversation automatically.
3. **Server polls** for the bot's two response messages (invite link + moderator link), parsing `stash.cat/l/` URLs.
4. **Moderator link** opens in a new browser tab (Jitsi conference), or in an app window inside BBZ Cloud 2.
5. **Invite link** is posted as a formatted message in the current chat, rendered as a `VideoMeetingCard` with a "Jetzt beitreten" button.

Opening the moderator link (`src/lib/openWindow.ts`, `openInNewWindow()`):
- **Never use `window.open(url, '_blank', 'noopener')` when the result matters.** With `noopener`/`noreferrer`, `window.open` returns `null` per the HTML spec even when the tab opened. The overlay then claimed a popup blocker, and its "Jetzt beitreten" button opened the conference a second time.
- The helper opens without `noopener` and sets `opener = null` right away. A returned window means it opened.
- `null` is ambiguous: a popup blocker (no user activation after the long `await`), or BBZ Cloud 2, whose `setWindowOpenHandler` opens its own app window and answers `deny`. The helper tells these apart by focus: a new window blurs the page, a new tab hides it (2 s window). If the page had no focus beforehand, this can't be detected and the helper reports `false`.
- The overlay stays in its loading state until this is settled. Only when nothing opened does it switch to the `blocked` state with the link as a button.

### Videokonferenz (schul.cloud „rooms" / LiveKit)

schul.cloud has a second, newer conference system: LiveKit rooms (marketplace module `rooms`). BBZ Chat joins the same rooms as the official client, so participants from both clients meet in one room.

It has its **own header button** (camera icon `Video`, next to the Jitsi button `TvMinimalPlay`, which is unchanged). The button appears when (`useConferenceAccess` in `src/hooks/useConference.ts`, modeled on the official web client's chat head `showVoIPButtons`):
- `LIVEKIT_URL` is set on the server (`/api/config` → `livekitEnabled`).
- The chat is a **channel** whose company has `marketplace_modules` containing `rooms` (from `/company/member`; cached 5 min).
- **Starting** requires the company permission `create_conference_room` (official client: `new Permissions(company.permission)`, dispatched to the store for the active company). **Joining** a running conference is open to every member.
- Both lists are read with `toList()` (array, object values or comma string), like the official client's `for…in` over string values.
- The decision is logged once per company to the browser console (`[Konferenz] Schule „…“: Modul „rooms“ aktiv/fehlt …`), so "why is there no button?" can be answered without a debugger.
- Not in the Flutter WebView (`isMobileBridge()`; camera/mic not wired there yet), and only when the browser has WebRTC.

Stashcat API (`server/routes/conference.ts`):
- `/conference/get {chat_id, chat_type}` → `payload.room`, or a `not_found` error when nothing runs.
- `/conference/join {id}` → `access_token`.
- `/conference/create {chat_id, chat_type, encryption_type, encrypted_encryption_key, encrypted_encryption_key_iv}` → `conference_room` + `access_token`.
- `/conference/invite {room_id, user_ids, emails}` rings members or returns a guest `invite_url`.
- `/conference/list_participants {id, chat_id, chat_type}`.
- Room fields: `id, name, chat_id, chat_type, created_at, room_url, encryption_type, encryption_key, encryption_key_iv`.
- Realtime: socket events `livekit_room_started`, `livekit_participant_joined` and `livekit_participant_left` (payload `{room: {chat_id}, data}`) are forwarded to SSE. `useChannelConference` refetches the status on them, which drives the green "Konferenz läuft · N — Beitreten" pill in the chat header.

End-to-end encryption (`server/lib/livekit.ts`, must match the official client byte for byte):
- Room key = 32 random bytes, encrypted with **AES-CBC** under the chat's AES key and a random 16-byte IV, both base64 (`encryption_type: shared_key`).
- The server decrypts it on join and hands the browser `e2eeKey` = **base64 of the raw 32 bytes**. The browser passes that *string* to `ExternalE2EEKeyProvider.setKey()`; LiveKit derives the media key from it via PBKDF2. Passing raw bytes instead would produce a different key.
- Encrypted chat → encrypted room. An encrypted room is never downgraded: without the chat key, joining fails.
- If two people create a room at the same time, the server uses the returned room's key, not its own.
- The official client's console shows the same sequence as ours (`setting up e2ee` → `set shared key {index: undefined}` → `updated e2ee enabled status … true`), which is a quick check when debugging interop.

`LIVEKIT_URL` and CSP:
- `room_url` is only known at join time, but CSP `connect-src` is fixed at page load. So the server is configured via `LIVEKIT_URL` (comma-separated; `wss://*.host` wildcards OK). Each entry allows `wss://` + `https://` for that host.
- schul.cloud currently uses `wss://poa.meet.stashcat.com`.
- If a `room_url` is not covered, `/join` returns `urlAllowed: false` and logs a warning; the UI then tells the user to have the admin add it.

Frontend:
- `ConferenceProvider` (`src/context/ConferenceContext.tsx`, wraps `<App />` in `main.tsx`) holds the one active conference. It lazy-loads `ConferenceView`, so livekit-client is only fetched on first join. Switching to another chat's conference asks for confirmation.
- `src/components/conference/`:
  - `ConferenceLobby`: camera preview, mic/cam choices persisted in localStorage.
  - `ConferenceView`: lobby → connect → room → ended (German disconnect reasons, "Erneut beitreten").
  - `ConferenceRoom`: grid, or focus layout for a pinned tile / screen share; minimizable to a corner window while chatting.
  - `ConferenceParticipantsPanel`: list, ring members, copy invite link.
  - `ConferenceDeviceMenu`: switch mic/cam/speaker.
  - `conferenceUtils.ts`: non-component helpers.
- E2EE worker: `import E2EEWorker from 'livekit-client/e2ee-worker?worker'` (Vite worker import; no COOP/COEP needed).

Chat Bot suppression:
- The bot's conversation is **filtered from the sidebar** (GET `/api/conversations` strips it).
- Bot messages are **suppressed from SSE** (realtime `message_sync` events from the bot conversation are dropped).
- Bot discovery result is cached per session in `botCache`.

Key components:
- `server/index.ts`: `findChatBot()`, `POST /api/video/start-meeting`, `isBotConversation()`, `isBotMessage()`
- `src/api.ts`: `startVideoMeeting(targetId, targetType)`
- `src/components/ChatView.tsx`: Video button in header, `VideoMeetingCard` component, `isVideoMeetingMessage()` detector

### Panel Toggle Behavior

All sidebar panels (Settings, FileBrowser, Broadcasts, Notifications, Profile, Calendar, Polls) follow a toggle pattern: first click opens, second click closes. This is implemented by capturing the current state *before* calling `closeAllPanels()`, then only opening if it wasn't already open. Calendar and Polls toggle `activeView` between `'chat'` and their respective view.

### Persistent Sidebar Widths

Both the left sidebar and right file browser panel widths are persisted in `localStorage`:
- `schulchat_sidebar_width` (default: 360px, range: 200–480px)
- `schulchat_filebrowser_width` (default: 384px, range: 280–600px)

Saved on `mouseup` after resize, restored on component mount.

### Polls (Create, Vote, Notify)

Polls are created via `CreatePollModal` (accessible from the paperclip dropdown in `MessageInput`). The server creates the poll, invites channels/conversations, publishes it, and sends notification messages to all targets. These messages embed a `[%poll:ID%]` marker that `ChatView` detects via `isPollInviteMessage()` and renders as a `PollInviteMessage` card. Clicking the card navigates to the poll in `PollsView`.

Voter names are visible based on poll `privacy_type`:
- `open`: names visible to everyone
- `hidden`: names visible to poll creator only
- `anonymous`: no names shown

The voter dropdown uses a React Portal (`createPortal`) to render into `document.body`, avoiding clipping by `overflow` containers.

### Calendar Events (Create from Chat)

`CreateEventModal` is a standalone component used both from `CalendarView` and from the paperclip dropdown in `MessageInput`. When opened from a chat, `preselectedChat` auto-selects:
- **Channel**: Category set to "Channel", channel pre-selected in `inviteChannelIds`
- **Conversation**: Category set to "Persönlich", members loaded via `GET /api/conversations/:id` and pre-selected as `inviteUserIds`

After creation, the server sends a notification message to the source chat with a `[%event:ID%]` marker. `ChatView` detects this via `isCalendarEventMessage()` and renders a `CalendarEventCard`.

### File Preview on Click

Files in the FileBrowser can be opened with a single click on the card/row for known previewable formats. The `canPreview()` function checks MIME type (image, PDF, text, audio, video). Images open in the lightbox, PDFs in an iframe modal, others in a new browser tab. Ctrl/Cmd+Click still toggles multi-selection. Action buttons (Download, Rename, Delete) use `e.stopPropagation()` to prevent preview.

### Service Link Buttons in Channel Header

Channel descriptions can contain links to school services. `extractServiceLinks()` in `ChatView.tsx` parses the description and detects URLs matching these patterns:

| URL prefix | Button label | Color | Icon |
|---|---|---|---|
| `https://moodle.bbz…` | Moodle | Orange | GraduationCap (lucide) |
| `https://portal.bbz…` | Moodle | Orange | GraduationCap (lucide) |
| `https://bbb.bbz…` | BBB | Blue | "B" text |
| `https://bbzrdeck.taskcards…` | TaskCards | Teal | "T" text |

Detected links — and any text preceding them on the same segment — are stripped from the visible description. Since channel descriptions are always single-line, the regex `[^\n]*URL` effectively removes all text before the URL up to the line start. Any text appearing *after* a service URL remains in the description. Colored `<a>` buttons appear in the channel header toolbar, opening the link in a new tab.

### Notifications (Stashcat API)

Stashcat's notification API uses `POST` for all endpoints (not REST-style GET/DELETE):

| Stashcat Endpoint | Parameter | Response |
|---|---|---|
| `POST /notifications/get` | `{ limit, offset }` | `{ notifications: [...], count }` |
| `POST /notifications/count` | `{}` | `{ count }` |
| `POST /notifications/delete` | `{ notification_id }` | `{ success: true }` |

**Important**: There is **no bulk delete endpoint**. "Delete all" must be implemented as serial individual deletions. The server's `DELETE /api/notifications` endpoint handles this by fetching all notifications and deleting them one by one.

The parameter name is **`notification_id`** (not `id`), verified against the original Stashcat web client. The server route logs all notification operations for debugging.

### Date-Range Message Search

ChatView includes a date-range search mode that queries the Stashcat `/search/messages` endpoint directly (not wrapped by `stashcat-api`). The server endpoint `GET /api/messages/:type/:targetId/search` calls `client.api.post('/search/messages', data)` with `createAuthenticatedRequestData()`, then E2E-decrypts results using the same pattern as the regular messages endpoint.

**Query parameters:** `startDate` (Unix ts), `endDate` (Unix ts), `query` (optional text filter), `offset`, `limit`.

**UI flow:** Calendar icon in the search bar toggles `dateSearchMode`. Two `<input type="date">` fields + "Suchen" button trigger the search. Results appear in a compact list below the search bar. Clicking a result replaces the message view with search results and scrolls to the selected message. A banner with "Zurück zur aktuellen Ansicht" restores the normal view.

**State management:** `savedMessagesRef` preserves the current messages/hasMore/offset before replacing with search results. `restoreMessages()` restores them or calls `loadMessages()` as fallback.

### Session Restore on Server Restart

At startup, `server/index.ts` loads `.sessions.json` via `session-store.ts` and restores each serialized `StashcatClient` via `StashcatClient.fromSession()`. It then calls `unlockE2E()` using the stored security password (or `unlockE2EWithPrivateKey()` if the session was created via device-to-device transfer) and reconnects the `RealtimeManager`. Clients whose sessions are no longer valid on the Stashcat server will silently fail and be dropped.

### File Upload (Resumable Chunked Upload)

Stashcat uses a two-step resumable upload API:

**Step 1: `POST /file/create_upload_context`** (URL-encoded)
- Request fields: `filename`, `mime`, `filesize`, `num_total_chunks`, `chunk_size`, `folder_type`, `folder_type_id`, `folder_id` (optional), plus auth fields (`client_key`, `device_id`, `identifier`)
- Response: `{ identifier: "..." }` — a unique upload identifier

**Step 2: `POST /file/upload_chunk`** (Multipart/form-data)
- Request fields: `client_key`, `device_id`, `identifier`, `current_chunk_number`, `current_chunk_size`, plus file chunk
- File field name: `-` (literal dash), Content-Type: `application/octet-stream`
- Response: `{ status: { value: "OK" } }` or final response with `{ payload: { file: FileInfo } }`

**Important:** The `folder_*` fields are ONLY sent in step 1. Step 2 only needs the `identifier` to associate the chunk with the upload context.

The implementation in `stashcat-api/src/files/files.ts` uses the `form-data` package for correct multipart encoding in Node.js. Native Node.js `FormData`/`Blob` may not produce compatible output.

---

## Bash Commands

When using Bash tool on Windows, output may not be captured directly. Always redirect output to a temporary file and read it with the Read tool:

```bash
# Good: Redirect to temp file
some_command > /tmp/output.txt 2>&1

# Then read the output
# Read /tmp/output.txt
```

---

## Device-to-Device E2E Key Transfer (Reverse-Engineered)

### Overview

Users can log in on a new device without entering their security password by having an already logged-in device (e.g., mobile app) confirm the login via a 6-digit code.

### Protocol Discovery (2026-04-11)

The flow was reverse-engineered by observing the official `schul.cloud` web client's Socket.io traffic:

1. **`loginWithoutE2E`** — New device logs in with email/password only (no `securityPassword`)
2. **Socket.io connect** to `push.stashcat.com` — sends `userid` (auto by RealtimeManager)
3. **`new_device_connected`** — Server sends this event back, confirming auth. Contains `device_id` and `ip_address`
4. **`key_sync_request`** — Client emits: `socket.emit('key_sync_request', own_device_id, own_client_key)`
   - First param: the new device's `device_id`
   - Second param: the new device's `client_key` (NOT the target device's ID)
   - The push server forwards this to all existing devices of this user
5. **Target device shows 6-digit code** — After user confirms on mobile, the mobile wraps the KEK and uploads the encrypted key
6. **`key_sync_payload`** — Server sends back to the new device:
   ```json
   {
     "device_id": "<target_device_id>",
     "payload": {
       "encrypted_private_key_jwk": {
         "ciphertext": "<base64>",
         "iv": "<base64>",
         "key_derivation_properties": {
           "salt": "<base64>",
           "iterations": 650000,
           "prf": "sha-256"
         }
       }
     }
   }
   ```
7. **Decrypt** — KEK = PBKDF2(code, salt, iterations, 32, sha256), then AES-256-CBC decrypt ciphertext with KEK → RSA private key JWK

### Critical Findings

| Finding | Detail |
|---------|--------|
| `key_sync_request` params | `(own_device_id, own_client_key)` — NOT target device IDs |
| `new_device_connected` | Signals that existing devices came online, NOT our new device |
| `encrypted_private_key_jwk` | Is a JSON **object** (with ciphertext, iv, etc.), not a string |
| Socket auth order | Must wait for `new_device_connected` before emitting `key_sync_request` |
| Push server routing | Forwards `key_sync_request` to ALL existing devices automatically |
| 6-digit code | Never sent to server — used locally for PBKDF2 KEK derivation |

### Implementation in stashcat-chat

**Server-side flow** (`server/index.ts`):
1. `POST /api/login/credentials` → `loginWithoutE2E` → creates preAuth cache entry
2. `POST /api/login/device/initiate` → fire-and-forget Socket.io connection to push.stashcat.com, emits `key_sync_request`, payload stored asynchronously in preAuth cache
3. `POST /api/login/device/complete` → polls cache (up to 30s) for `encryptedKeyData`, decrypts with code via PBKDF2, creates session with `privateKeyJwk`
4. `POST /api/login/password` → legacy password flow (alternative to device flow)

**Session token** (`server/token-crypto.ts`):
```typescript
interface SessionPayload {
  deviceId: string;
  clientKey: string;
  baseUrl: string;
  securityPassword?: string;     // Legacy password flow
  privateKeyJwk?: RsaPrivateKeyJwk; // Device-to-device flow
}
```

**`getClient()` branching**: On session restore, checks `securityPassword` first, then `privateKeyJwk`, calling `unlockE2E()` or `unlockE2EWithPrivateKey()` accordingly.

### Dependencies

- `stashcat-api` must have the following methods:
  - `loginWithoutE2E({email, password})` — login without E2E unlock
  - `unlockE2EWithPrivateKey(jwk: RsaPrivateKeyJwk)` — unlock E2E with pre-decrypted JWK
  - `exportPrivateKey(): RsaPrivateKeyJwk | undefined` — export decrypted JWK
- `RsaPrivateKeyJwk` type imported from `stashcat-api`

### Frontend Flow (`src/pages/LoginPage.tsx`)

Multi-step wizard state machine:
1. **credentials** → E-Mail + Passwort → "Weiter" → `loginCredentials()` → method-choice
2. **method-choice** → Two buttons: "Mit Verschlüsselungspasswort" or "Durch ein anderes Gerät"
3. **password-entry** → Verschlüsselungspasswort → `loginFinalizeWithPassword()` → done
4. **code-entry** → 6-digit code → `loginFinalizeWithDeviceCode()` → done

The device flow button immediately triggers `initiateDeviceKeyTransfer()` (server connects to push.stashcat.com, emits `key_sync_request`) and switches to code entry. The user confirms on their mobile device, enters the code, and the server decrypts the key locally.

---

## Notifications Panel — Klickbare Event- und Poll-Benachrichtigungen (2026-04-13)

### Problem
Event-Notifications (Termine) wurden im NotificationsPanel als "Umfrage" angezeigt und waren nicht klickbar. Poll-Notifications waren klickbar, öffneten aber nur die Poll-Übersicht, nicht die spezifische Umfrage.

### Ursache
`formatPollNotification()` in `NotificationsPanel.tsx` identifizierte jedes Objekt mit `{ id, name, creator }` als Umfrage — was auch auf Calendar-Events zutrifft. Der Content-Parser prüfte Events nicht vor Polls.

### Architektur des Fixes

**Pattern:** `idToOpen`-Prop ähnlich wie bei `PollsView` (`pollIdToOpen`), jetzt auch für `CalendarView` (`eventIdToOpen`).

```
NotificationsPanel (Klick auf Event-Notification)
  └── onOpenEvent(eventId)  ← extrahiert ID aus n.event.id
        └── App.tsx: setEventIdToOpen(id) + setActiveView('calendar')
              └── CalendarView(eventIdToOpen)
                    └── useEffect: findet Event in events[] → setSelectedEvent(evt)
                          └── Event-Detail-Modal öffnet sich automatisch
```

### Geänderte Dateien

| Datei | Änderung |
|-------|----------|
| `NotificationsPanel.tsx` | `formatEventNotification()` hinzugefügt (prüft auf `start`/`end`/`location`); Events vor Polls prüfen; Props `onOpenPoll`, `onOpenCalendar`, `onOpenEvent`; Click-Handler mit ID-Extraktion |
| `CalendarView.tsx` | Props `eventIdToOpen`/`onEventOpened`; useEffect öffnet `selectedEvent`-Modal wenn ID matcht |
| `App.tsx` | State `eventIdToOpen`, Funktion `openEvent(eventId)`, Props an CalendarView + NotificationsPanel |

### Erkennungslogik: Event vs. Poll

| Kriterium | Event | Poll |
|-----------|-------|------|
| `start` / `end` / `location` vorhanden | ✅ | ❌ |
| `options` / `votes` / `status` vorhanden | ❌ | ✅ |
| `device_id` / `app_name` vorhanden | ❌ (Device-Objekt) | ❌ (Device-Objekt) |

---

## Notification Types (2026-04-14)

Das NotificationsPanel (`NotificationsPanel.tsx`) verwendet eine `TYPE_MAP` zur Zuordnung von Server-Notification-Types zu deutschen Labels und Icons:

### Poll / Survey Types

| Type | Label | Icon | Beschreibung |
|------|-------|------|--------------|
| `poll_invited` | Einladung zu einer Umfrage | 🔵 BarChart3 | Nutzer wurde zu einer Umfrage eingeladen |
| `poll_answered` | Neue Antwort auf deine Umfrage | 🟢 BarChart3 | Jemand hat auf eine Umfrage des Nutzers geantwortet |
| `survey_invite` | Einladung zu einer Umfrage | 🔵 BarChart3 | Alternative Umfrage-Einladung |
| `survey_created` | Neue Umfrage erstellt | 🔵 BarChart3 | Eigene Umfrage wurde erstellt |
| `survey_changed` | Umfrage aktualisiert | 🟡 BarChart3 | Umfrage wurde bearbeitet |
| `survey_published` | Umfrage veröffentlicht | 🟢 BarChart3 | Umfrage ist jetzt aktiv |
| `survey_closed` | Umfrage beendet | ⚪ BarChart3 | Umfrage wurde geschlossen |

**Wichtig:** `poll_answered` wurde am 2026-04-14 hinzugefügt, da der Server zwei separate Notifications sendet:
1. `poll_invited` — bei Einladung zur Umfrage
2. `poll_answered` — wenn jemand auf die Umfrage antwortet

Beide werden im Panel korrekt mit unterschiedlichen Labels angezeigt (nicht dedupliziert).

### Formatierungs-Logik

Die Content-Formatierung (`formatNotificationContent`) unterscheidet Objekt-Typen anhand charakteristischer Felder:

- **Polls**: `privacy_type`, `start_time`/`end_time`, `hidden_results`
- **Events**: `start`/`end`/`location` (nicht `start_time`/`end_time`)
- **Devices**: `device_id`, `app_name`
- **Channels/Gruppen/Companies** (`describeNamedObject`): Objekte mit `name`. Die Art
  ergibt sich aus Begleitfeldern — `unique_identifier`/`encrypted`/`visible`/`writable`/
  `channel_id`/`group_id` → Channel, `user_count`/`create_channel` → Gruppe,
  `domain`/`quota` → Organisation.
- **Nutzer**: `first_name`/`last_name`

`formatNotificationContent(content, type)` bekommt den Notification-Type mit, weil
Mitgliedschafts-Meldungen (`membership_granted`, `membership_revoked`,
`membership_expired`, `membership_request_declined`, …) im `content` nur das betroffene
Channel-/Gruppenobjekt liefern — der Satz („Du wurdest dem Channel „X" hinzugefügt.")
lässt sich erst aus Type **und** Content bilden. `KIND_NOUNS` hält dafür die
Artikelformen, damit Dativ und Akkusativ je nach Objektart stimmen.

**Kein JSON mehr als Fallback.** Unbekannte Content-Objekte landen in
`formatGenericObject()`, das bis zu drei skalare Felder als „Label: Wert" ausgibt und
technische Felder (`*_id`, `image`, `type`, `key`, `hash`, `signature`, `token`)
überspringt. Vorher wurde an dieser Stelle `JSON.stringify()` angezeigt — sichtbar z. B.
bei `membership_granted`, das in keiner `TYPE_MAP` stand.

---

## Admin-Bereich: Nutzerverwaltung (`/manage/*`)

Die Company-Administration nutzt die `/manage/*`-Endpunkte der Stashcat-API.
Diese sind in `stashcat-api` **nicht** gewrappt — die Routen sprechen sie direkt
über `client.api.post()` an (Pattern wie `server/routes/calls.ts`).

Die vollständige API-Oberfläche inkl. Request-Parameter ist in
`docs/schulcloud-api-reference.md` dokumentiert (statisch aus dem offiziellen
schul.cloud-Webclient extrahiert, 318 Endpunkte).

### Rechte-Modell

`POST /manage/get_users_permissions` liefert `payload.permissions` als **flaches
Array von snake_case-Strings** (z. B. `admin_list_users`, `admin_add_users`,
`admin_delete_user_devices`). Es gibt kein `isAdmin`-Flag — Admin-Status wird
daraus abgeleitet, ob mindestens ein `admin_*`-Recht vorliegt.

| Ebene | Datei | Aufgabe |
|---|---|---|
| Server | `server/lib/admin.ts` | Rechte laden + 5-Min-Cache pro Session/Company, `requirePermission()`-Middleware, Sortier-Whitelist |
| Server | `server/routes/admin.ts` | Alle `/api/admin/*`-Routen |
| Client | `src/api/admin.ts` | Typisierter HTTP-Client |
| Client | `src/hooks/useAdminAccess.ts` | Einmalige Rechte-Auflösung pro Session (modulweit gecached) |
| Client | `src/components/AdminView.tsx` | Liste, Filter, Sammelaktionen |
| Client | `src/components/AdminUserModal.tsx` | Anlegen/Bearbeiten, Konto-Aktionen, Geräte |

**Wichtig:** Die Rechteprüfungen im Frontend blenden nur UI aus. Die
Autorisierung passiert serverseitig in `requirePermission()` — jede schreibende
Route hängt dahinter und antwortet sonst mit 403.

### Admin-Routen

| Method | Path | Recht |
|---|---|---|
| GET | `/api/admin/permissions/:companyId` | — (jeder darf die eigenen Rechte lesen) |
| GET | `/api/admin/roles/:companyId` | `admin_view_company_roles` |
| GET | `/api/admin/available-roles/:companyId` | `admin_list_users` |
| GET | `/api/admin/users/:companyId` | `admin_list_users` |
| POST | `/api/admin/users/:companyId` | `admin_add_users` |
| POST | `/api/admin/users/:companyId/bulk/activate` | `admin_add_users` |
| POST | `/api/admin/users/:companyId/bulk/deactivate` | `admin_delete_users` |
| POST | `/api/admin/users/:companyId/bulk/delete` | `admin_delete_users` |
| POST | `/api/admin/users/:companyId/bulk/roles` | `admin_edit_company_roles` |
| GET/PATCH/DELETE | `/api/admin/users/:companyId/:userId` | `admin_list_users` / `admin_rename_users` / `admin_delete_users` |
| POST | `/api/admin/users/:companyId/:userId/admin` | `admin_rename_users` |
| POST | `/api/admin/users/:companyId/:userId/read-only` | `admin_rename_users` |
| POST | `/api/admin/users/:companyId/:userId/invite` | `admin_add_users` |
| GET | `/api/admin/users/:companyId/:userId/devices` | `admin_list_user_devices` |
| DELETE | `/api/admin/users/:companyId/:userId/devices[/:deviceId]` | `admin_delete_user_devices` |

### Fallstricke

- **Route-Reihenfolge**: Die `bulk/*`-Routen müssen vor `/:userId` registriert
  werden, sonst matcht der Parameter sie weg.
- **`deviceID`**: `/manage/remove_device` erwartet das Feld tatsächlich in
  camelCase — als einziges im gesamten `/manage/*`-Namespace.
- **`expiry_set`**: erwartet den *String* `"null"`, wenn der Filter aus ist —
  nicht `null`.
- **Array-Parameter** (`user_ids`, `role_ids`, `sorting`, `status`, `roles`)
  gehen als JSON-Strings raus; `client.api.post()` serialisiert Arrays
  automatisch, sie werden also als echte Arrays übergeben.
- **Nutzer-Status**: Es gibt kein Status-Feld. `active` (Unix-Zeitstempel)
  gesetzt **und** `deactivated === null` bedeutet "aktives Mitglied";
  `active === null` heißt "eingeladen, noch nicht aktiviert".
- **Keine Gesamtzahl**: `/manage/list_users` liefert kein Total, daher
  Pagination per "volle Seite zurückbekommen = es gibt wahrscheinlich mehr".

### Aufbau der Oberfläche

`AdminView` ist seit der Gruppenverwaltung nur noch eine **Hülle mit Tab-Navigation**.
Sie löst Company-Kontext und Rechte einmal über `useAdminAccess` auf und reicht beides
an die Tabs weiter. Ein Tab erscheint nur, wenn mindestens eines der zugehörigen Rechte
vorliegt; bei nur einem sichtbaren Tab wird die Tab-Leiste ausgeblendet.

| Datei | Inhalt |
|---|---|
| `AdminView.tsx` | Hülle: Kopfzeile, Tab-Leiste, Rechte-Gating |
| `AdminUsersTab.tsx` | Nutzerliste, Filter, Sammelaktionen |
| `AdminUserModal.tsx` | Nutzer anlegen/bearbeiten, Konto-Aktionen, Geräte |
| `AdminGroupsTab.tsx` | Gruppenliste, Suche, Sortierung |
| `AdminGroupModal.tsx` | Gruppe anlegen/bearbeiten, Mitgliederpflege |

### Gruppen-Routen

| Method | Path | Recht |
|---|---|---|
| GET | `/api/admin/groups/:companyId` | `admin_view_company_groups` |
| POST | `/api/admin/groups/:companyId` | `admin_edit_company_groups` |
| PATCH/DELETE | `/api/admin/groups/:companyId/:groupId` | `admin_edit_company_groups` |
| GET | `/api/admin/groups/:companyId/:groupId/members` | `admin_view_company_groups` |
| POST/DELETE | `/api/admin/groups/:companyId/:groupId/members` | `admin_edit_company_groups` |

Beim Hinzufügen und Entfernen heißt das Feld **`users`** (nicht `user_ids`) — anders als
bei den Nutzer-Sammelaktionen, die `user_ids` erwarten.

### Unscharfe Suche ist Serververhalten

`/manage/list_users` kennt genau **einen** Suchparameter (`search`), und der Stashcat-Server
matcht darauf **unscharf**: Die Suche nach „Krey" liefert auch Krebs, Krehmke, Kremer und
Kretschmer. Das ist kein Fehler im Client — der offizielle Webclient verhält sich identisch,
sein einziger clientseitiger Filter greift auf `status`, nicht auf die Suche.

`AdminUsersTab` trennt die Antwort deshalb in **„Genaue Treffer"** (Name oder E-Mail
enthalten den Begriff wörtlich, Diakritika normalisiert) und **„Ähnliche Treffer"**.
Hartes Filtern wäre die Alternative gewesen, würde aber die Blätterfunktion beschädigen:
Sie leitet aus `users.length < PAGE_SIZE` ab, ob es eine weitere Seite gibt, weil die API
keine Gesamtzahl liefert.

### Channel-Routen (companyweit)

Diese Routen arbeiten über den `/manage/*`-Namespace und zeigen dem Admin **alle**
Channels der Company — auch solche, in denen er selbst kein Mitglied ist. Das ist der
Unterschied zu `server/routes/channels.ts`, das den eigenen Mitgliedschaften folgt.

| Method | Path | Recht |
|---|---|---|
| GET | `/api/admin/channels/:companyId` | `admin_list_channels` |
| GET | `/api/admin/channels/:companyId/count` | `admin_list_channels` |
| POST | `/api/admin/channels/:companyId` | `admin_create_company_channels` |
| PATCH | `/api/admin/channels/:companyId/:channelId` | `admin_edit_channels` |
| DELETE | `/api/admin/channels/:companyId/:channelId` | `admin_delete_channels` |
| POST | `/api/admin/channels/:companyId/visibility` | `admin_edit_channels` |
| GET | `/api/admin/channels/:companyId/:channelId/members` | `admin_list_channels` |
| POST | `/api/admin/channels/:companyId/:channelId/moderators` | `admin_edit_channels` |
| GET | `/api/admin/channels/:companyId/:channelId/statistics` | `admin_list_channels` |

Fallstricke:

- **Passwort beim Bearbeiten**: `password` wird nur mitgeschickt, wenn das Feld gefüllt
  ist. Ein leeres Feld würde sonst ein bestehendes Channel-Passwort entfernen.
- **`/manage/edit_channel` verlangt `type` und `message_ttl` immer.** Der offizielle
  Client schickt beide bei jedem Aufruf mit; fehlen sie, antwortet die API mit
  `missing_values`. Der Typ wird **nicht geraten** — ein falscher Wert würde einen
  verschlüsselten Channel in einen offenen verwandeln. Das Formular reicht den
  bestehenden Typ durch; fehlt er, holt die Route ihn über `getChannelInfo` und bricht
  sonst mit 400 ab.
- **`visible` als Filter**: Nur mitschicken, wenn wirklich gefiltert werden soll — ein
  mitgesendetes `false` schränkt die Liste sonst ungewollt ein.
- **Feldnamen**: Sichtbarkeit nimmt `channel_ids` (Plural), Moderatoren nehmen `user_ids`.
  Die Gruppen-Endpunkte nehmen dagegen `users`.
- **`/manage/list_channel_members` verlangt `filter`.** Der offizielle Client übergibt ihn
  an *jeder* Aufrufstelle (`go.Members` bzw. eine Auswahl daraus). Ohne ihn antwortet die
  API mit `missing_values` — irreführend, weil der Fehler nach einem fehlenden Pflichtfeld
  an ganz anderer Stelle aussieht. Gültige Werte: `members`, `members_only`,
  `membership_requested`, `membership_pending`, `managers` (`normalizeMemberFilter()`).
- **Moderatorstatus** steht wie überall im `manager`-Feld des Mitglieds, nicht in einem
  eigenen Flag (siehe „isManager Detection").
- **Mitglieder ein-/ausschreiben** hat *keinen* `/manage/*`-Endpunkt — auch die offizielle
  Admin-Oberfläche kann dort nur Moderatorenrechte setzen. Wir nutzen den regulären
  Einladungsweg (`/channels/createInvite`, `/channels/removeUser`). Dessen Grenzen siehe
  „Channel-Einladungen" weiter unten: eine Einladung ist keine Mitgliedschaft, und in
  verschlüsselte Channels kann nur einladen, wer selbst den Chat-Schlüssel hat.
- **Ganze Gruppe einschreiben**: ebenfalls kein nativer Endpunkt. `POST
  /api/admin/channels/:companyId/:channelId/members/group` löst die Gruppe serverseitig
  über `/manage/list_users_by_group` auf, filtert bereits vorhandene Mitglieder heraus und
  lädt den Rest gesammelt ein. Die Antwort meldet `invited` und `skipped` zurück.
- **`createInvite` erwartet Objekte mit Public Key**, wenn der Channel verschlüsselt ist —
  im offiziellen Client bricht der Aufruf sonst ohne Request ab. `stashcat-api` sendet
  reine IDs; falls Einladungen in verschlüsselte Channels scheitern, liegt es daran.

---

## Share-Links für Dateien (`/share/*`)

Öffentliche Links auf Dateien der Stashcat-Dateiablage. Nicht von `stashcat-api`
gewrappt — `server/routes/shares.ts` spricht die Endpunkte direkt an.

| Method | Path | Stashcat-Endpunkt |
|---|---|---|
| GET | `/api/shares?fileId=…` | `/share/get` |
| POST | `/api/shares` | `/share/create` |
| DELETE | `/api/shares` | `/share/delete` |
| POST | `/api/shares/status` | `/share/revoke` bzw. `/share/reactivate` |

Antwortform (gegen den Webclient verifiziert): `payload.share` mit `id`, `file_id`,
`folder_id`, `status`, `key`, **`url`** (der teilbare Link), `created`, `created_by`,
`protected` (Passwort gesetzt), `views`, `downloads`.

Fallstricke:

- **Beide Zielfelder immer senden.** Die API adressiert über `file_id` *und* `folder_id`
  gleichzeitig — für eine Datei ist `folder_id` null und umgekehrt. Genau so macht es
  der offizielle Client.
- **Leerantwort erkennen.** `/share/get` liefert auch ohne existierenden Share ein
  `payload.share`-Objekt. Nur wenn es eine `id` hat, ist es ein echter Share.
- **Company-Einstellung `share_links`.** Sind Share-Links für die Company abgeschaltet,
  antwortet die API mit einem Fehler. Der wird durchgereicht und im Modal angezeigt.

UI: `src/components/fileBrowser/ShareLinkModal.tsx`, erreichbar über das Link-Symbol
in der Dateizeile. Der Slot heißt `onShareLink` und ist bewusst getrennt von `onShare`
— letzteres teilt eine Nextcloud-Datei *in einen Chat*, nicht per öffentlichem Link.

---

## Lesebestätigungen, Dateisuche, Übersetzung

Drei kleinere Funktionen, deren Antwortformen gegen den offiziellen Webclient
verifiziert sind — die Feldnamen weichen jeweils von der naheliegenden Vermutung ab.

| Funktion | Stashcat-Endpunkt | Antwortfeld |
|---|---|---|
| Wer hat gelesen | `/message/list_message_seen_users` | `payload.message_seen_users` |
| Anzahl Leser | `/message/get_message_seen_users_count` | `payload.message_seen_count` |
| Dateisuche | `/search/files` | `payload.results` |
| Ordnersuche | `/search/folders` | `payload.results` |
| Übersetzung | `/translate/auto` | `payload.translation` |

Fallstricke:

- **Route-Reihenfolge in `messages.ts`.** Die `/messages/:messageId/*`-Routen müssen
  **vor** den generischen `/messages/:type/:targetId`-Routen stehen. Sonst matcht Express
  `/messages/123/seen` als `type=123`, `targetId=seen` und ruft `getMessages` auf — sichtbar
  als API-Fehler `no_source_defined – source kind is undefined`. Derselbe Fallstrick wie bei
  den `bulk/*`-Admin-Routen.
- **`searchtag`, nicht `search`.** Die Dateisuche nennt ihren Parameter anders als
  alle `/manage/list_*`-Endpunkte.
- **Einträge der Leseliste** haben `user_id` (nicht `id`), dazu `first_name`,
  `last_name`, `image`, `deleted` und `time` in Unix-Sekunden.
- **Suche liefert dieselbe Form wie das Ordner-Listing.** `GET /api/files/search`
  fasst Datei- und Ordnersuche zu `{ folder, files }` zusammen, damit `ListView` und
  `GridView` ohne Sonderfall damit umgehen. Genau so macht es der offizielle Client
  (`filesAndFolders()`).
- **Nextcloud kennt diese Suche nicht** — das Suchfeld erscheint dort nicht.

UI-Muster: `SeenByBadge` und `TranslateButton` liegen in `src/components/chat/` und
folgen bewusst dem Aufbau von `LikeBadge` (Popover, Laden erst beim Öffnen, Ergebnis
danach im State). Die Übersetzung ersetzt den Nachrichtentext **nicht** — das Original
bleibt stehen, damit Zitieren und Kopieren weiter den Originaltext liefern.

---

## Rollen und Rechte (`/permissions/*`)

Vierter Tab im Admin-Bereich. Rechte sind ein **flaches Array von snake_case-Strings** —
dieselbe Form wie bei `get_users_permissions`.

| Method | Path | Stashcat-Endpunkt |
|---|---|---|
| GET | `/api/admin/roles/:companyId` | `/permissions/get` → `payload.roles` |
| POST | `/api/admin/roles/:companyId` | `/permissions/create` |
| PATCH | `/api/admin/roles/:companyId/:roleId` | `/permissions/edit` |
| DELETE | `/api/admin/roles/:companyId/:roleId` | `/permissions/delete` |

Rollenmodell: `id`, `name`, `company_id`, `editable`, `global`, `permissions`, `time`.

Fallstricke:

- **`isGlobal` ist camelCase** — als einziger Parameter in diesem Namespace. Alle
  anderen Felder sind snake_case.
- **`editable: false` kennzeichnet Systemrollen** (`{{admins}}`, `{{user}}`, `{{guests}}`,
  `{{inviter}}`, `{{basicadmins}}`). Die API lehnt Änderungen daran ab; das UI zeigt sie
  deshalb nur an und blendet Löschen aus.
- **Unbekannte Rechte nicht verschlucken.** `src/lib/permissionLabels.ts` kennt die 37
  Schlüssel aus dem Webclient mit deutschen Bezeichnungen und Gruppierung.
  `buildPermissionGroups()` hängt Schlüssel, die die API zusätzlich liefert, als Gruppe
  „Weitere Rechte" an — sonst gingen sie beim Speichern verloren, weil das Formular nur
  die angezeigten Häkchen zurückschickt.
- **Selbstaussperrung möglich.** Wer sich `admin_edit_company_roles` entzieht, kommt nicht
  mehr in diesen Tab. Das Modal weist darauf hin.

---

## Signierung von Chat-Schlüsseln

Stashcat hält pro Nutzer **zwei** RSA-4096-Schlüsselpaare: eines zum
Verschlüsseln (RSA-OAEP, `public_key`) und eines zum Signieren (RS256,
`public_signing_key`). `stashcat-api` kennt nur das erste — `client.signData()`
signiert daher mit dem *falschen* Schlüssel. Für Chat-Schlüssel darf es nicht
mehr verwendet werden.

`server/lib/signing.ts` beschafft den privaten Signierschlüssel selbst:

1. `POST /security/get_private_key {type:'signing', format:'jwk'}` →
   `payload.keys.private_key` (ein **JSON-String**) mit
   `{ ciphertext, iv, encryptedKEK, encryption_func }`
2. `encryptedKEK` per RSA-OAEP mit dem privaten *Verschlüsselungs*schlüssel
   entpacken (`client.exportPrivateKey()`) — **`oaepHash: 'sha1'`**, weil der
   Webclient den Schlüssel mit `hash: "SHA-1"` importiert
3. `ciphertext` per AES-256-CBC mit diesem KEK entschlüsseln → Signier-JWK

Signiert wird `<encryptedKeyBase64>$<unique_identifier>[$<expiry>][$<memberId>…]`
mit SHA-256, Ausgabe hex. **`unique_identifier`, nicht die numerische Chat-ID.**
Mitglieder-IDs nur bei Konversationen (dedupliziert, numerisch sortiert, eigene
ID inklusive); Channels ohne. Vollständige Herleitung: `docs/signing-keys.md`.

Fehlt der Signierschlüssel, wird **unsigniert** gesendet statt falsch signiert —
so verhält sich der Originalclient ebenfalls.

| Method | Path | Zweck |
|---|---|---|
| GET | `/api/security/signing-status` | Diagnose: Schlüssel vorhanden, passt er zum hinterlegten Public Key, Fingerprint |
| POST | `/api/channels/:channelId/keys` | Verteilt den Channel-Schlüssel signiert an Nachzügler (ohne `userIds`: an alle, denen er laut Server fehlt) |

---

## Channel-Einladungen (`/channels/createInvite`)

`server/lib/channel-invite.ts` baut `ChannelsService.createChannelInvite` des
Webclients nach. Drei Dinge weichen von der naheliegenden Annahme ab:

- **`users` ist eine Liste von Objekten**, nicht von IDs:
  `[{ id, key, expiry, userVerified, signature? }]`. `stashcat-api` schickt blanke
  IDs — bei verschlüsselten Channels kommt so nie ein brauchbarer Schlüssel an.
  Bei klassisch verschlüsselten Channels (`type: "closed"`, `encrypted: true`)
  wird der Chat-Schlüssel pro Empfänger verschlüsselt und signiert mitgegeben;
  beim neueren Typ `"encrypted"` (Megolm) und bei offenen Channels ist `key: null`.
- **`payload.success` prüfen.** `api.post` wirft nur bei `status.value !== "OK"`.
  Der Server kann mit OK antworten und trotzdem `success: false` melden — ohne die
  Prüfung meldet die Oberfläche Erfolg, obwohl nichts passiert ist.
- **Eine Einladung ist keine Mitgliedschaft.** Eingeladene sind *ausstehend*
  (`addPendingMembersTemp` im Original) und tauchen in `/manage/list_channel_members`
  **nicht** auf, bis sie annehmen. Ein erfolgreicher Aufruf sieht sonst wirkungslos
  aus — die Oberfläche muss das sagen.

**Grenze, die kein Client umgehen kann:** In einen Ende-zu-Ende-verschlüsselten
Channel kann nur einladen, wer selbst den Chat-Schlüssel besitzt, also Mitglied ist.
Der offizielle Client arbeitet dort ausschließlich auf `this.chat` — dem geöffneten,
eigenen Channel. Fehlt der Schlüssel, bricht er ohne Request ab. Wir werfen an der
Stelle eine `InviteError` mit Erklärung statt einer stillen Erfolgsmeldung.

### Selbsteinschreiben von Admins

Es gibt keinen `/manage/*`-Endpunkt für Channel-Mitgliedschaft. Der wirksame Weg ist
**`/channels/join`** — und zwar unabhängig davon, ob man vorher Mitglied war; der
Beitritt ist ja gerade das Mittel, es zu *werden*.

| Method | Path | Zweck |
|---|---|---|
| GET | `/api/admin/channels/:companyId/:channelId/access` | `{ member, encrypted, hasKey, canInvite }` |
| POST | `/api/admin/channels/:companyId/:channelId/self-enroll` | Moderatorstatus + `joinChannel`, danach Zustand nachlesen |
| DELETE | `/api/admin/channels/:companyId/:channelId/self-enroll` | Moderatorstatus entziehen + `quitChannel` |

Am Livetest verifiziert:

- **`set_channel_moderator_status` legt *keine* Mitgliedschaft an.** Der Server nimmt
  den Aufruf mit `success: true` an und trägt trotzdem niemanden ein. Der Aufruf bleibt
  drin, weil er den Moderatorstatus setzt, ist aber nicht der Hebel für Mitgliedschaft.
- **Ein Beitritt in einen geschlossenen Channel wird zur Anfrage, nicht zur
  Mitgliedschaft.** `joinChannel` wirft dabei *keinen* Fehler. Der Beitretende steht
  danach unter `membership_requested` bzw. `membership_pending` — unter `members`
  erscheint er erst, wenn ein Moderator bestätigt. Ohne diese Unterscheidung sieht ein
  erfolgreicher Antrag aus wie „nichts passiert"; `membershipState()` geht deshalb alle
  drei Töpfe durch.

**Einschreiben allein reicht bei verschlüsselten Channels nicht.** Der Chat-Schlüssel
liegt nur bei den Mitgliedern; ein frisch eingeschriebener Admin bekommt ihn erst,
wenn ein bestehendes Mitglied ihn per Key-Sync freigibt. Deshalb meldet `self-enroll`
`hasKey` zurück, und `AdminChannelModal` blendet die Einladefelder erst ein, wenn
`canInvite` erfüllt ist — statt Bedienelemente anzubieten, die nichts bewirken.
