# CutTheCrap Hiring Platform

A two-sided hiring platform that removes bias, noise, and friction from recruiting. Candidates and hirers interact through anonymous, structured profiles with no free text, no photos, and no demographic data. Both sides swipe on cards. A mutual match reveals contact details and the platform steps back.

## What It Does

- **Candidates** build structured profiles, complete MCQ and voice assessments, and swipe on roles
- **Hirers** post roles with custom questions, review candidates, and swipe on applicants
- **Matches** happen when both sides swipe yes, revealing full contact details instantly
- **Anti-discrimination** is enforced technically, not by policy. No demographic fields exist in the system

## Project Structure

```
candidate-app/          React Native (Expo) mobile app for iOS and Android
hirer-web/              Next.js web app for hirers
supabase/               Backend: PostgreSQL, Auth, Storage, Edge Functions, Realtime
  functions/            Serverless functions for assessments, matching, notifications
  migrations/           Database schema and RLS policies
```

## Tech Stack

- **Frontend (Candidates)** — React Native with Expo
- **Frontend (Hirers)** — Next.js
- **Backend** — Supabase (PostgreSQL, Auth, Storage, Realtime, Edge Functions)
- **External APIs** — OpenAI Whisper (voice transcription), Anthropic Claude (voice scoring), Expo Push (notifications)

## Key Features

- Structured profiles only (no free text, no photos)
- Timed MCQ assessments with tab-switch detection
- Voice note recording with AI scoring
- Tinder-style swipe UI for both sides
- Matching engine with bias-free ranking
- Realtime match notifications
- GDPR-compliant account deletion
- Audit trail for all decisions
- Row-level security on all database tables

## Getting Started

### Environment Variables

**hirer-web/.env.local**
```
NEXT_PUBLIC_SUPABASE_URL=your_supabase_url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key
```

**candidate-app/.env**
```
EXPO_PUBLIC_SUPABASE_URL=your_supabase_url
EXPO_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key
```

**Supabase Edge Functions** (set via Supabase dashboard or CLI)
```
SUPABASE_SERVICE_ROLE_KEY
OPENAI_API_KEY
ANTHROPIC_API_KEY
SENDGRID_API_KEY
EXPO_ACCESS_TOKEN
```

### Database Setup

Run migrations in order via Supabase dashboard SQL editor or CLI:

```bash
npx supabase db push
```

Migrations are in `supabase/migrations/` and must run in order:
1. `20240001000000_initial_schema.sql` — Core tables
2. `20240002000000_rls_policies.sql` — Row-level security
3. `20240003000000_voice_scorer_webhook.sql` — Voice scoring pipeline
4. Additional migrations as needed

### Candidate App

```bash
cd candidate-app
npm install
npm start
```

### Hirer Web

```bash
cd hirer-web
npm install
npm run dev
```

### Backend

Supabase is configured locally via `supabase/config.toml`. Edge Functions are in `supabase/functions/`.

## Core Flows

**Candidate Signup** — Email or Google OAuth, then structured profile form

**Assessment Gate** — MCQ test (90s per question, max 10 questions) + voice note (60s max)

**Swiping** — Candidates swipe on roles, hirers swipe on candidates in a review queue

**Match Reveal** — When both swipe yes, contact details appear instantly

**Notifications** — Push and email on match, application expiry warnings, new role matches

## Design Principles

1. Bias elimination is a technical constraint, not a policy
2. Anonymity until match (identity stored separately, joined only when matched)
3. Assessment gate enforces profile visibility (profiles invisible until assessments complete)
4. Structured data only (no free text anywhere)
5. Audit everything (all decisions logged with full inputs)

## Database

PostgreSQL with Row Level Security (RLS) on every table. Candidates can only access their own data. Hirers can only access their company's data. Identity data is never joined to candidate profiles unless a match exists.

## Deployment

Supabase handles hosting, auth, database, storage, and realtime. Edge Functions run on Deno. External APIs (Whisper, Claude, Expo Push) are called from Edge Functions with server-side API keys.

## Documentation

- `requirements.md` — Full feature requirements
- `design.md` — Architecture, data models, correctness properties
- `tasks.md` — Implementation tasks and status
