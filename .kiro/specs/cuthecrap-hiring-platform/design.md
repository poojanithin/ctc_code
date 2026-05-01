# Design Document: CutTheCrap Hiring Platform

## Overview

CutTheCrap is a two-sided hiring platform that enforces bias-free hiring through technical constraints rather than policy. The system consists of three main surfaces:

- **Candidate_App** — React Native (Expo) mobile app for iOS and Android
- **Hirer_Web** — Next.js web application for hirers
- **Backend** — Supabase (PostgreSQL + Auth + Storage + Realtime + Edge Functions)

The platform eliminates free text, photos, and demographic data at every layer. Candidates complete structured profiles and assessments; hirers post structured roles with MCQ question banks. Both sides swipe on cards. A mutual match reveals contact details and the platform steps back.

Phase 1 scope: candidate signup and profiles, MCQ + voice assessments, Tinder-style swipe UI, hirer role posting, matching engine, realtime match reveal, notifications, audit trail, GDPR compliance, and anti-discrimination enforcement.

### Key Design Principles

1. **Bias elimination is a technical constraint** — no demographic fields exist in the schema; they cannot be added without a schema migration
2. **Anonymity until match** — candidate identity (last name, email) is stored in a separate table and only joined when `matched = true`
3. **Assessment gate** — profiles are invisible to hirers until both MCQ and voice assessments are complete and valid
4. **Structured data only** — no free text anywhere in the candidate or role data model
5. **Audit everything** — every matching decision, swipe, and match reveal is logged with full inputs

---

## Architecture

### System Topology

```mermaid
graph TB
    subgraph Clients
        CA[Candidate_App\nReact Native / Expo]
        HW[Hirer_Web\nNext.js]
    end

    subgraph Supabase
        AUTH[Supabase Auth\nJWT + OAuth]
        DB[(PostgreSQL\n+ RLS)]
        STORAGE[Supabase Storage\nCDN]
        RT[Realtime\nWebSocket]
        EF[Edge Functions\nDeno]
    end

    subgraph Async Workers
        VS[Voice_Scorer\nEdge Function / Queue]
        ME[Matching_Engine\nEdge Function]
        NOTIF[Notification Worker\nEdge Function]
    end

    subgraph External APIs
        WHISPER[OpenAI Whisper API]
        CLAUDE[Anthropic Claude API]
        EXPO_PUSH[Expo Push Service]
        SENDGRID[SendGrid / Email]
    end

    CA -->|HTTPS + JWT| AUTH
    CA -->|HTTPS + JWT| EF
    CA -->|WebSocket| RT
    HW -->|HTTPS + JWT| AUTH
    HW -->|HTTPS + JWT| EF
    HW -->|WebSocket| RT

    EF --> DB
    EF --> STORAGE
    EF --> VS
    EF --> ME
    EF --> NOTIF

    VS --> WHISPER
    VS --> CLAUDE
    NOTIF --> EXPO_PUSH
    NOTIF --> SENDGRID

    DB --> RT
```

### Request Flow — Candidate Swipe

```mermaid
sequenceDiagram
    participant CA as Candidate_App
    participant EF as Edge Function
    participant DB as PostgreSQL (RLS)
    participant ME as Matching_Engine

    CA->>EF: POST /swipe {role_id, direction}
    EF->>DB: RLS check (candidate owns session)
    EF->>DB: INSERT application (candidate_yes=true)
    EF->>ME: trigger eligibility + ranking update
    ME->>DB: UPDATE review_queue rank
    EF-->>CA: 200 OK
```

### Request Flow — Voice Assessment

