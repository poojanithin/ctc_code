# Tasks

## Task 1: Database Migration
- [x] 1.1 Create migration file `supabase/migrations/20240023000000_matching_weights.sql` that adds weight columns to `roles` table: `weight_domain_relevance SMALLINT NOT NULL DEFAULT 25`, `weight_scale_match SMALLINT NOT NULL DEFAULT 20`, `weight_skills_depth SMALLINT NOT NULL DEFAULT 25`, `weight_seniority_signals SMALLINT NOT NULL DEFAULT 20`, `weight_trajectory SMALLINT NOT NULL DEFAULT 10`, `matching_formula_confirmed BOOLEAN NOT NULL DEFAULT false`, `matching_formula_confirmed_at TIMESTAMPTZ`
- [x] 1.2 Add CHECK constraint `weights_sum_100` ensuring `weight_domain_relevance + weight_scale_match + weight_skills_depth + weight_seniority_signals + weight_trajectory = 100`
- [x] 1.3 Add criterion score columns to `review_queue` table: `score_domain_relevance SMALLINT`, `score_scale_match SMALLINT`, `score_skills_depth SMALLINT`, `score_seniority_signals SMALLINT`, `score_trajectory SMALLINT`

## Task 2: Role Post Backend — Weight Validation and Storage
- [x] 2.1 Update `supabase/functions/role-post/validation.ts` — add optional weight fields (`weight_domain_relevance`, `weight_scale_match`, `weight_skills_depth`, `weight_seniority_signals`, `weight_trajectory`, `matching_formula_confirmed`) to `RolePostBody` interface and add validation: if any weight field is present, all five must be present, each must be an integer in [0, 100], and they must sum to exactly 100
- [x] 2.2 Update `supabase/functions/role-post/index.ts` — include weight fields and `matching_formula_confirmed`/`matching_formula_confirmed_at` in the role insert payload. When weight fields are not provided, rely on database defaults. When `reposted_from` is provided, copy weight columns from the original role and set `matching_formula_confirmed = false`, `matching_formula_confirmed_at = null`
- [x] 2.3 Update the dashboard repost handler in `hirer-web/src/app/dashboard/page.tsx` — fetch and pass weight columns when reposting a role

## Task 3: CV Relevance Scorer Module
- [x] 3.1 Create `supabase/functions/matching-engine/cv-relevance-scorer.ts` with the `CriterionScores` interface, `validateCriterionScores` function, `computeWeightedCvRelevance` pure function, and `scoreCvRelevanceWithCriteria` function that calls Claude with the five-criterion rubric (model `claude-sonnet-4-20250514`, temperature 0, top_p 1, top_k 1, max_tokens 1000), validates the response, retries up to 3 times on validation failure, and defaults to 0.5 on exhausted retries
- [x] 3.2 Add fallback logic: return 0.5 without calling Claude when candidate has no CV data or role has no `private_job_context`
- [x] 3.3 Add `WeightConfig` interface and export `computeWeightedCvRelevance` as a pure function for testing

## Task 4: Updated Ranking Formula
- [x] 4.1 Update `supabase/functions/matching-engine/ranking.ts` — change `RANKING_WEIGHTS` to `{ skills_overlap: 0.35, mcq_score: 0.25, voice_score: 0.20, cv_relevance: 0.10, selectivity: 0.05, profile_completeness: 0.03, recency: 0.02 }` and update `computeRankScore` to use the new formula. Preserve the `RankingInputs` and `RankingResult` interfaces (extend `RankingResult.components` to include all new fields)
- [x] 4.2 Update `supabase/tests/helpers/ranking-node.ts` — mirror the new `RANKING_WEIGHTS` and `computeRankScore` formula so the Node.js test helper matches the Deno implementation
- [x] 4.3 Update `supabase/functions/matching-engine/index.ts` — import and use `scoreCvRelevanceWithCriteria` from the new module, fetch role weight configuration, pass weights to the scorer, store raw criterion scores on the review_queue row, and extend audit log metadata with the cv_relevance breakdown

