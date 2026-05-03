# Design Document: Matching Weights

## Overview

This feature adds hirer-configurable matching weights and a structured five-criterion CV relevance scoring system to the CutTheCrap platform. The core changes are:

1. **Database schema** — New columns on `roles` (five weight columns + confirmation fields) and `review_queue` (five raw criterion score columns), enforced by a CHECK constraint that weights sum to 100.
2. **Weight configuration UI** — A drag-to-rank interface on the role posting form where hirers order five matching criteria by importance. Rank positions map to fixed point values (35/25/20/12/8). Three presets are available for common hiring scenarios.
3. **Formula confirmation** — A mandatory review-and-confirm step before role submission, with audit trail.
4. **Structured CV relevance scoring** — The matching engine calls Claude (claude-sonnet-4-20250514, temperature 0, top_k 1) with a five-criterion rubric. Claude returns discrete integer scores per criterion. The weighted CV relevance score is computed in application code using the role's configured weights.
5. **Updated ranking formula** — The composite rank_score changes to: `skills_overlap × 0.35 + mcq × 0.25 + voice × 0.20 + cv_relevance × 0.10 + selectivity × 0.05 + profile_completeness × 0.03 + recency × 0.02`.
6. **Deterministic Claude settings** — All Claude API calls platform-wide (cv-extract, voice-scorer, CV relevance scorer) use temperature 0, top_k 1.
7. **Backward compatibility** — Existing roles get default weights via migration defaults. Existing tests pass without modification. The `RANKING_WEIGHTS` export and `computeRankScore` signature are preserved.

### Key Design Decisions

- **Rank-to-weight mapping uses fixed points, not percentages** — Rank 1 = 35, Rank 2 = 25, Rank 3 = 20, Rank 4 = 12, Rank 5 = 8. This always sums to 100 and avoids hirers needing to manually balance percentages.
- **Claude returns discrete scores, not floats** — Each criterion gets 0, 1, or 2 (except Trajectory: 0 or 1). This makes validation simple and deterministic.
- **Normalisation happens in application code** — Claude never computes the final score. The weighted normalisation formula is a pure function we control and test.
- **No drag-and-drop library** — The UI uses a click-to-reorder approach (up/down buttons) that works without additional dependencies, consistent with the project's plain React + Next.js approach.

## Architecture

```mermaid
flowchart TD
    subgraph "Hirer Web (Next.js)"
        A[Role Posting Form] --> B[Weight Configuration UI]
        B --> C[Formula Confirmation]
        C --> D[Submit to role-post]
        E[Dashboard] --> F[Weights Display]
        G[Review Page] --> H[Background Match Label]
    end

    subgraph "Edge Functions (Deno)"
        D --> I[role-post/index.ts]
        I --> J[role-post/validation.ts]
        J --> K[Weight Validation]
        I --> L[(roles table)]

        M[matching-engine/index.ts] --> N[ranking.ts]
        M --> O[cv-relevance-scorer.ts]
        O --> P[Claude API]
        P --> Q[Response Validation]
        Q --> R[Weighted Score Computation]
        R --> N
        N --> S[(review_queue)]
        M --> T[(audit_logs)]
    end

    subgraph "Database (Supabase)"
        L
        S
        T
        U[Migration 20240023]
    end
```

### Data Flow

1. **Role posting**: Hirer configures weights → UI converts rank to weights → role-post validates weights sum to 100 → stores in `roles` table.
2. **Matching**: Matching engine fetches role weights → passes to CV relevance scorer → scorer calls Claude with five-criterion rubric → validates response → computes weighted score in application code → feeds into rank_score formula → upserts review_queue with raw criterion scores.
3. **Hirer review**: Review page fetches review_queue row → derives Background_Match_Label from cv_relevance_score → shows top two criteria as dot indicators → never shows raw numbers.

## Components and Interfaces

### 1. Database Migration (`supabase/migrations/20240023000000_matching_weights.sql`)

Adds columns to `roles` and `review_queue` tables.

**roles table additions:**
| Column | Type | Default | Constraint |
|--------|------|---------|------------|
| weight_domain_relevance | SMALLINT NOT NULL | 25 | |
| weight_scale_match | SMALLINT NOT NULL | 20 | |
| weight_skills_depth | SMALLINT NOT NULL | 25 | |
| weight_seniority_signals | SMALLINT NOT NULL | 20 | |
| weight_trajectory | SMALLINT NOT NULL | 10 | |
| matching_formula_confirmed | BOOLEAN NOT NULL | false | |
| matching_formula_confirmed_at | TIMESTAMPTZ | NULL | |