```mermaid
sequenceDiagram
    participant CA as Candidate_App
    participant EF as Edge Function
    participant STORAGE as Supabase Storage
    participant QUEUE as Job Queue
    participant VS as Voice_Scorer
    participant WHISPER as Whisper API
    participant CLAUDE as Claude API
    participant DB as PostgreSQL

    CA->>EF: POST /voice-upload (audio file)
    EF->>EF: validate file type (audio only)
    EF->>STORAGE: upload audio
    EF->>QUEUE: enqueue voice_score job
    EF-->>CA: 202 Accepted

    QUEUE->>VS: dequeue job
    VS->>STORAGE: fetch audio
    VS->>WHISPER: transcribe audio
    WHISPER-->>VS: transcript text
    VS->>CLAUDE: score transcript (with anti-bias prompt)
    CLAUDE-->>VS: JSON scores
    VS->>VS: validate JSON schema
    VS->>DB: store score + summary
    VS->>STORAGE: delete audio file
    VS->>DB: delete transcript
```

### Request Flow — Mutual Match

```mermaid
sequenceDiagram
    participant HW as Hirer_Web
    participant EF as Edge Function
    participant DB as PostgreSQL
    participant RT as Realtime
    participant NOTIF as Notification Worker
    participant CA as Candidate_App

    HW->>EF: POST /hirer-decision {application_id, decision=yes}
    EF->>DB: UPDATE application SET hirer_yes=true
    EF->>DB: check IF candidate_yes AND hirer_yes
    DB-->>EF: match confirmed
    EF->>DB: INSERT match record
    EF->>DB: JOIN Candidate_Identity_Table (matched=true)
    DB->>RT: broadcast match event
    RT-->>CA: realtime match notification
    RT-->>HW: realtime match notification
    EF->>NOTIF: trigger push + email notifications
```

---

## Components and Interfaces

### Backend Edge Functions

| Function | Trigger | Responsibility |
|---|---|---|
| `auth-signup` | POST /auth/signup | Validate email, create Supabase Auth user, block disposable domains |
| `profile-upsert` | POST /profile | Validate structured fields, store profile, update identity table |
| `role-post` | POST /roles | Validate role fields, enforce MCQ minimum, set 7-day expiry |
| `swipe-candidate` | POST /swipe | Record candidate_yes/no, enforce 5-app limit, trigger matching |
| `hirer-decision` | POST /hirer-decision | Record hirer_yes/no, check for mutual match, trigger match flow |
| `voice-upload` | POST /voice-upload | Validate audio type, upload to storage, enqueue scoring job |
| `voice-scorer` | Queue consumer | Transcribe → score → store → delete audio/transcript |
| `matching-engine` | DB trigger / cron | Compute eligibility and ranking, update review_queue |
| `notification-worker` | Event trigger | Send push (Expo) and email (SendGrid) notifications |
| `account-delete` | DELETE /account | Hard-delete candidate data, anonymise matches per GDPR |
| `audit-logger` | Internal utility | Append structured log entries to audit_logs table |

### Candidate_App Screens

| Screen | Key Components |
|---|---|
| Signup / Login | Email+password form, Google OAuth button |
| Profile Builder | Structured form with dropdowns and tag selects |
| Assessment — MCQ | Question card, countdown timer, answer options |
| Assessment — Voice | Question display, record button, 60s timer |
| Swipe Stack | Swipe card stack, physics animation, flip detail view |
| Active Applications | List with Withdraw action |
| Matches | Match reveal cards with company name + hirer email |
| Settings / Profile | Edit profile, account deletion (one tap) |

### Hirer_Web Pages

| Page | Key Components |
|---|---|
| Signup / Login | Email+password form, Google OAuth, company details |
| Dashboard | Active roles list with stats |
| Role Posting | Structured form, MCQ question attachment |
| Question Bank | Table with filter/search, create/edit/delete |
| Candidate Review | Single swipe card, keyboard navigation, reviewed counter |
| Match Reveal | Full candidate details on match |

### Key Interfaces

