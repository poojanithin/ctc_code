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
- **External APIs** — Deepgram (voice transcription), Anthropic Claude (voice scoring + CV extraction), Expo Push (notifications)

## Key Features

- Structured profiles only (no free text, no photos)
- CV upload with Claude-powered structured data extraction (skills, projects, experience timeline — no personal data stored)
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
ANTHROPIC_API_KEY
DEEPGRAM_API_KEY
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
4. `20240004000000_role_expiry_cron.sql` — Role expiry scheduler
5. `20240005000000_assessments_mcq_answers.sql` — MCQ answer storage
6. `20240006000000_assessment_gate_trigger.sql` — Assessment gate
7. `20240007000000_application_expiry_cron.sql` — Application expiry scheduler
8. `20240008000000_candidate_deactivation_cron.sql` — Inactivity deactivation
9. `20240009000000_skills_lookup.sql` — Skills reference data
10. `20240010000000_candidates_insert_policy.sql` — Candidate RLS insert
11. `20240011000000_roles_candidate_read_policy.sql` — Role read policy
12. `20240012000000_voice_scorer_cron.sql` — Voice scorer polling cron
13. `20240013000000_candidates_selectivity_score.sql` — Selectivity score column
14. `20240014000000_cv_extraction_fields.sql` — CV extraction fields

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

Deploy all edge functions:

```bash
npx supabase functions deploy
```

## Core Flows

**Candidate Signup** — Email or Google OAuth, then structured profile form

**CV Upload** — Optional PDF upload on the profile screen. Claude extracts skills, projects, and experience timeline. Raw PDF is never stored. Extracted data is shown for candidate review before saving. Re-uploads trigger a 48-hour cooldown before the updated profile goes live in new role queues.

**CV-Driven Onboarding** — New candidates are presented with a CV upload screen as the first step. Claude extracts all profile fields (name, category, skills, experience, city, links, projects). The candidate reviews and edits every field before confirming. A "Fill manually instead" option routes to the existing structured form.

**Assessment Gate** — MCQ test (90s per question, max 10 questions) + voice note (60s max). Both must complete before the candidate appears in any hirer's review queue.

**Swiping** — Candidates swipe on roles, hirers swipe on candidates in a review queue ranked by skills overlap, MCQ score, voice score, and selectivity.

**Match Reveal** — When both swipe yes, contact details appear instantly on both sides.

**Notifications** — Push and email on match, application expiry warnings, new role matches.

## Design Principles

1. Bias elimination is a technical constraint, not a policy
2. Anonymity until match (identity stored separately, joined only when matched)
3. Assessment gate enforces profile visibility (profiles invisible until assessments complete)
4. Structured data only (no free text anywhere)
5. Audit everything (all decisions logged with full inputs)
6. No raw files stored beyond processing (voice audio deleted after transcription, CV never stored)

## Database

PostgreSQL with Row Level Security (RLS) on every table. Candidates can only access their own data. Hirers can only access their company's data. Identity data is never joined to candidate profiles unless a match exists.

The voice scorer job queue uses `voice_score_jobs` table with pg_cron polling every minute as a reliable fallback trigger.

## Edge Functions

| Function | Purpose |
|---|---|
| `auth-signup` | Candidate and hirer signup, disposable email blocking |
| `profile-upsert` | Save candidate structured profile |
| `cv-extract` | PDF upload, Claude extraction, structured data return |
| `role-post` | Post a role with MCQ and voice questions |
| `swipe-candidate` | Record candidate swipe, trigger matching engine |
| `hirer-decision` | Record hirer yes/no, trigger match on mutual yes |
| `mcq-assessment` | Serve and score MCQ assessments |
| `mcq-tab-flag` | Record tab-switch events during MCQ |
| `voice-upload` | Upload voice recording, enqueue scoring job |
| `voice-scorer` | Transcribe (Deepgram) + score (Claude), update assessment |
| `matching-engine` | Eligibility check and ranking for review queue |
| `notification-worker` | Push and email notifications |
| `question-bank` | CRUD for MCQ and voice questions |
| `application-withdraw` | Candidate withdraws an application |
| `application-expiry` | Expire pending applications after 72 hours |
| `role-expiry` | Deactivate roles after 7 days |
| `candidate-deactivation` | Deactivate inactive candidates after 30 days |
| `account-delete` | GDPR hard delete of candidate data |

## Deployment

Supabase handles hosting, auth, database, storage, and realtime. Edge Functions run on Deno. External APIs (Deepgram, Claude, Expo Push) are called from Edge Functions with server-side API keys only.

## Documentation

- `requirements.md` — Full feature requirements
- `design.md` — Architecture, data models, correctness properties
- `tasks.md` — Implementation tasks and status