**CHECK constraint:** `weights_sum_100` — ensures the five weight columns sum to exactly 100.

**review_queue table additions:**
| Column | Type | Default |
|--------|------|---------|
| score_domain_relevance | SMALLINT | NULL |
| score_scale_match | SMALLINT | NULL |
| score_skills_depth | SMALLINT | NULL |
| score_seniority_signals | SMALLINT | NULL |
| score_trajectory | SMALLINT | NULL |

### 2. Weight Configuration UI (`hirer-web/src/app/roles/new/page.tsx`)

New section added after the private job context field.

**Interface:**
```typescript
interface WeightCriterion {
  key: 'domain_relevance' | 'scale_match' | 'skills_depth' | 'seniority_signals' | 'trajectory';
  label: string;
  helper: string;
}

interface WeightPreset {
  name: string;
  order: WeightCriterion['key'][];
}
```

**Rank-to-weight mapping (pure function):**
```typescript
const RANK_WEIGHTS = [35, 25, 20, 12, 8] as const;

function rankToWeights(order: WeightCriterion['key'][]): Record<WeightCriterion['key'], number> {
  const weights: Record<string, number> = {};
  order.forEach((key, index) => { weights[key] = RANK_WEIGHTS[index]; });
  return weights as Record<WeightCriterion['key'], number>;
}
```

**Presets:**
| Preset | Order (rank 1 → 5) |
|--------|-------------------|
| Experienced specialist | domain_relevance, skills_depth, scale_match, seniority_signals, trajectory |
| High potential fast learner | trajectory, skills_depth, domain_relevance, scale_match, seniority_signals |
| Scale and execution | scale_match, skills_depth, seniority_signals, domain_relevance, trajectory |

**Reorder mechanism:** Up/down arrow buttons next to each criterion. Clicking moves the criterion one position in the list. No drag-and-drop library needed.

### 3. Formula Confirmation UI

Added below the weight configuration section on the role posting form.

**Summary display:** Plain English list showing each criterion and its weight, e.g.:
```
Domain Relevance: 35 points
Skills Depth: 25 points
Scale Match: 20 points
Seniority Signals: 12 points
Trajectory: 8 points
```

**Confirmation checkbox:** `"I have reviewed the matching criteria and weights for this role. I understand candidates will be ranked based on these priorities."`

Submit button is disabled until checkbox is ticked.

### 4. Role Post Backend — Weight Validation (`supabase/functions/role-post/validation.ts`)

**New fields in `RolePostBody`:**
```typescript
weight_domain_relevance?: number;
weight_scale_match?: number;
weight_skills_depth?: number;
weight_seniority_signals?: number;
weight_trajectory?: number;
matching_formula_confirmed?: boolean;
```

**Validation logic (added to `validateRolePostBody`):**
- If any weight field is present, all five must be present.
- Each weight must be an integer in [0, 100].
- The five weights must sum to exactly 100.
- If no weight fields are provided, the function passes validation (defaults applied at insert time).

**Repost handling in `role-post/index.ts`:**
- When `reposted_from` is provided, copy weight columns from the original role.
- Always set `matching_formula_confirmed = false` and `matching_formula_confirmed_at = null` on the new role.

### 5. CV Relevance Scorer (`supabase/functions/matching-engine/cv-relevance-scorer.ts`)

New module extracted from the inline `scoreCvRelevance` function in `matching-engine/index.ts`.

**Claude API call parameters:**
```typescript
{
  model: "claude-sonnet-4-20250514",
  temperature: 0,
  top_p: 1,
  top_k: 1,
  max_tokens: 1000,
}
```