```typescript
// Swipe action
interface SwipeRequest {
  role_id: string;
  direction: 'yes' | 'no';
}

// Hirer decision
interface HirerDecisionRequest {
  application_id: string;
  decision: 'yes' | 'no';
}

// Voice upload response
interface VoiceUploadResponse {
  job_id: string;
  status: 'queued';
}

// Voice score output (Voice_Scorer JSON schema)
interface VoiceScoreOutput {
  relevance: number;       // 1-10
  clarity: number;         // 1-10
  specificity: number;     // 1-10
  overall_score: number;   // 1-10
  summary: string;         // 2-3 sentences
  red_flags: string[];
}

// Match reveal — candidate view
interface CandidateMatchReveal {
  company_name: string;
  role_title: string;
  hirer_contact_email: string;
  message: string; // "You matched. Reach out directly."
}

// Match reveal — hirer view
interface HirerMatchReveal {
  candidate_full_name: string;
  contact_email: string;
  links: { portfolio?: string; github?: string; linkedin?: string };
  skills: string[];
  mcq_score: number;
  voice_summary: string;
  short_answer_responses: Record<string, string>;
  message: string; // "You matched. Take it from here."
}

// Audit log entry
interface AuditLogEntry {
  timestamp: string;       // ISO 8601
  actor_id: string;        // user UUID
  action_type: string;     // e.g. "candidate_swipe_yes"
  target_entity_id: string; // role_id, application_id, etc.
  metadata: Record<string, unknown>;
}
```

---

## Data Models

### PostgreSQL Schema

