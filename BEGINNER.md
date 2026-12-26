# LegalCaseleaf AI — Beginner Setup & Handover Guide

Welcome! This guide explains in plain language how to run **LegalCaseleaf AI** locally, connect Supabase and Gemini when you are ready, deploy safely, and troubleshoot common issues.

---

## 1. What Is Included Today (and One Honest Architecture Note)

LegalCaseleaf AI is built as a single full-stack TypeScript application with:
- **React 19 + Vite + Tailwind CSS v4** frontend in `src/`
- **Express server route handlers** in `server.ts` (handles auth, uploads, OCR/cleaning, hybrid search, citation verification, Gemini SDK calls, SSRF-safe web imports, and PDF/DOCX exports)
- **Supabase PostgreSQL + pgvector + Auth + private Storage** schema ready in `SETUP.sql`

> **Framework note:** Because this workspace started with an existing Vite + Express template (`vite.config.ts`, `index.html`, `src/main.tsx`), we preserved those existing files so the app builds and runs immediately here. All API handlers live cleanly under `/api/*` in `server.ts`. When you deploy to a host such as Vercel or Cloud Run, either deploy as a Node.js service (`npm run build && npm run start`) or port the `/api/*` handlers into Vercel Functions / Next.js App Router route handlers.

---

## 2. Four Environment Variables (In Exact Order)

Never paste API keys into chat or commit `.env` files to Git. Add these four variables in your hosting dashboard (for example **Vercel → Project Settings → Environment Variables**) or in a local `.env` file:

| Order | Variable Name | Visibility | What It Is |
| --- | --- | --- | --- |
| 1 | `NEXT_PUBLIC_SUPABASE_URL` | Public | Your Supabase Project URL (e.g. `https://xxxx.supabase.co`) |
| 2 | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Public | Your Supabase publishable / anon key |
| 3 | `SUPABASE_SECRET_KEY` | **Server-only** | Your Supabase service role / secret key (never expose to browsers) |
| 4 | `GEMINI_API_KEY` | **Server-only** | Your Google Gemini API key from Google AI Studio |

**What happens without live keys?**
- The app still builds and runs cleanly!
- Sign-in uses an isolated **Local Workspace** mode (scrypt-hashed passwords + strict per-user case isolation stored in `./data/`).
- Document upload, PDF/DOCX/XLSX parsing, noisy scan cleaning, duplicate detection, hybrid local search, exact quote verification, sample contradictory Indian arbitration case, and PDF/DOCX exports all work without keys.
- In **Settings → Connection**, the app clearly reports whether Supabase and Gemini are connected live or running in Local Workspace mode.

---

## 3. Setting Up Supabase (Fresh Database)

1. Create a free project at [supabase.com](https://supabase.com).
2. Open **SQL Editor → New Query**.
3. Copy the entire contents of `SETUP.sql` from this project root and click **Run**.
   - This enables `pgcrypto` and `vector` (pgvector).
   - Creates all tables (`profiles`, `cases`, `case_members`, `sources`, `source_versions`, `source_pages`, `evidence_chunks`, `ingestion_jobs`, `web_sources`, `chat_threads`, `chat_messages`, `saved_answers`, `research_templates`).
   - Turns on **Row Level Security (RLS)** so users can only see cases they belong to.
   - Creates the `match_evidence` hybrid vector + keyword search function.
   - Creates two **private** storage buckets: `legal-sources` and `legal-exports`.
4. Open **Authentication → URL Configuration**:
   - Set **Site URL** to your live app URL (e.g., `https://your-app.example.com`).
   - Add `<your-app-url>/` and `<your-app-url>/auth/callback` to **Redirect URLs**.
   - Email confirmation, sign-in, and password reset redirects automatically use this Site URL.
5. Copy your Project URL, Publishable Key, and Secret Key into your environment variables (never into chat).

---

## 4. Setting Up Gemini

1. Get a Gemini API key from Google AI Studio.
2. Add it as `GEMINI_API_KEY` in your server environment / Secrets panel.
3. Open **Settings** inside LegalCaseleaf AI:
   - Click **Discover Models** to list available Gemini models from the server.
   - Select your preferred model (defaults to `gemini-helium`).
   - Click **Test Connection** to verify live responses and see clear error messages if a key is missing, invalid, or rate-limited.

---

## 5. Background Jobs & Quotas

- Document ingestion runs through a **persistent, resumable job pipeline** (`queued → extracting → cleaning → indexing → ready / failed`).
- Each stage processes pages in bounded batches with up to 3 automatic retries.
- If a server restarts mid-job, click **Retry / Resume** in the Knowledge Base to continue from the last completed page.
- Recommended file limits (configurable in `server/config.ts`):
  - Max file size: `25 MB` per upload
  - Allowed types: PDF, DOCX, TXT, MD, CSV, XLSX, PNG/JPG/WEBP, MP3/WAV/M4A, MP4/WEBM
  - Website imports: public `http://` and `https://` URLs only (private/internal IP ranges such as `127.0.0.1`, `10.x.x.x`, `169.254.169.254`, `192.168.x.x` are strictly blocked).
- **Gemini quotas**: Free tier keys have lower requests-per-minute limits. If you see a `429 RESOURCE_EXHAUSTED` message, wait a minute or upgrade your key billing tier. Local keyword search remains available at all times when Gemini is unavailable.

---

## 6. Deployment Checklist (Do Not Auto-Deploy)

1. Confirm `.env` and `data/` are listed in `.gitignore` (no secrets or uploaded documents in Git).
2. Run locally:
   ```bash
   npm install
   npm run build
   npm run lint
   ```
3. Run the app:
   ```bash
   npm run start
   ```
4. Configure the 4 environment variables on your host.
5. Run `SETUP.sql` in Supabase and verify private storage buckets exist.
6. Test these end-to-end flows with your own test account:
   - Sign up / confirm email / sign in / password reset
   - Upload a clean PDF and a noisy scanned PDF
   - Ask a question in English, Hindi, and Hinglish
   - Click citations `[1]` to open the exact source passage / PDF page
   - Delete a source and confirm it disappears immediately from search and citations
   - Export a report to PDF and DOCX

---

## 7. Troubleshooting

- **"Gemini unavailable" in chat:** `GEMINI_API_KEY` is not set or the selected model returned an error. Open **Settings → Test Connection** to inspect the exact message, or switch to **Local Search** mode to query indexed text directly.
- **"Permission denied" or missing documents after switching accounts:** That is expected isolation! Each user only accesses cases where they are a member.
- **Website import blocked:** The target URL resolved to a private or local network address, or returned a non-public error/redirect. Only publicly reachable legal/court/government pages are permitted.
- **PDF highlight says "exact coordinate precision unavailable":** Scanned PDFs or plain-text extracts without embedded PDF text geometry still show the exact page and quote text; the viewer explicitly labels when bounding-box coordinates are unavailable rather than guessing.
- **Build fails mentioning `vite` or missing package:** Run `npm install` at the project root, then `npm run build`.
