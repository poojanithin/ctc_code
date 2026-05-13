# CutTheCrap Hiring Platform

A two-sided hiring platform that removes bias, noise, and friction from recruiting. Candidates and hirers interact through anonymous, structured profiles with no free text, no photos, and no demographic data. Both sides swipe on cards. A mutual match reveals contact details and the platform steps back.

## What It Does

- **Candidates** build structured profiles, complete MCQ and voice assessments, and swipe on roles
- **Hirers** post roles with custom questions, configure matching weights, review candidates, and swipe on applicants
- **Matches** happen when both sides swipe yes, revealing contact details via masked email relay
- **Anti-discrimination** is enforced technically, not by policy. No demographic fields exist in the system
- **Ghost job prevention** ensures every listed role is actively hiring with auto-expiry, repost gates, and accountability scoring

## Project Structure

```
candidate-app/          React Native (Expo) mobile app for iOS and Android
  .maestro/             Maestro mobile E2E flow tests
hirer-web/              Next.js web app for hirers
  tests/                Playwright E2E tests
supabase/               Backend: PostgreSQL, Auth, Storage, Edge Functions, Realtime
  functions/            Serverless edge functions (Deno)
  migrations/           Database schema and RLS policies (20240001-20240026)
  tests/                Unit tests, property-based tests, integration tests
    e2e/                API integration tests against deployed edge functions
    helpers/            Node.js re-implementations of Deno logic for testing
.github/workflows/      CI pipeline (test.yml, pr-check.yml)
.kiro/specs/            Feature specs (requirements, design, tasks)
```

## Tech Stack

- **Frontend (Candidates)** -- React Native with Expo, react-native-deck-swiper
- **Frontend (Hirers)** -- Next.js 14 (App Router)
- **Backend** -- Supabase (PostgreSQL, Auth, Storage, Realtime, Edge Functions on Deno)
- **AI** -- Anthropic Claude (CV extraction, voice scoring with deterministic settings)
- **Transcription** -- Deepgram Nova-2
- **Notifications** -- Expo Push, SendGrid
- **Testing** -- Jest, fast-check (PBT), Playwright, Maestro

## Key Features

### Candidate Experience
- Structured profiles only (no free text, no photos)
- CV upload with Claude-powered structured data extraction
- Three-action swipe: Apply (right), Not interested (left), Skip for now (down)
- Timed MCQ assessments with tab-switch detection and anti-photography protection
- Voice note recording with AI scoring
- Calm moment (breathing exercise) before assessments
- Posting age labels on role cards ("Posted today" / "Posted 3 days ago" / "Expires today")
- Screenshot and screen recording prevention on all screens
- 10 active application limit with slot management

### Hirer Experience
- Structured role posting with MCQ and voice questions
- Configurable matching weights (drag-to-rank with 3 presets)
- Mandatory formula confirmation before posting
- Candidate review queue with keyboard navigation
- Background match labels and top-two criteria indicators
- Ghost job prevention with repost gates, cooldowns, and accountability scoring
- Masked email relay for all match communication

### Platform
- Matching engine with weighted ranking formula
- Deterministic Claude scoring (temperature 0, top_k 1 on all calls)
- Visa/relocation/location matching with region-based eligibility
- Selectivity score rewards candidates who apply selectively
- Assessment integrity scoring (tab switches, screenshot attempts, speed flags, decoy questions)
- 7-day auto-expiry on all roles with 24-hour repost cooldown
- 3-repost limit per role chain
- Hirer accountability scoring (internal, never shown)
- Audit trail for all decisions with 90-day retention
- Row-level security on all database tables
- GDPR-compliant account deletion

## Getting Started

### Prerequisites

- Node.js 20+
- npm
- Supabase CLI (`npx supabase`)
- Expo CLI (for candidate app)
- Maestro CLI (for mobile E2E tests, optional)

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
SUPABASE_URL
SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY
ANTHROPIC_API_KEY
DEEPGRAM_API_KEY
SENDGRID_API_KEY
EXPO_ACCESS_TOKEN
MAIL_DOMAIN              (for relay addresses, default: mail.cutthecrap.io)
```

### Database Setup

Push all migrations:

```bash
cd supabase
npx supabase db push
```

Migrations (20240001 through 20240026):
- 01-13: Core schema, RLS, cron jobs, skills lookup
- 14: CV extraction fields
- 15: Skills governance (canonical skills, abbreviation map)
- 16: Private job context
- 17: Match relays (masked email)
- 18: Operational rules (assessment reports, repost)
- 19: Location matching (regions, visa, relocation)
- 20: Assessment integrity (polarisation, decoy, integrity score)
- 23: Matching weights (per-role weight config, criterion scores)
- 26: Ghost job prevention (cooldown, accountability, platform config)

### Deploy Edge Functions

```bash
cd supabase
npx supabase functions deploy
```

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

## Testing

### Unit and Property-Based Tests (240 tests)

```bash
cd supabase/tests
npm install
npm test
```

Runs 14 test suites covering:
- Selectivity score computation and monotonicity
- Demographic exclusion from eligibility
- Assessment gate logic
- Application slot limits
- Identity reveal guard (P4)
- Voice score validation and retry
- MCQ speed flag thresholds
- Tab switch flagging
- Auth signup validation
- Role post validation
- Matching weight normalisation (8 properties)
- Ghost job prevention logic (12 properties)

### API Integration Tests (E2E)

Requires environment variables: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`