```sql
-- Candidates (no demographic fields)
CREATE TABLE candidates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID UNIQUE NOT NULL REFERENCES auth.users(id),
  first_name TEXT NOT NULL,
  role_category TEXT NOT NULL CHECK (role_category IN (
    'Engineering','Design','Product','Marketing','Operations','Finance','Other'
  )),
  years_experience TEXT NOT NULL CHECK (years_experience IN ('0-2','3-5','6-10','10+')),
  skills TEXT[] NOT NULL CHECK (array_length(skills, 1) BETWEEN 1 AND 5), -- max 5 tags
  what_you_want_next TEXT NOT NULL,      -- tag select, not free text
  work_preference TEXT NOT NULL CHECK (work_preference IN ('Remote','Hybrid','On-site')),
  city TEXT NOT NULL,
  category_fields JSONB NOT NULL DEFAULT '{}', -- category-specific structured fields
  portfolio_url TEXT,
  github_url TEXT,
  linkedin_url TEXT,
  profile_complete BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Candidate identity — separate table, never joined unless matched=true
CREATE TABLE candidate_identity (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID UNIQUE NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  last_name TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Hirers
CREATE TABLE hirers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID UNIQUE NOT NULL REFERENCES auth.users(id),
  company_name TEXT NOT NULL,
  company_size TEXT NOT NULL,
  industry TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Roles
CREATE TABLE roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hirer_id UUID NOT NULL REFERENCES hirers(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  week_one TEXT NOT NULL CHECK (char_length(week_one) <= 280), -- max 280 chars
  required_skills TEXT[] NOT NULL CHECK (array_length(required_skills, 1) BETWEEN 1 AND 8), -- max 8 tags
  nice_to_have_skills TEXT[] CHECK (nice_to_have_skills IS NULL OR array_length(nice_to_have_skills, 1) <= 4), -- max 4 tags
  experience_needed TEXT NOT NULL,
  work_preference TEXT NOT NULL CHECK (work_preference IN ('Remote','Hybrid','On-site')),
  city TEXT NOT NULL,
  salary_min INTEGER NOT NULL,
  salary_max INTEGER NOT NULL,
  team_size TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  posted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,      -- posted_at + 7 days
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Question bank
CREATE TABLE question_bank (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hirer_id UUID NOT NULL REFERENCES hirers(id) ON DELETE CASCADE,
  question_text TEXT NOT NULL,
  option_a TEXT NOT NULL,
  option_b TEXT NOT NULL,
  option_c TEXT NOT NULL,
  option_d TEXT NOT NULL,
  correct_answer TEXT NOT NULL CHECK (correct_answer IN ('A','B','C','D')),
  tag TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Role-question join (MCQ questions only — voice questions are separate)
CREATE TABLE role_questions (
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES question_bank(id),
  PRIMARY KEY (role_id, question_id)
);

-- Voice questions — separate concept from MCQ question_bank
-- One voice question is selected per role for the voice note assessment
CREATE TABLE voice_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hirer_id UUID NOT NULL REFERENCES hirers(id) ON DELETE CASCADE,
  question_text TEXT NOT NULL,
  tag TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Role-voice-question join (one voice question per role)
CREATE TABLE role_voice_questions (
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  voice_question_id UUID NOT NULL REFERENCES voice_questions(id),
  PRIMARY KEY (role_id, voice_question_id)
);

-- Applications (candidate swipes right on a role)
CREATE TABLE applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL REFERENCES candidates(id),
  role_id UUID NOT NULL REFERENCES roles(id),
  candidate_yes BOOLEAN,
  hirer_yes BOOLEAN,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending','matched','withdrawn','expired','rejected')
  ),
  matched BOOLEAN NOT NULL DEFAULT false,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,      -- applied_at + 72 hours
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (candidate_id, role_id)
);

-- Voice score job queue (pg_cron polls this table every 10 seconds)
-- Supabase has no native job queue; we use a processing table + pg_cron extension
CREATE TABLE voice_score_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL REFERENCES candidates(id),
  role_id UUID NOT NULL REFERENCES roles(id),
  audio_storage_path TEXT NOT NULL,    -- Supabase storage path, deleted after transcription
  status TEXT NOT NULL DEFAULT 'queued' CHECK (
    status IN ('queued','processing','completed','failed')
  ),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  enqueued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ
);

-- pg_cron job (registered at deploy time):
-- SELECT cron.schedule('voice-scorer', '10 seconds', $$
--   SELECT process_next_voice_job();
-- $$);
-- process_next_voice_job() is a PostgreSQL function that:
--   1. Locks and claims the oldest 'queued' job (FOR UPDATE SKIP LOCKED)
--   2. Sets status='processing', increments attempt_count
--   3. Calls the voice-scorer Edge Function via pg_net HTTP request
--   4. On success: sets status='completed'
--   5. On failure (attempt_count >= 3): sets status='failed', notifies candidate

-- Assessments
CREATE TABLE assessments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL REFERENCES candidates(id),
  role_id UUID NOT NULL REFERENCES roles(id),
  mcq_score NUMERIC(5,2),              -- percentage, not exposed to candidate
  mcq_completed_at TIMESTAMPTZ,
  mcq_invalidated BOOLEAN NOT NULL DEFAULT false,
  tab_flag_count INTEGER NOT NULL DEFAULT 0,
  voice_score NUMERIC(5,2),
  voice_summary TEXT,
  voice_red_flags TEXT[],
  voice_completed_at TIMESTAMPTZ,
  voice_job_id UUID REFERENCES voice_score_jobs(id), -- references job queue table
  voice_failed BOOLEAN NOT NULL DEFAULT false,
  is_complete BOOLEAN NOT NULL DEFAULT false,
  is_valid BOOLEAN NOT NULL DEFAULT false,
  speed_flagged BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (candidate_id, role_id)
);

-- Matches
CREATE TABLE matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID UNIQUE NOT NULL REFERENCES applications(id),
  candidate_id UUID NOT NULL REFERENCES candidates(id),
  role_id UUID NOT NULL REFERENCES roles(id),
  hirer_id UUID NOT NULL REFERENCES hirers(id),
  matched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  anonymised_at TIMESTAMPTZ,           -- set when candidate deletes account
  deleted_at TIMESTAMPTZ               -- set 30 days after anonymised_at
);

-- Review queue (top 30 per role, ranked by matching engine)
CREATE TABLE review_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  candidate_id UUID NOT NULL REFERENCES candidates(id),
  rank INTEGER NOT NULL,
  skills_overlap_count INTEGER NOT NULL,
  mcq_score NUMERIC(5,2),
  voice_score NUMERIC(5,2),
  selectivity_score NUMERIC(5,2),
  profile_completeness NUMERIC(5,2),
  last_active_at TIMESTAMPTZ NOT NULL,
  hirer_reviewed BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (role_id, candidate_id)
);

-- Audit logs
CREATE TABLE audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  timestamp TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_id UUID NOT NULL,
  action_type TEXT NOT NULL,
  target_entity_id UUID NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}',
  expires_at TIMESTAMPTZ NOT NULL      -- timestamp + 90 days
);

-- Expo push tokens
CREATE TABLE push_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  token TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (candidate_id, token)
);
```