**Prompt structure:**
```
You are a hiring signal evaluator. Compare this candidate's experience against this role's requirements.

Role requirements: {private_job_context}
Required skills: {required_skills}
Week one: {week_one}

Candidate experience:
Projects: {extracted_projects}
Largest scale: {extracted_scale}
Experience timeline: {extracted_experience_timeline}

Score the candidate on exactly these five criteria. Return a JSON object with integer scores only:

{
  "domain_relevance": 0,
  "scale_match": 0,
  "skills_depth": 0,
  "seniority_signals": 0,
  "trajectory": 0
}

Scoring rules:
- domain_relevance (0, 1, or 2): 0 = no relevant domain experience, 1 = some relevant domain experience, 2 = strong domain match
- scale_match (0, 1, or 2): 0 = no evidence of relevant scale, 1 = some scale experience, 2 = strong scale match
- skills_depth (0, 1, or 2): 0 = no evidence of required skills, 1 = some skill evidence, 2 = deep skill evidence in actual work
- seniority_signals (0, 1, or 2): 0 = no ownership/leadership signals, 1 = some signals, 2 = clear ownership and decision-making
- trajectory (0 or 1): 0 = career not moving toward this role, 1 = career trajectory aligns

Return JSON only. No preamble. Score on experience evidence only. Do not infer gender, accent, nationality, age, or background.
```

**Response validation:**
```typescript
interface CriterionScores {
  domain_relevance: number;  // 0, 1, or 2
  scale_match: number;       // 0, 1, or 2
  skills_depth: number;      // 0, 1, or 2
  seniority_signals: number; // 0, 1, or 2
  trajectory: number;        // 0 or 1
}

function validateCriterionScores(raw: unknown): CriterionScores | null {
  // Validates each field is an integer within its allowed range
  // Returns null if validation fails
}
```

**Weighted score computation (pure function):**
```typescript
interface WeightConfig {
  weight_domain_relevance: number;
  weight_scale_match: number;
  weight_skills_depth: number;
  weight_seniority_signals: number;
  weight_trajectory: number;
}

function computeWeightedCvRelevance(
  scores: CriterionScores,
  weights: WeightConfig
): number {
  const weightedTotal = (
    scores.domain_relevance * weights.weight_domain_relevance +
    scores.scale_match * weights.weight_scale_match +
    scores.skills_depth * weights.weight_skills_depth +
    scores.seniority_signals * weights.weight_seniority_signals +
    scores.trajectory * weights.weight_trajectory
  ) / 100;

  const maxPossible = (
    2 * weights.weight_domain_relevance +
    2 * weights.weight_scale_match +
    2 * weights.weight_skills_depth +
    2 * weights.weight_seniority_signals +
    1 * weights.weight_trajectory
  ) / 100;

  if (maxPossible === 0) return 0.5; // defensive — impossible given sum-to-100

  return Math.round((weightedTotal / maxPossible) * 100) / 100; // 2 decimal places
}
```

**Retry logic:** Up to 3 Claude calls on validation failure. After 3 failures, default to 0.5 and log to audit_logs.

**Fallback defaults:**
- No CV data → 0.5 (no Claude call)
- No private_job_context → 0.5 (no Claude call)

### 6. Updated Ranking Formula (`supabase/functions/matching-engine/ranking.ts`)

**New `RANKING_WEIGHTS`:**
```typescript
export const RANKING_WEIGHTS = {
  skills_overlap: 0.35,
  mcq_score: 0.25,
  voice_score: 0.20,
  cv_relevance: 0.10,
  selectivity: 0.05,
  profile_completeness: 0.03,
  recency: 0.02,
} as const;
```

**Backward compatibility:** The old `RANKING_WEIGHTS` export had keys `skills_overlap`, `experience_match`, `category_match`, `cv_relevance`. The new export changes the keys and values. The `computeRankScore` function signature (`RankingInputs` → `RankingResult`) is preserved. The `RankingInputs` interface already has all needed fields. The `RankingResult.components` object is extended to include the new breakdown.

The Node.js test helper (`supabase/tests/helpers/ranking-node.ts`) must also be updated to match the new weights. Existing tests that import `RANKING_WEIGHTS` from the helper use the old keys — these tests reference `computeSelectivityScore` which is unchanged, so they continue to pass. The `RANKING_WEIGHTS` export in the helper is not directly asserted by existing tests; it's only used internally.

### 7. Deterministic Claude Settings

**cv-extract/index.ts** — Add `temperature: 0, top_k: 1` to the Claude API call body in `extractFromClaude`.

**voice-scorer/index.ts** — Add `temperature: 0, top_k: 1` to the Claude API call body in `callClaude`.

### 8. Hirer Review Card Updates (`hirer-web/src/app/roles/[roleId]/review/page.tsx`)

