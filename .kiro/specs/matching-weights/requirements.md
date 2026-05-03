# Requirements Document

## Introduction

This feature introduces hirer-configurable matching weights and deterministic CV relevance scoring to the CutTheCrap hiring platform. Hirers can set the relative importance of five matching criteria when posting a role, and the platform uses those weights to compute a weighted CV relevance score. All Claude API calls for scoring use deterministic settings (temperature 0, top_k 1) to ensure reproducible, auditable rankings. The existing ranking formula is updated to incorporate the new weighted CV relevance score alongside skills overlap, MCQ, voice, selectivity, profile completeness, and recency components.

The user has explicitly requested that all existing functionality and tests continue to work. All changes must be backward-compatible: existing roles without configured weights use the default formula, existing ranking tests pass without modification, and the role-post validation accepts the new optional fields without breaking current payloads.

## Glossary

- **Hirer_Web**: The Next.js hirer web application in `hirer-web/`.
- **Matching_Engine**: The Supabase edge function in `supabase/functions/matching-engine/` that computes eligibility and ranking for candidate-role pairs.
- **CV_Relevance_Scorer**: The component within the Matching_Engine that calls Claude to score a candidate's CV data against a role's private job context, now using five discrete criterion scores and role-specific weights.
- **Role_Post_Function**: The Supabase edge function in `supabase/functions/role-post/` that validates and inserts new roles.
- **Review_Queue**: The `review_queue` database table that stores ranked candidates for hirer review.
- **Audit_Logs**: The `audit_logs` database table that records all matching engine actions for auditability.
- **Rank_Score**: The final composite score (0.0–1.0) used to order candidates in the review queue.
- **Criterion_Score**: An integer score (0, 1, or 2 for most criteria; 0 or 1 for Trajectory) assigned by Claude for a single matching criterion.
- **Weighted_CV_Relevance_Score**: The normalised score (0.00–1.00) computed in application code from the five criterion scores and the role's configured weights.
- **Weight_Configuration**: The set of five integer weights (summing to 100) that a hirer assigns to the five matching criteria for a role.
- **Preset**: A predefined Weight_Configuration that a hirer can select and optionally adjust.
- **Match_Label**: A human-readable label (Strong / Good / Possible) derived from the final Rank_Score, shown to candidates.
- **Background_Match_Label**: A human-readable label (Strong background match / Relevant background / Limited background match) derived from the Weighted_CV_Relevance_Score, shown to hirers on the candidate review card.

## Requirements

### Requirement 1: Database Schema for Matching Weights

**User Story:** As a platform operator, I want the roles table to store per-role matching weights and formula confirmation status, so that each role's scoring configuration is persisted and auditable.

#### Acceptance Criteria

1. THE Database SHALL add columns to the roles table via migration 20240023: weight_domain_relevance SMALLINT NOT NULL DEFAULT 25, weight_scale_match SMALLINT NOT NULL DEFAULT 20, weight_skills_depth SMALLINT NOT NULL DEFAULT 25, weight_seniority_signals SMALLINT NOT NULL DEFAULT 20, weight_trajectory SMALLINT NOT NULL DEFAULT 10, matching_formula_confirmed BOOLEAN NOT NULL DEFAULT false, matching_formula_confirmed_at TIMESTAMPTZ.
2. THE Database SHALL enforce a CHECK constraint named weights_sum_100 ensuring weight_domain_relevance + weight_scale_match + weight_skills_depth + weight_seniority_signals + weight_trajectory = 100.
3. THE Database SHALL add columns to the review_queue table: score_domain_relevance SMALLINT, score_scale_match SMALLINT, score_skills_depth SMALLINT, score_seniority_signals SMALLINT, score_trajectory SMALLINT, to store the raw criterion scores from Claude.
4. WHEN the migration runs against a database with existing roles, THE Database SHALL apply the default weight values (25, 20, 25, 20, 10) to all existing rows without breaking existing data.

### Requirement 2: Weight Configuration UI on Role Posting Form

**User Story:** As a hirer, I want to configure matching weights when posting a role using a drag-to-rank interface, so that candidate ranking reflects what matters most for this specific hire.

#### Acceptance Criteria