### RLS Policy Summary

Every table has RLS enabled. Key policies:

| Table | Candidate Policy | Hirer Policy |
|---|---|---|
| `candidates` | SELECT/UPDATE own row only | No access |
| `candidate_identity` | SELECT/UPDATE own row only | SELECT only when `matched=true` via function |
| `hirers` | No access | SELECT/UPDATE own row only |
| `roles` | SELECT active roles | SELECT/INSERT/UPDATE own roles |
| `question_bank` | No access | SELECT/INSERT/UPDATE/DELETE own questions |
| `voice_questions` | No access | SELECT/INSERT/UPDATE/DELETE own questions |
| `role_questions` | No access | SELECT/INSERT/DELETE own role's questions |
| `role_voice_questions` | No access | SELECT/INSERT/DELETE own role's questions |
| `applications` | SELECT/INSERT own rows | SELECT rows for own roles |
| `assessments` | SELECT own rows (score fields excluded) | SELECT rows for own roles |
| `voice_score_jobs` | No access | No access (service role only) |
| `matches` | SELECT own matches | SELECT own matches |
| `review_queue` | No access | SELECT rows for own roles |
| `audit_logs` | No access | No access (admin only) |

The `candidate_identity` join is enforced via a PostgreSQL function that checks `applications.matched = true` before returning identity data. Direct table access is blocked by RLS.

### Selectivity Score Calculation

```
selectivity_score = 1 - (candidate_yes_count / total_roles_seen)
```

Higher score = more selective = ranked higher in review queue (signal of quality).

### Matching Engine Eligibility Criteria

A candidate is eligible for a role's review queue when ALL of:
1. `candidate.role_category = role.category`
2. `|candidate.skills ∩ role.required_skills| >= 3`
3. `candidate.work_preference` is compatible with `role.work_preference`
4. `candidate.city = role.city` OR `role.work_preference = 'Remote'`
5. `candidate.years_experience` is within 1 band of `role.experience_needed`
6. `assessment.is_complete = true AND assessment.is_valid = true`

### Matching Engine Ranking Formula

```
rank_score = (
  skills_overlap_count * 0.35 +
  mcq_score_normalized * 0.25 +
  voice_score_normalized * 0.20 +
  selectivity_score * 0.10 +
  profile_completeness * 0.05 +
  recency_score * 0.05
)
```

No demographic inputs. All inputs are logged to `audit_logs` per decision.

---

## Correctness Properties

These properties define invariants the system must uphold at all times. They are expressed as property-based tests targeting the matching engine, assessment gate, and data isolation layers.

### P1 — No demographic data in candidate scoring path

**Property:** For any candidate record returned by the matching engine or hirer review queue API, the response object SHALL NOT contain any of: last_name, contact_email, photo, age, nationality, gender, marital_status.

```typescript
// PBT: generate arbitrary candidate records, run through hirer queue serialiser
// assert none of the forbidden fields appear in the output
forAll(candidateArb, (candidate) => {
  const queueEntry = serializeForHirerQueue(candidate);
  return !('last_name' in queueEntry)
    && !('contact_email' in queueEntry)
    && !('photo' in queueEntry);
});
```

