# Wealth Vault API

Node.js + Express + MongoDB backend for the Wealth Vault app. It handles accounts, shared family vaults, gold, silver and FD records, and photo and document uploads.

## Setup

```bash
cd backend
npm install
cp .env.example .env      # skip if .env already exists
# open .env and set MONGODB_URI (and JWT_SECRET if empty)
npm run dev               # auto-restarts on changes
# or: npm start
```

Check that it's running at http://localhost:4000/api/health:

```json
{ "status": "ok", "db": "connected", "ready": true }
```

The server starts listening right away, even while MongoDB is still connecting. During that time, data routes return `503 DB_NOT_READY` and the app retries them.

### Environment variables (`.env`)

| Name | Required | Notes |
| --- | --- | --- |
| `MONGODB_URI` | yes | Atlas: `mongodb+srv://USER:PASS@CLUSTER.mongodb.net/wealth-vault?retryWrites=true&w=majority` |
| `JWT_SECRET` | yes | Long random string. Changing it logs everyone out. |
| `JWT_EXPIRES_IN` | no | Default `90d` |
| `PORT` | no | Default `4000` (hosts like Render set this for you) |
| `CORS_ORIGINS` | no | `*` or a comma-separated list. Only matters for web builds. |
| `MAX_UPLOAD_MB` | no | Max size per photo or document. Default `5`. |

### MongoDB Atlas (free tier)

1. Create a free M0 cluster.
2. Under **Database Access**, add a user with a password.
3. Under **Network Access**, allow `0.0.0.0/0`. Free hosts don't have fixed IPs.
4. Click **Connect → Drivers** and copy the connection string into `MONGODB_URI`. Put a database name (for example `wealth-vault`) before the `?`.

## Connecting the app

In `wealth-vault/.env`:

```
EXPO_PUBLIC_API_URL=http://<your computer's LAN IP>:4000   # phone on the same Wi-Fi
# Android emulator: http://10.0.2.2:4000
# Deployed:         https://your-service.onrender.com
```

Restart `npx expo start` after changing it. Release APK/IPA builds need an **https** URL, because Android and iOS block plain http.

## Deploying (Render free tier)

1. Push the repo to GitHub and create a **Web Service** on Render.
2. Set Root directory to `backend`, Build command to `npm install`, and Start command to `npm start`.
3. Add `MONGODB_URI` and `JWT_SECRET` as environment variables.
4. Put the Render URL into `EXPO_PUBLIC_API_URL`.

**Cold starts:** free services sleep after about 15 minutes idle, and Atlas M0 can also take a while to accept the first connection. The first request can take 30–60 seconds. The app expects this:

- It retries requests for up to 2 minutes.
- It shows a full-screen "Waking up your vault" screen with progress on first load, or a small "Connecting to server…" banner when cached data is already on screen.
- It keeps showing cached data while offline.
- Creates are idempotent (`clientId`), so a retried save never makes duplicates.

## Families and roles

Every user belongs to exactly one family vault. All records belong to the vault, so everyone in it sees the same data.

| Role | Can see | Add / edit / delete records | Invite code | Manage members, rename, clear all |
| --- | --- | --- | --- | --- |
| `owner` | ✓ | ✓ | ✓ (can regenerate) | ✓ |
| `member` | ✓ | ✓ | ✓ (view / share) | |
| `viewer` | ✓ | | | |

- Registering without an invite code creates a new vault, and you become its owner.
- Registering with an invite code, or using **Family vault → Join another vault**, joins that vault as a `member`. The owner can switch anyone to `viewer` (read-only).
- Changing your password signs out every other device.

## API overview

All routes are under `/api`. Every route except health, register and login needs `Authorization: Bearer <token>`.
Errors look like `{ "error": { "code": "SOME_CODE", "message": "Readable text", "details": … } }`.

| Method | Path | Who |
| --- | --- | --- |
| GET | `/health` | anyone (no DB needed) |
| POST | `/auth/register` `{name,email,password,familyName?|inviteCode?}` | anyone |
| POST | `/auth/login` `{email,password}` | anyone |
| GET / PATCH | `/auth/me` | signed in |
| POST | `/auth/change-password` `{currentPassword,newPassword}` | signed in |
| GET | `/family` (family + members) | signed in |
| PATCH | `/family` `{name}` | owner |
| POST | `/family/invite-code` | owner |
| POST | `/family/join` `{inviteCode, discardCurrent?}` | signed in |
| POST | `/family/leave` | member / viewer |
| PATCH | `/family/members/:id` `{role}` | owner |
| POST | `/family/members/:id/transfer` | owner |
| DELETE | `/family/members/:id` | owner |
| GET | `/records` (all metals + FDs) | signed in |
| POST / PUT / DELETE | `/metals`, `/metals/:id` | owner / member |
| POST / PUT / DELETE | `/fds`, `/fds/:id` | owner / member |
| DELETE | `/records` (clear vault) | owner |
| POST | `/files` (multipart `file`) → `{id}` | owner / member |
| GET | `/files/:id` | signed in, same family |