## Task 5: Deterministic Claude API Settings
- [x] 5.1 Update `supabase/functions/cv-extract/index.ts` — add `temperature: 0, top_k: 1` to the Claude API call body in `extractFromClaude`
- [x] 5.2 Update `supabase/functions/voice-scorer/index.ts` — add `temperature: 0, top_k: 1` to the Claude API call body in `callClaude`

## Task 6: Weight Configuration UI
- [x] 6.1 Add the weight configuration section to `hirer-web/src/app/roles/new/page.tsx` after the private job context field — render five criteria with labels, helper text, and up/down reorder buttons. Implement `rankToWeights` pure function (Rank 1=35, 2=25, 3=20, 4=12, 5=8). Show live preview sentence: "Candidates who match on [Rank 1] and [Rank 2] will rank highest for this role."
- [x] 6.2 Add three preset buttons (Experienced specialist, High potential fast learner, Scale and execution) that reorder the criteria list to match the preset ranking
- [x] 6.3 Add formula confirmation section — plain English summary of weights, mandatory checkbox, and disable submit button until checkbox is ticked. Include weight fields and `matching_formula_confirmed` in the form submission payload

## Task 7: Hirer Review Card Updates
- [x] 7.1 Update `hirer-web/src/app/roles/[roleId]/review/page.tsx` — fetch `score_domain_relevance`, `score_scale_match`, `score_skills_depth`, `score_seniority_signals`, `score_trajectory`, and `cv_relevance_score` from review_queue. Add `getBackgroundMatchLabel` function and display the Background_Match_Label on the candidate card
- [x] 7.2 Add top-two contributing criteria display — sort criteria by `score × weight` descending, show top two with dot indicators (0=no dots, 1=●●, 2=●●●; Trajectory 1=●●). Do not display any raw numbers, weights, or formula

## Task 8: Dashboard Updates
- [ ] 8.1 Update `hirer-web/src/app/dashboard/page.tsx` — fetch weight columns and `matching_formula_confirmed`/`matching_formula_confirmed_at` for each role. Display the five criteria with their weights and confirmation status ("Matching formula reviewed and confirmed on [date]" or "Default matching formula")

## Task 9: Property-Based Tests
- [x] 9.1 Create `supabase/tests/helpers/matching-weights-node.ts` — Node.js-compatible re-implementations of `rankToWeights`, `validateWeights`, `validateCriterionScores`, and `computeWeightedCvRelevance` pure functions for testing
- [ ] 9.2 Create `supabase/tests/matching-weights.test.ts` with property-based tests using fast-check:
  - [x] 9.2.1 Property 1: rankToWeights sum always equals 100 and rank positions map correctly (min 100 runs)
  - [x] 9.2.2 Property 2: weight validation accepts valid tuples (sum=100, each in [0,100]) and rejects invalid ones (min 100 runs)
  - [x] 9.2.3 Property 3: criterion score validation accepts valid objects and rejects invalid ones (min 100 runs)
  - [x] 9.2.4 Property 4: computeWeightedCvRelevance output is always in [0.00, 1.00] for valid inputs (min 100 runs)
  - [x] 9.2.5 Property 5: max criterion scores (2,2,2,2,1) produce exactly 1.00 for any valid weights (min 100 runs)
  - [x] 9.2.6 Property 6: zero criterion scores produce exactly 0.00 for any valid weights (min 100 runs)
  - [x] 9.2.7 Property 7: computeRankScore output is always in [0.00, 1.00] for valid component scores (min 100 runs)
  - [x] 9.2.8 Property 8: candidate-facing serialization never exposes weight or criterion score fields (min 100 runs)

## Task 10: Backward Compatibility Verification
- [x] 10.1 Run all existing test files (`selectivity-score.test.ts`, `p2-assessment-gate.test.ts`, `p1-demographic-exclusion.test.ts`, `p4-identity-reveal-guard.test.ts`, `p5-voice-score-roundtrip.test.ts`, `p6-selectivity-monotonicity.test.ts`, `p8-array-constraints.test.ts`, `tab-flag.test.ts`) and verify they pass without modification