1. THE Hirer_Web role posting form SHALL include a matching priority section after the private job context field, labelled "What matters most for this role? Rank from most to least important."
2. THE weight configuration section SHALL present five criteria as a drag-to-rank list with plain English labels and helper text: "Domain Relevance" with helper "Have they worked in a similar industry or problem space?", "Scale Match" with helper "Have they worked at similar scale to what you need?", "Skills Depth" with helper "Can you see evidence of required skills in their actual work?", "Seniority Signals" with helper "Do they show ownership, leadership, and decision making?", "Trajectory" with helper "Is their career moving toward this kind of role?".
3. WHEN a hirer drags criteria to reorder them, THE Hirer_Web SHALL convert the rank positions to weights automatically: Rank 1 = 35 points, Rank 2 = 25 points, Rank 3 = 20 points, Rank 4 = 12 points, Rank 5 = 8 points, totalling 100 points.
4. WHEN a hirer reorders criteria, THE Hirer_Web SHALL show a live preview: "Candidates who match on [Rank 1 criterion] and [Rank 2 criterion] will rank highest for this role."
5. THE weight configuration SHALL be optional. WHEN a hirer does not interact with the weight configuration section, THE Hirer_Web SHALL submit the default weights (Domain Relevance: 25, Scale Match: 20, Skills Depth: 25, Seniority Signals: 20, Trajectory: 10).

### Requirement 3: Weight Presets

**User Story:** As a hirer, I want to select from predefined weight presets so that I can quickly configure weights for common hiring scenarios without manual ranking.

#### Acceptance Criteria

1. THE Hirer_Web weight configuration section SHALL offer three selectable presets: "Experienced specialist" (Domain Relevance: 35, Skills Depth: 30, Scale Match: 20, Seniority Signals: 10, Trajectory: 5), "High potential fast learner" (Trajectory: 35, Skills Depth: 25, Domain Relevance: 20, Scale Match: 10, Seniority Signals: 10), "Scale and execution" (Scale Match: 35, Skills Depth: 25, Seniority Signals: 20, Domain Relevance: 15, Trajectory: 5).
2. WHEN a hirer selects a preset, THE Hirer_Web SHALL auto-populate the weight values and reorder the drag list to match the preset ranking.
3. WHEN a hirer selects a preset and then manually adjusts the ranking, THE Hirer_Web SHALL update the weights to reflect the new manual ranking, overriding the preset values.

### Requirement 4: Formula Review Confirmation

**User Story:** As a platform operator, I want hirers to explicitly confirm their matching formula before posting a role, so that weight configuration is a deliberate, auditable decision.

#### Acceptance Criteria

1. WHEN a hirer submits a role, THE Hirer_Web SHALL display a plain English summary of the configured weights before the submit button, showing each criterion and its assigned weight.
2. THE Hirer_Web SHALL display a mandatory checkbox below the summary: "I have reviewed the matching criteria and weights for this role. I understand candidates will be ranked based on these priorities."
3. THE Hirer_Web SHALL prevent role submission until the mandatory checkbox is ticked.
4. THE Role_Post_Function SHALL accept and store the matching_formula_confirmed flag and matching_formula_confirmed_at timestamp when a role is posted.
5. WHEN a hirer reposts a role, THE Hirer_Web SHALL reset the confirmation checkbox so the hirer must re-confirm the formula for the reposted role.
6. THE Hirer_Web dashboard role detail SHALL display "Matching formula reviewed and confirmed on [date]" and show the weights configured for that role.

### Requirement 5: Role Post Backend — Weight Validation and Storage

**User Story:** As a platform operator, I want the role posting backend to validate and store matching weights, so that only valid weight configurations are persisted.

#### Acceptance Criteria

1. THE Role_Post_Function SHALL accept optional weight fields in the request body: weight_domain_relevance, weight_scale_match, weight_skills_depth, weight_seniority_signals, weight_trajectory, matching_formula_confirmed.
2. WHEN weight fields are provided, THE Role_Post_Function SHALL validate that all five weights are integers between 0 and 100 and that they sum to exactly 100.
3. IF weight validation fails, THEN THE Role_Post_Function SHALL return HTTP 400 with a descriptive error message.
4. WHEN weight fields are not provided, THE Role_Post_Function SHALL use the default values (25, 20, 25, 20, 10) for the inserted role.
5. THE Role_Post_Function SHALL store matching_formula_confirmed and matching_formula_confirmed_at alongside the role data.
6. WHEN a role is reposted, THE Role_Post_Function SHALL set matching_formula_confirmed to false and matching_formula_confirmed_at to null on the new role, regardless of the original role's confirmation status.
7. WHEN a hirer reposts a role, THE Role_Post_Function SHALL copy the weight configuration (weight_domain_relevance, weight_scale_match, weight_skills_depth, weight_seniority_signals, weight_trajectory) from the original role as the default starting point for the reposted role. The hirer can adjust before confirming.

### Requirement 6: Deterministic CV Relevance Scoring with Five Criteria

**User Story:** As a platform operator, I want CV relevance scoring to use deterministic Claude settings and a structured five-criterion rubric, so that scoring is reproducible, fair, and auditable.