```bash
cd supabase/tests
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... SUPABASE_ANON_KEY=... \
  npx jest --runInBand --testPathPattern="e2e" --forceExit
```

Tests the full critical path against deployed edge functions:
- Role post with weights, swipe, MCQ, review queue, identity guard, match, relay
- Ghost job flagging, repost limits, cooldown enforcement
- Matching weight storage and validation

### Playwright (Hirer Web E2E)

Requires the Next.js dev server running on localhost:3000.

```bash
cd hirer-web
npm install
npx playwright install
npx playwright test
```

Tests: login, role posting with weights, dashboard, review navigation, repost gate, validation.

### Maestro (Candidate App Mobile E2E)

Requires Maestro CLI and a running iOS Simulator or Android Emulator.

```bash
cd candidate-app
maestro test .maestro/
```

8 flow tests: signup, profile, swipe stack, MCQ, matches, application limit, settings, calm moment.

### CI Pipeline

GitHub Actions runs automatically on push to main and pull requests:
- **test.yml**: unit tests + e2e tests (with Supabase secrets)
- **pr-check.yml**: type checks (hirer-web, candidate-app) + unit tests

## Edge Functions

| Function | Purpose |
|---|---|
| `auth-signup` | Candidate and hirer signup, disposable email blocking, login tracking |
| `auth-logout` | Session cleanup |
| `profile-upsert` | Save candidate structured profile with skills validation |
| `cv-extract` | PDF upload, Claude extraction, skills normalisation |
| `role-post` | Post role with questions, weights, repost validation, candidate carry-forward |
| `swipe-candidate` | Record candidate swipe (apply/dismiss/skip), trigger matching |
| `hirer-decision` | Record hirer yes/no, trigger match, track review activity |
| `mcq-assessment` | Serve and score MCQ assessments with integrity checks |
| `mcq-tab-flag` | Record tab-switch events during MCQ |
| `voice-upload` | Upload voice recording, enqueue scoring job |
| `voice-scorer` | Transcribe (Deepgram) + score (Claude), update assessment |
| `matching-engine` | Eligibility check, deterministic structured fit scoring, weighted ranking |
| `notification-worker` | Push and email notifications (15 event types) |
| `relay-handler` | SendGrid Inbound Parse for masked email relay |
| `assessment-report` | Candidate reports technical issues during assessment |
| `application-withdraw` | Candidate withdraws an application |
| `application-expiry` | Expire pending applications after 7 days |
| `role-expiry` | Deactivate roles after 7 days, set repost cooldown |
| `candidate-deactivation` | Deactivate inactive candidates after 30 days |
| `account-delete` | GDPR hard delete of candidate data |
| `ghost-job-monitor` | Detect ghost jobs, nudge hirers, auto-archive (6-hourly cron) |
| `repost-cooldown-checker` | Backfill repost cooldowns (hourly cron) |
| `review-rate-calculator` | Calculate review rates and accountability scores (daily cron) |

## Ranking Formula

```
rank_score = (
  skills_overlap    * 0.44 +
  mcq_score         * 0.31 +
  structured_fit    * 0.12 +
  selectivity       * 0.06 +
  profile_complete  * 0.04 +
  recency           * 0.03 +
  evidence_similarity_tiebreaker * 0.02
)
```

Structured fit uses deterministic candidate-role dimensions: domain relevance, scale match, skills depth, seniority signals, trajectory, and leadership. Evidence similarity is a small tie-breaker between role evidence and candidate impact examples.

## Design Principles

1. Bias elimination is a technical constraint, not a policy
2. Anonymity until match (identity stored separately, joined only when matched)
3. Assessment gate enforces profile visibility
4. Structured data only (no free text anywhere)
5. Deterministic scoring (temperature 0 on all Claude calls)
6. Audit everything (all decisions logged with full inputs)
7. No raw files stored beyond processing
8. Ghost job prevention protects candidate time
9. Candidates never see weights, scores, or the matching formula

## Scheduled Jobs (pg_cron)

| Job | Schedule | Function |
|-----|----------|----------|
| Voice scorer polling | Every minute | voice-scorer |
| Role expiry | Every hour | role-expiry |
| Application expiry | Every hour | application-expiry |
| Candidate deactivation | Daily | candidate-deactivation |
| Ghost job monitor | Every 6 hours | ghost-job-monitor |
| Repost cooldown checker | Every hour | repost-cooldown-checker |
| Review rate calculator | Daily at 3 AM | review-rate-calculator |

## Documentation

Feature specs are in `.kiro/specs/`:
- `cuthecrap-hiring-platform/` -- Original platform spec
- `matching-weights/` -- Hirer-configurable matching weights (Req 36)
- `ghost-job-prevention/` -- Ghost job prevention system (Req 38)

Each spec contains `requirements.md`, `design.md`, and `tasks.md`.