### P2 — Assessment gate is never bypassed

**Property:** For any candidate-role pair in the review_queue, there MUST exist a corresponding assessments row where `is_complete = true AND is_valid = true`.

```typescript
// PBT: generate arbitrary (candidate_id, role_id) pairs in review_queue
// assert assessment record exists and is valid for each
forAll(reviewQueueEntryArb, async (entry) => {
  const assessment = await db.assessments.findOne({
    candidate_id: entry.candidate_id,
    role_id: entry.role_id,
  });
  return assessment !== null
    && assessment.is_complete === true
    && assessment.is_valid === true;
});
```

### P3 — Application slot limit is never exceeded

**Property:** For any candidate, the count of applications with `status = 'pending'` SHALL never exceed 5.

```typescript
forAll(candidateIdArb, async (candidateId) => {
  const activeCount = await db.applications.count({
    candidate_id: candidateId,
    status: 'pending',
  });
  return activeCount <= 5;
});
```

### P4 — Identity is never revealed before match

**Property:** For any hirer API response for a candidate where `applications.matched = false`, the response SHALL NOT contain data from the candidate_identity table.

```typescript
forAll(unmatchedApplicationArb, async (application) => {
  const response = await hirerCandidateQueueApi(application.role_id);
  const candidate = response.candidates.find(c => c.id === application.candidate_id);
  return candidate !== undefined
    && !('last_name' in candidate)
    && !('contact_email' in candidate);
});
```

### P5 — Voice score JSON round-trip integrity

**Property:** For any valid VoiceScoreOutput object, serialising to JSON and deserialising SHALL produce a structurally equivalent object with all required fields present and within valid ranges.

```typescript
forAll(voiceScoreOutputArb, (output) => {
  const roundTripped = JSON.parse(JSON.stringify(output));
  return roundTripped.relevance >= 1 && roundTripped.relevance <= 10
    && roundTripped.clarity >= 1 && roundTripped.clarity <= 10
    && roundTripped.specificity >= 1 && roundTripped.specificity <= 10
    && roundTripped.overall_score >= 1 && roundTripped.overall_score <= 10
    && typeof roundTripped.summary === 'string'
    && Array.isArray(roundTripped.red_flags);
});
```

### P6 — Selectivity score is monotonically correct

**Property:** For any two candidates A and B where A has swiped yes on fewer roles than B (relative to total roles seen), A's selectivity_score SHALL be greater than B's.

```typescript
forAll(candidatePairArb, (a, b) => {
  const ratioA = a.yes_count / a.total_seen;
  const ratioB = b.yes_count / b.total_seen;
  if (ratioA < ratioB) {
    return computeSelectivityScore(a) > computeSelectivityScore(b);
  }
  return true; // vacuously true if condition not met
});
```

### P7 — MCQ speed flag threshold is consistent

**Property:** For any MCQ assessment where total completion time is less than 180 seconds, `speed_flagged` SHALL be true. For any completion time >= 180 seconds, `speed_flagged` SHALL be false.

```typescript
forAll(mcqCompletionTimeArb, (completionTimeSeconds) => {
  const result = evaluateSpeedFlag(completionTimeSeconds);
  if (completionTimeSeconds < 180) return result.speed_flagged === true;
  return result.speed_flagged === false;
});
```

### P8 — Role array constraints are database-enforced

**Property:** Any INSERT or UPDATE to `candidates.skills` with more than 5 elements, `roles.required_skills` with more than 8 elements, or `roles.nice_to_have_skills` with more than 4 elements SHALL be rejected by the database with a constraint violation error.

```typescript
forAll(oversizedArrayArb, async ({ table, column, oversizedValue }) => {
  await expect(db.query(`UPDATE ${table} SET ${column} = $1`, [oversizedValue]))
    .rejects.toThrow(/check constraint/i);
});
```
