# Product Analytics

CutTheCrapp uses PostHog only for product analytics, funnel tracking, selective debugging, and future feature flags. Analytics must not be used for hiring decisions or candidate ranking.

## Environment

Set these in the Next.js web app environment:

```bash
NEXT_PUBLIC_POSTHOG_KEY=
NEXT_PUBLIC_POSTHOG_HOST=https://us.i.posthog.com
```

If either value is missing, analytics no-ops and the app continues normally.

## Privacy Rules

Allowed properties are internal IDs and coarse product context only:

- `user_id`, `candidate_id`, `hirer_id`, `role_id`, `company_id`
- `user_type`, `app_area`, `role_level`, `role_family`
- `step_name`, `source_page`, `question_count`
- `assessment_duration_seconds`, `completion_status`
- `score_band` or `signal_level` only if already visible in the product

Never send:

- names, emails, phone numbers, CV text, transcript text, answer text
- voice/audio, private role context, free-text answers
- nationality, gender, age, disability, religion, ethnicity, or demographic traits

## Session Replay

Session replay is disabled in code by default. Do not enable unrestricted replay.

Before enabling replay for a specific flow:

1. Enable only through a targeted PostHog flag.
2. Confirm sensitive fields and containers are masked.
3. Do not record CV content, MCQ answers, voice/transcript fields, private role context, names, emails, or phone numbers.
4. Prefer short-lived sampling for debugging specific onboarding, role creation, question setup, or assessment issues.

Initial reserved flags:

- `enable_session_replay_candidate_onboarding`
- `enable_session_replay_hirer_role_creation`

## Feature Flags

Feature flag access goes through `analytics.isFeatureEnabled()`.

Reserved flags:

- `enable_platform_question_packs`
- `enable_candidate_assessment_v2`
- `enable_hirer_role_creation_v2`
- `enable_session_replay_candidate_onboarding`
- `enable_session_replay_hirer_role_creation`