**Background Match Label derivation:**
```typescript
function getBackgroundMatchLabel(cvRelevanceScore: number): string {
  if (cvRelevanceScore >= 0.7) return 'Strong background match';
  if (cvRelevanceScore >= 0.4) return 'Relevant background';
  return 'Limited background match';
}
```

**Top two criteria display:** Fetch the five raw criterion scores from review_queue. Sort by `score × weight` descending. Display the top two with dot indicators (0 = no dots, 1 = ●●, 2 = ●●●; Trajectory 1 = ●●).

### 9. Dashboard Updates (`hirer-web/src/app/dashboard/page.tsx`)

Fetch weight columns and confirmation fields for each role. Display:
- Five criteria with their weights
- "Matching formula reviewed and confirmed on [date]" or "Default matching formula"

### 10. Audit Logging

The matching engine's `appendAuditLog` call is extended to include:
```typescript
{
  cv_relevance_breakdown: {
    criterion_scores: { domain_relevance, scale_match, skills_depth, seniority_signals, trajectory },
    weights_used: { weight_domain_relevance, weight_scale_match, weight_skills_depth, weight_seniority_signals, weight_trajectory },
    weighted_total,
    max_possible,
    cv_relevance_score,
    used_custom_weights: boolean,
  },
  ranking_components: { /* full breakdown */ },
}
```

## Data Models

### Roles Table (extended)

```sql
ALTER TABLE roles ADD COLUMN weight_domain_relevance SMALLINT NOT NULL DEFAULT 25;
ALTER TABLE roles ADD COLUMN weight_scale_match SMALLINT NOT NULL DEFAULT 20;
ALTER TABLE roles ADD COLUMN weight_skills_depth SMALLINT NOT NULL DEFAULT 25;
ALTER TABLE roles ADD COLUMN weight_seniority_signals SMALLINT NOT NULL DEFAULT 20;
ALTER TABLE roles ADD COLUMN weight_trajectory SMALLINT NOT NULL DEFAULT 10;
ALTER TABLE roles ADD COLUMN matching_formula_confirmed BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE roles ADD COLUMN matching_formula_confirmed_at TIMESTAMPTZ;

ALTER TABLE roles ADD CONSTRAINT weights_sum_100
  CHECK (weight_domain_relevance + weight_scale_match + weight_skills_depth + weight_seniority_signals + weight_trajectory = 100);
```

### Review Queue Table (extended)

```sql
ALTER TABLE review_queue ADD COLUMN score_domain_relevance SMALLINT;
ALTER TABLE review_queue ADD COLUMN score_scale_match SMALLINT;
ALTER TABLE review_queue ADD COLUMN score_skills_depth SMALLINT;
ALTER TABLE review_queue ADD COLUMN score_seniority_signals SMALLINT;
ALTER TABLE review_queue ADD COLUMN score_trajectory SMALLINT;
```

### TypeScript Interfaces