#### Acceptance Criteria

1. THE CV_Relevance_Scorer SHALL call the Claude API with these exact settings: model "claude-sonnet-4-20250514", temperature 0, top_p 1, top_k 1, max_tokens 1000.
2. THE CV_Relevance_Scorer SHALL instruct Claude to return exactly five criterion scores as discrete integers: Domain Relevance (0, 1, or 2), Scale Match (0, 1, or 2), Skills Depth (0, 1, or 2), Seniority Signals (0, 1, or 2), Trajectory (0 or 1). Maximum raw total is 9.
3. THE CV_Relevance_Scorer SHALL validate every Claude response: each criterion score must be an exact integer within its allowed range, and the total must equal the sum of the five individual scores.
4. IF Claude response validation fails, THEN THE CV_Relevance_Scorer SHALL retry the Claude call up to 3 times.
5. IF validation fails after 3 retries, THEN THE CV_Relevance_Scorer SHALL default the Weighted_CV_Relevance_Score to 0.5 (neutral) and flag the evaluation for review in audit_logs.
6. THE CV_Relevance_Scorer SHALL compute the normalised Weighted_CV_Relevance_Score in application code (not by Claude): weighted_total = ((domain_relevance_score × weight_domain_relevance) + (scale_match_score × weight_scale_match) + (skills_depth_score × weight_skills_depth) + (seniority_signals_score × weight_seniority_signals) + (trajectory_score × weight_trajectory)) / 100; max_possible = ((2 × weight_domain_relevance) + (2 × weight_scale_match) + (2 × weight_skills_depth) + (2 × weight_seniority_signals) + (1 × weight_trajectory)) / 100; cv_relevance_score = weighted_total / max_possible, rounded to 2 decimal places, always in range 0.00 to 1.00.
7. THE CV_Relevance_Scorer SHALL store the five raw criterion scores on the review_queue row for the candidate-role pair.

### Requirement 7: Weighted CV Relevance Score Normalisation Properties

**User Story:** As a platform operator, I want the weighted score normalisation to be mathematically correct for all valid weight configurations, so that no weight configuration produces scores outside [0, 1] or introduces bias.

#### Acceptance Criteria

1. FOR ALL valid Weight_Configurations (five non-negative integers summing to 100) AND all valid Criterion_Score combinations, THE normalised Weighted_CV_Relevance_Score SHALL be in the range [0.00, 1.00].
2. WHEN all criterion scores are at their maximum values (2, 2, 2, 2, 1), THE normalised Weighted_CV_Relevance_Score SHALL equal 1.00 for any valid Weight_Configuration.
3. WHEN all criterion scores are 0, THE normalised Weighted_CV_Relevance_Score SHALL equal 0.00 for any valid Weight_Configuration.
4. FOR ALL valid Weight_Configurations where max_possible equals 0 (all weights are 0, which is impossible given the sum-to-100 constraint, but as a defensive check), THE CV_Relevance_Scorer SHALL default to 0.5 rather than dividing by zero.

### Requirement 8: Updated Ranking Formula

**User Story:** As a platform operator, I want the matching engine to use the updated ranking formula that incorporates the weighted CV relevance score, so that candidate ordering reflects the new scoring system.

#### Acceptance Criteria

1. THE Matching_Engine SHALL compute the final Rank_Score using the formula: rank_score = (skills_overlap_score × 0.35) + (mcq_score_normalized × 0.25) + (voice_score_normalized × 0.20) + (cv_relevance_score × 0.10) + (selectivity_score × 0.05) + (profile_completeness × 0.03) + (recency_score × 0.02).
2. THE Matching_Engine SHALL retrieve the role's weight configuration from the roles table and pass it to the CV_Relevance_Scorer for computing the weighted cv_relevance_score.
3. WHEN a role has no custom weights (uses defaults), THE Matching_Engine SHALL use the default weights (25, 20, 25, 20, 10) for cv_relevance computation.
4. THE Matching_Engine SHALL maintain backward compatibility: existing roles with default weights SHALL produce the same relative ranking order as before the change.

### Requirement 9: Audit Logging for Weighted Scoring

**User Story:** As a platform operator, I want audit logs to record the full raw criterion scores and the weights used for every CV relevance evaluation, so that scoring decisions are fully traceable.

#### Acceptance Criteria

1. THE Audit_Logs SHALL record for every cv_relevance evaluation: the five raw criterion scores (domain_relevance, scale_match, skills_depth, seniority_signals, trajectory), the five weights used (from the role configuration), the computed weighted_total, max_possible, and final cv_relevance_score, and whether the evaluation used default weights or custom weights.
2. THE Audit_Logs SHALL record the full ranking formula components alongside the cv_relevance breakdown for each matching engine run.

### Requirement 10: Fallback Defaults for Missing Data

**User Story:** As a platform operator, I want the system to handle missing CV data and missing private job context gracefully, so that candidates and roles with incomplete data are not unfairly penalised or advantaged.

#### Acceptance Criteria

1. WHEN a candidate has no CV extracted data, THE CV_Relevance_Scorer SHALL default the cv_relevance_score to 0.5 (neutral) without calling Claude.
2. WHEN a role has no private_job_context, THE CV_Relevance_Scorer SHALL default the cv_relevance_score to 0.5 (neutral) without calling Claude.

### Requirement 11: Candidate Privacy — Weight and Score Concealment

**User Story:** As a platform operator, I want matching weights, criterion scores, and the matching formula to never be exposed to candidates, so that the ranking system remains fair and tamper-resistant.

#### Acceptance Criteria

1. THE weights, criterion scores, matching formula, and weight configuration SHALL NOT be exposed to candidates in any API response, UI component, or data query.
2. THE candidate-facing Match_Label (Strong / Good / Possible) SHALL be derived from the final Rank_Score only, with no indication of the underlying criteria or weights.

### Requirement 12: Hirer Candidate Review Card — Background Match Display

**User Story:** As a hirer, I want to see a background match label and the top two contributing criteria on each candidate review card, so that I understand why a candidate ranked the way they did without seeing raw numbers.

#### Acceptance Criteria

1. THE Hirer_Web candidate review card SHALL display a Background_Match_Label: "Strong background match" when cv_relevance_score >= 0.7, "Relevant background" when cv_relevance_score >= 0.4 and < 0.7, "Limited background match" when cv_relevance_score < 0.4.
2. THE Hirer_Web candidate review card SHALL display the top two contributing criteria as a simple visual: "Matched on: [Criterion 1] ●●● [Criterion 2] ●●", where the number of dots reflects the criterion score (0 dots for 0, 2 dots for 1, 3 dots for 2; Trajectory uses 2 dots for 1).
3. THE Hirer_Web candidate review card SHALL NOT display any raw numbers, weights, or the matching formula to the hirer.

### Requirement 13: Hirer Dashboard — Confirmed Weights Display

**User Story:** As a hirer, I want to see the confirmed matching weights for each role on my dashboard, so that I can review what priorities I set for each role.

#### Acceptance Criteria

1. THE Hirer_Web dashboard SHALL display for each role: the five criteria with their configured weights, and the confirmation status ("Matching formula reviewed and confirmed on [date]" or "Not confirmed").
2. WHEN a role has default weights and was not explicitly confirmed, THE Hirer_Web dashboard SHALL display "Default matching formula" with the default weight values.

### Requirement 14: Global Deterministic Claude API Settings

**User Story:** As a platform operator, I want all Claude API calls throughout the platform to use deterministic settings, so that the same input always produces the same output for fairness and auditability.

#### Acceptance Criteria

1. THE CV_Relevance_Scorer Claude call SHALL use model "claude-sonnet-4-20250514", temperature 0, top_p 1, top_k 1, max_tokens 1000.
2. THE existing cv-extract Claude call SHALL continue using its current model (claude-haiku-4-5) but SHALL be updated to use temperature 0, top_k 1 for determinism. The model may differ but deterministic settings are universal.
3. THE voice-scorer Claude call SHALL continue using its current model (claude-haiku-4-5) but SHALL be updated to use temperature 0, top_k 1 for determinism. The model may differ but deterministic settings are universal.
4. ALL Claude API calls across the platform SHALL use temperature 0 without exception. No Claude call shall use temperature above 0 unless explicitly justified in a code comment.

### Requirement 15: Backward Compatibility

**User Story:** As a platform operator, I want all existing tests and functionality to continue working after this feature is deployed, so that the new feature does not introduce regressions.

#### Acceptance Criteria

1. THE migration SHALL use DEFAULT values on all new columns so that existing roles are valid without manual data backfill.
2. THE Role_Post_Function SHALL continue to accept role posting requests that do not include weight fields, applying default weights silently.
3. THE Matching_Engine ranking formula change SHALL preserve the existing RANKING_WEIGHTS export and computeRankScore function signature for backward compatibility with existing tests.
4. THE existing test files (selectivity-score.test.ts, p2-assessment-gate.test.ts, p1-demographic-exclusion.test.ts, p4-identity-reveal-guard.test.ts, p5-voice-score-roundtrip.test.ts, p6-selectivity-monotonicity.test.ts, p8-array-constraints.test.ts, tab-flag.test.ts) SHALL continue to pass without modification.