```typescript
// Weight configuration stored on roles
interface RoleWeightConfig {
  weight_domain_relevance: number;
  weight_scale_match: number;
  weight_skills_depth: number;
  weight_seniority_signals: number;
  weight_trajectory: number;
}

// Raw criterion scores from Claude
interface CriterionScores {
  domain_relevance: number;  // 0, 1, or 2
  scale_match: number;       // 0, 1, or 2
  skills_depth: number;      // 0, 1, or 2
  seniority_signals: number; // 0, 1, or 2
  trajectory: number;        // 0 or 1
}

// Review queue row (extended)
interface ReviewQueueRow {
  // ... existing fields ...
  score_domain_relevance: number | null;
  score_scale_match: number | null;
  score_skills_depth: number | null;
  score_seniority_signals: number | null;
  score_trajectory: number | null;
}
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Rank-to-weight conversion always sums to 100

*For any* permutation of the five criteria keys, the `rankToWeights` function SHALL produce five weight values that sum to exactly 100, and the weight at rank position `i` SHALL equal `RANK_WEIGHTS[i]` (35, 25, 20, 12, 8).

**Validates: Requirements 2.3**

### Property 2: Weight validation accepts valid tuples and rejects invalid ones

*For any* tuple of five integers, the weight validation function SHALL accept the tuple if and only if each integer is in [0, 100] and the five integers sum to exactly 100. All other tuples SHALL be rejected.

**Validates: Requirements 5.2, 5.3**

### Property 3: Claude criterion response validation

*For any* JSON object, the `validateCriterionScores` function SHALL return a valid `CriterionScores` object if and only if the object contains exactly the five expected keys with integer values in their allowed ranges (0-2 for domain_relevance, scale_match, skills_depth, seniority_signals; 0-1 for trajectory). All other objects SHALL be rejected.

**Validates: Requirements 6.2, 6.3**

### Property 4: Weighted CV relevance score is always in [0.00, 1.00]

*For any* valid weight configuration (five non-negative integers summing to 100) and *for any* valid criterion score combination (each in its allowed range), the `computeWeightedCvRelevance` function SHALL return a value in the range [0.00, 1.00].

**Validates: Requirements 6.6, 7.1**

### Property 5: Maximum criterion scores produce exactly 1.00

*For any* valid weight configuration (five non-negative integers summing to 100), when all criterion scores are at their maximum values (2, 2, 2, 2, 1), the `computeWeightedCvRelevance` function SHALL return exactly 1.00.

**Validates: Requirements 7.2**

### Property 6: Zero criterion scores produce exactly 0.00

*For any* valid weight configuration (five non-negative integers summing to 100), when all criterion scores are 0, the `computeWeightedCvRelevance` function SHALL return exactly 0.00.

**Validates: Requirements 7.3**

### Property 7: Rank score is always in [0.00, 1.00]

*For any* set of component scores where each component (skills_overlap_normalized, mcq_score_normalized, voice_score_normalized, cv_relevance_score, selectivity_score, profile_completeness, recency_score) is in [0.0, 1.0], the `computeRankScore` function SHALL return a rank_score in [0.00, 1.00].

**Validates: Requirements 8.1**

### Property 8: Candidate-facing data never exposes weights or criterion scores

*For any* candidate data object that includes weight configuration fields, criterion score fields, or matching formula details, the candidate-facing serialization SHALL strip all such fields from the output.

**Validates: Requirements 11.1**

## Error Handling

| Scenario | Handling | Requirement |
|----------|----------|-------------|
| Claude returns invalid criterion scores | Retry up to 3 times, then default to cv_relevance_score = 0.5 and log to audit_logs | 6.4, 6.5 |
| Claude API call fails (network/timeout) | Default to cv_relevance_score = 0.5, log warning | 6.5 |
| No CV extracted data for candidate | Default to cv_relevance_score = 0.5, skip Claude call | 10.1 |
| No private_job_context for role | Default to cv_relevance_score = 0.5, skip Claude call | 10.2 |
| Weight fields provided but don't sum to 100 | Return HTTP 400 with descriptive error | 5.3 |
| Weight fields partially provided (e.g., only 3 of 5) | Return HTTP 400 — all five must be present if any are | 5.2 |
| max_possible = 0 in normalisation (defensive) | Default to 0.5 | 7.4 |
| Existing role-post payload without weight fields | Apply default weights silently | 5.4, 15.2 |

## Testing Strategy

### Property-Based Tests (fast-check)

The project uses `fast-check` for property-based testing (as seen in existing tests like `selectivity-score.test.ts`). Each property test runs a minimum of 100 iterations.

**New test file: `supabase/tests/matching-weights.test.ts`**

Properties to implement:
1. **Property 1** — `rankToWeights` sum and mapping correctness
2. **Property 2** — Weight validation accepts/rejects correctly
3. **Property 3** — Criterion score validation accepts/rejects correctly
4. **Property 4** — `computeWeightedCvRelevance` output range [0, 1]
5. **Property 5** — Max scores → 1.00
6. **Property 6** — Zero scores → 0.00
7. **Property 7** — `computeRankScore` output range [0, 1]
8. **Property 8** — Candidate serialization strips weight/score fields

Tag format: `Feature: matching-weights, Property N: [description]`

### Unit Tests

- Weight validation edge cases (negative numbers, floats, missing fields)
- Background match label derivation at boundary values (0.39, 0.4, 0.69, 0.7)
- Top-two criteria selection with tied scores
- Repost weight copying and confirmation reset
- Default weight application when no weights provided
- Claude prompt construction with various input shapes

### Integration Tests

- Claude API call parameters verification (mock-based)
- Audit log entry structure verification
- Database constraint enforcement (weights_sum_100)
- End-to-end role posting with weights → matching → review queue

### Backward Compatibility Tests

- Run all 8 existing test files without modification
- Verify `RANKING_WEIGHTS` export exists with expected shape
- Verify `computeRankScore` accepts existing `RankingInputs` shape
