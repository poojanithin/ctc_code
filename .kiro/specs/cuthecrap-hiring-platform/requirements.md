# Requirements Document

## Introduction

CutTheCrap is a two-sided hiring platform that eliminates bias, noise, and friction from the hiring process. Candidates and hirers interact through anonymous, structured profiles with no free text, no photos, and no demographic data. Both sides swipe on cards — candidates on roles, hirers on candidates. A mutual match reveals full contact details and the platform steps back. The system enforces anti-discrimination rules technically, not by policy. Phase 1 covers candidate signup, structured profiles, MCQ + voice assessments, Tinder-style swipe UI, hirer role posting with mandatory custom questions, matching logic, and realtime match reveal with notifications.

## Glossary

- **Candidate_App**: The React Native (Expo) mobile application used by candidates on iOS and Android
- **Hirer_Web**: The Next.js web application used by hirers to post roles and review candidates
- **Backend**: The Supabase-based server handling authentication, database, storage, realtime subscriptions, and API routes
- **Assessment_Gate**: The combined MCQ test and voice note evaluation a candidate must complete before their profile goes live for a role
- **MCQ_Test**: A timed multiple-choice questionnaire drawn from the hirer's question bank for a specific role category
- **Voice_Scorer**: The async pipeline that transcribes a candidate's voice note via Whisper API and scores it via Claude API
- **Question_Bank**: A hirer's persistent library of MCQ questions organized by tag, reusable across roles
- **Matching_Engine**: The server-side logic that determines candidate-role eligibility and ranks candidates within a hirer's review queue
- **Match**: A mutual yes — both candidate and hirer swiped right on each other — triggering contact reveal
- **Swipe_Card**: The UI card element presented to candidates (showing roles) or hirers (showing candidates), supporting left/right swipe or keyboard navigation
- **Role**: A job posting created by a hirer with structured fields, required skills, salary range, and custom MCQ questions
- **Selectivity_Score**: A ranking signal derived from how selective a candidate is — fewer yes swipes yields a higher score
- **RLS**: Row Level Security — Supabase database-level access control ensuring users can only read/write their own data
- **Candidate_Identity_Table**: A separate database table storing candidate last name and contact email, never joined to the main candidates table unless matched=true
- **Review_Queue**: The top 30 matched candidates shown to a hirer for a specific role, ranked by the Matching_Engine

## Requirements

### Requirement 1: Candidate Signup

**User Story:** As a candidate, I want to sign up quickly with email or Google, so that I can start building my profile without friction.

#### Acceptance Criteria

1. WHEN a candidate submits a valid email and password, THE Backend SHALL create a candidate account and return an authenticated session token.
2. WHEN a candidate selects Google OAuth, THE Backend SHALL authenticate via Supabase Auth and create a candidate account upon first login.
3. WHEN a candidate submits an email that already exists, THE Backend SHALL reject the signup and return an "account already exists" error.
4. THE Backend SHALL issue JWT tokens with a maximum expiry of 1 hour and rotate refresh tokens on each use.
5. WHEN a candidate logs out, THE Backend SHALL invalidate the current session and refresh token.

### Requirement 2: Candidate Profile

**User Story:** As a candidate, I want to fill out a structured profile with no free text, so that I am evaluated on skills and experience only.

#### Acceptance Criteria

1. THE Candidate_App SHALL present a structured profile form requiring: first name, role category, years of experience, top 5 skills (tag select), "what you want next" preference, work preference, and city.
2. THE Candidate_App SHALL restrict role category selection to: Engineering, Design, Product, Marketing, Operations, Finance, or Other.
3. THE Candidate_App SHALL restrict years of experience selection to: 0-2, 3-5, 6-10, or 10+.
4. WHEN a candidate selects a role category, THE Candidate_App SHALL display 2-3 category-specific structured fields as dropdown or tag select inputs (e.g., Engineering: strongest area, primary language, last role type).
5. THE Candidate_App SHALL provide optional link fields for portfolio URL, GitHub URL, and LinkedIn URL.
6. THE Candidate_App SHALL NOT display or collect fields for photo, CV, nationality, age, gender, or marital status.
7. THE Backend SHALL store the candidate's last name and contact email in the Candidate_Identity_Table, separate from the main candidates table.
8. WHEN a candidate submits a profile with any required field missing, THE Candidate_App SHALL highlight the missing fields and prevent submission.

### Requirement 3: MCQ Assessment

**User Story:** As a candidate, I want to complete a timed MCQ test for a role, so that my knowledge is evaluated fairly and consistently.

#### Acceptance Criteria

1. WHEN a candidate starts an MCQ assessment for a role, THE Backend SHALL serve all available questions from the hirer's Question_Bank for that role, up to a maximum of 10. IF the role has fewer than 10 questions, THE Backend SHALL serve all available questions.
2. THE Candidate_App SHALL display a visible countdown timer of 90 seconds per question that cannot be paused.
3. WHEN the 90-second timer expires for a question, THE Candidate_App SHALL auto-advance to the next question and record no answer for the expired question.
4. THE Candidate_App SHALL present all questions as MCQ or drag-and-drop format with zero free text input.
5. WHEN a candidate switches tabs or leaves the app during the MCQ_Test, THE Backend SHALL increment the tab flag counter for that assessment.
6. WHEN the tab flag counter reaches 3, THE Backend SHALL invalidate the assessment and require the candidate to retake the test.
7. WHEN a candidate completes the MCQ_Test, THE Backend SHALL calculate and store the score as a percentage.
8. THE Backend SHALL expose the MCQ score percentage to the hirer but SHALL NOT expose the MCQ score to the candidate.

### Requirement 4: Voice Note Assessment

**User Story:** As a candidate, I want to record a short voice note answering a role-specific question, so that hirers can evaluate my communication without hearing my voice directly.

#### Acceptance Criteria

1. WHEN a candidate starts the voice assessment, THE Candidate_App SHALL display one question from the hirer's Question_Bank specific to the role.
2. THE Candidate_App SHALL enforce a maximum recording duration of 60 seconds.
3. WHEN a candidate submits a voice recording, THE Backend SHALL upload the audio file to Supabase storage and enqueue it for async processing.
4. THE Voice_Scorer SHALL transcribe the audio using Whisper API, then score the transcript using Claude API for relevance (1-10), clarity (1-10), specificity (1-10), and red flags.
5. THE Voice_Scorer SHALL produce a JSON output containing: relevance score, clarity score, specificity score, overall score, a 2-3 sentence plain English summary, and a red flags array.
6. THE Voice_Scorer SHALL include the instruction "Score content only. Do not infer gender, accent, nationality, or background" in every Claude API prompt.
7. WHEN voice scoring completes, THE Backend SHALL delete the raw audio file within 1 hour of transcription and delete the transcript after scoring, storing only the score and summary permanently.
8. THE Backend SHALL expose the voice summary and score to the hirer but SHALL NOT expose the voice score or summary to the candidate.
9. THE Voice_Scorer SHALL complete the full processing pipeline (Whisper transcription + Claude scoring) within 30 seconds of dequeue.
10. IF the Voice_Scorer fails to process a recording, THEN THE Backend SHALL retry the job up to 3 times before marking the assessment as failed and notifying the candidate to re-record.

### Requirement 5: Assessment Gate Enforcement

**User Story:** As a platform operator, I want candidate profiles to go live only after completing both assessments, so that hirers always see evaluated candidates.

#### Acceptance Criteria

1. THE Backend SHALL mark a candidate's profile as live for a specific role only after both the MCQ_Test and voice note assessment are completed and valid for that role.
2. WHEN a candidate has not completed the Assessment_Gate for a role, THE Matching_Engine SHALL exclude that candidate from the hirer's Review_Queue for that role.
3. WHEN a candidate's MCQ_Test is invalidated due to 3 tab flags, THE Backend SHALL require the candidate to retake the MCQ_Test before the profile can go live.

### Requirement 6: Candidate Role Cards and Swiping

**User Story:** As a candidate, I want to swipe through role cards Tinder-style, so that I can quickly express interest in relevant roles.

#### Acceptance Criteria

1. THE Candidate_App SHALL display role cards in a swipe stack showing: role title, company size, work preference (Remote/Hybrid/On-site), city, salary range (min and max), required skills, and "what you'll do in week one."
2. THE Candidate_App SHALL NOT display the company name on role cards before a match.
3. WHEN a candidate swipes right on a role card, THE Backend SHALL record a "candidate_yes" for that application.
4. WHEN a candidate swipes left on a role card, THE Backend SHALL record a "candidate_no" and remove the role from the candidate's stack.
5. WHEN a candidate taps a role card, THE Candidate_App SHALL flip the card to show additional role details.
6. THE Backend SHALL enforce a maximum of 5 active applications per candidate at any time.
7. WHEN a candidate attempts to swipe right with 5 active applications, THE Candidate_App SHALL display a message indicating the application limit is reached.
8. WHEN an application has been pending for 72 hours without a hirer decision, THE Backend SHALL expire the application and free the candidate's slot.
9. THE Candidate_App SHALL render swipe card animations at 60 frames per second with physics-based motion.
10. THE Candidate_App SHALL load each new card within 500 milliseconds.

### Requirement 7: Candidate Application Withdrawal

**User Story:** As a candidate, I want to withdraw an active application, so that I can free up a slot and apply to a different role.

#### Acceptance Criteria

1. THE Candidate_App SHALL display a "Withdraw" action on each active application visible from the matches or cards screen.
2. WHEN a candidate taps "Withdraw" on an active application, THE Backend SHALL set the application status to withdrawn, remove the candidate from the hirer's Review_Queue for that role, and free the candidate's application slot.
3. THE Backend SHALL NOT allow withdrawal of an application that has already resulted in a Match.
4. WHEN a candidate withdraws an application, THE Backend SHALL log the withdrawal to the audit trail.

### Requirement 8: Candidate Profile Lifecycle

**User Story:** As a platform operator, I want inactive candidate profiles to auto-deactivate, so that hirers only see active candidates.

#### Acceptance Criteria

1. WHEN a candidate has not used the Candidate_App for 30 consecutive days, THE Backend SHALL deactivate the candidate's profile and remove the candidate from all Review_Queues.
2. WHEN a deactivated candidate opens the Candidate_App, THE Candidate_App SHALL display a reactivation prompt requiring one tap to reactivate.
3. WHEN a candidate taps the reactivation button, THE Backend SHALL reactivate the profile and update the last_active timestamp.

### Requirement 9: Hirer Signup

**User Story:** As a hirer, I want to sign up with my company details, so that I can start posting roles.

#### Acceptance Criteria

1. WHEN a hirer submits a valid email, password, company name, company size, and industry, THE Backend SHALL create a hirer account and return an authenticated session token.
2. WHEN a hirer selects Google OAuth, THE Backend SHALL authenticate via Supabase Auth and prompt for company name, company size, and industry on first login.
3. WHEN a hirer submits an email that already exists, THE Backend SHALL reject the signup and return an "account already exists" error.
4. THE Backend SHALL block signup from known disposable email domains (e.g., mailinator, tempmail, guerrillamail). THE Backend SHALL display a warning on consumer email domains (e.g., gmail, yahoo, hotmail) but SHALL NOT block signup from them.

### Requirement 10: Role Posting

**User Story:** As a hirer, I want to post a role using structured fields only, so that candidates see clear, comparable role information.

#### Acceptance Criteria

1. THE Hirer_Web SHALL present a role posting form with individual input fields for: role title, category, "what this person will do in week one" (max 280 characters), required skills (tag select, max 8), nice-to-have skills (tag select, max 4), experience needed (dropdown), work preference, city, salary minimum, salary maximum, and team size.
2. THE Hirer_Web SHALL require both salary minimum and salary maximum as mandatory fields.
3. THE Hirer_Web SHALL NOT allow free text areas, copy-paste job descriptions, or unstructured text input in the role posting form.
4. THE Hirer_Web SHALL require a minimum of 3 MCQ questions attached to the role before allowing submission.
5. WHEN a hirer submits a role with fewer than 3 MCQ questions, THE Hirer_Web SHALL block submission and display a message indicating the minimum question requirement.
6. WHEN a role is successfully posted, THE Backend SHALL set the role expiry to 7 days from the posting date.
7. WHEN a role reaches its 7-day expiry, THE Backend SHALL deactivate the role and remove it from candidate swipe stacks.

### Requirement 11: Question Bank Management

**User Story:** As a hirer, I want to manage a reusable library of MCQ questions, so that I can efficiently create assessments for new roles.

#### Acceptance Criteria

1. THE Hirer_Web SHALL display the Question_Bank as a table showing: question text, tag, number of roles using the question, and edit/delete actions.
2. WHEN a hirer creates a new MCQ question, THE Hirer_Web SHALL require: question text, 4 answer options (A, B, C, D), the correct answer marked, and a tag.
3. WHEN a hirer creates a new question during role posting, THE Backend SHALL auto-save the question to the Question_Bank for future reuse.
4. WHEN a hirer edits a question in the Question_Bank, THE Backend SHALL update the question and propagate changes to future assessments only, not to already-completed assessments.
5. WHEN a hirer deletes a question that is currently attached to an active role, THE Hirer_Web SHALL warn the hirer and require confirmation before deletion.
6. THE Hirer_Web SHALL allow filtering and searching the Question_Bank by tag.

### Requirement 12: Hirer Candidate Review

**User Story:** As a hirer, I want to review candidates one at a time with keyboard navigation, so that I can make fast, focused decisions without distraction.

#### Acceptance Criteria

1. THE Hirer_Web SHALL display one candidate Swipe_Card centered on screen at a time, showing: skills match strength, top 5 skills, years of experience, city, work preference, MCQ score percentage, voice note AI summary (2-3 lines), and short answer field responses.
2. THE Hirer_Web SHALL NOT display candidate name, photo, nationality, age, or gender on the review card.
3. WHEN a hirer presses the right arrow key, THE Hirer_Web SHALL record a "hirer_yes" decision for the current candidate and advance to the next card.
4. WHEN a hirer presses the left arrow key, THE Hirer_Web SHALL record a "hirer_no" decision for the current candidate and advance to the next card.
5. THE Hirer_Web SHALL display a counter in the top right showing the number of candidates reviewed today (e.g., "8 reviewed today").
6. WHEN all candidates in the Review_Queue have been reviewed, THE Hirer_Web SHALL display the message "You've reviewed all candidates for this role."
7. THE Matching_Engine SHALL cap the Review_Queue at the top 30 matched candidates per role.

### Requirement 13: Matching Engine

**User Story:** As a platform operator, I want candidates matched to roles based on structured criteria only, so that matching is fair, auditable, and free of demographic bias.

#### Acceptance Criteria

1. THE Matching_Engine SHALL add a candidate to a role's Review_Queue only when all of the following conditions are met: role category equals candidate category, at least 3 required skills overlap, work preference is compatible, location is compatible or the role is remote, and experience is within 1 band of the required range.
2. THE Matching_Engine SHALL rank candidates within the Review_Queue using these signals in descending priority: skills overlap count (weighted highest), MCQ score, voice note AI score, Selectivity_Score, profile completeness, and last active timestamp.
3. THE Matching_Engine SHALL NOT use any demographic attributes (age, gender, nationality, photo, name) in eligibility or ranking calculations.
4. THE Backend SHALL log every matching decision (eligibility check result and ranking score components) to the audit trail for each candidate-role pair.

### Requirement 14: Mutual Match and Contact Reveal

**User Story:** As a candidate and hirer, I want to see full contact details instantly when we both say yes, so that we can connect directly without platform friction.

#### Acceptance Criteria

1. WHEN both candidate_yes and hirer_yes are true for an application, THE Backend SHALL create a Match record and trigger a Supabase realtime event.
2. WHEN a Match is created, THE Candidate_App SHALL display: full company name, role title, and hirer contact email with the message "You matched. Reach out directly."
3. WHEN a Match is created, THE Hirer_Web SHALL display: candidate full name (first and last), contact email, provided links (portfolio, GitHub, LinkedIn), full skills, MCQ score breakdown, voice summary, and short answer responses with the message "You matched. Take it from here."
4. WHEN a Match is created, THE Backend SHALL join the Candidate_Identity_Table to reveal the candidate's last name and contact email to the hirer.
5. THE Backend SHALL store Match records permanently.
6. THE Backend SHALL NOT provide in-app chat, scheduling, or any post-match communication features.

### Requirement 15: Notifications

**User Story:** As a candidate and hirer, I want to receive timely notifications about matches and expiring applications, so that I never miss an opportunity.

#### Acceptance Criteria

1. WHEN a Match is created, THE Backend SHALL send a push notification to the candidate via Expo Push with the message "You matched with a company — check matches."
2. WHEN a Match is created, THE Backend SHALL send an email notification to the hirer with the match details.
3. WHEN a candidate's application is 24 hours from expiry, THE Backend SHALL send a push notification to the candidate with the message "Application expires in 24 hours."
4. WHEN a new role matches a candidate's profile, THE Backend SHALL send a push notification to the candidate with the message "New role matched your profile."

### Requirement 16: Anti-Discrimination Enforcement

**User Story:** As a platform operator, I want anti-discrimination rules enforced technically at every layer, so that bias cannot enter the hiring process.

#### Acceptance Criteria

1. THE Backend SHALL NOT store or accept fields for photo, age, nationality, gender, or marital status in any candidate-facing table.
2. THE Backend SHALL NOT provide demographic filter parameters on any hirer-facing API endpoint.
3. THE Backend SHALL store salary minimum and salary maximum as mandatory fields on every role, with no option to hide or omit them.
4. THE Voice_Scorer SHALL evaluate transcript content only and SHALL include the anti-bias instruction in every scoring prompt.
5. THE Backend SHALL log all Matching_Engine ranking inputs and outputs to an auditable trail retained for 90 days.

### Requirement 17: Row Level Security and Data Isolation

**User Story:** As a platform operator, I want database-level access control enforced on every table, so that users can only access their own data.

#### Acceptance Criteria

1. THE Backend SHALL enforce Supabase RLS policies on every database table.
2. WHILE a candidate is authenticated, THE Backend SHALL allow the candidate to read and write only their own rows in the candidates and assessments tables.
3. WHILE a hirer is authenticated, THE Backend SHALL allow the hirer to read and write only their own company's rows in the hirers, roles, and question_bank tables.
4. THE Backend SHALL prevent any join between the Candidate_Identity_Table and the candidates table unless the matched field is true for the relevant application.
5. IF an RLS policy change is requested, THEN THE Backend SHALL require admin approval before applying the change.

### Requirement 18: API Security

**User Story:** As a platform operator, I want every API endpoint protected against abuse, so that the platform remains secure and performant.

#### Acceptance Criteria

1. THE Backend SHALL enforce rate limiting on every API endpoint with the following limits: voice upload 5 requests per hour per candidate, candidate swipe 50 requests per hour per candidate, hirer decision 200 requests per hour per hirer, and MCQ submission 1 attempt per candidate per role.
2. THE Backend SHALL validate all input server-side before processing any request.
3. WHEN a file upload is received on the voice upload endpoint, THE Backend SHALL accept audio files only and reject all other file types.
4. THE Backend SHALL store all API keys (Claude, Whisper, Stripe) in server-side environment variables only, never exposed to client code.
5. WHEN a candidate completes an MCQ_Test in less than 20% of the maximum possible time (i.e., under 180 seconds for a 10-question test at 90 seconds each), THE Backend SHALL flag the assessment for review.

### Requirement 19: GDPR Compliance

**User Story:** As a candidate, I want to delete my account and all associated data in one tap, so that I maintain control over my personal information.

#### Acceptance Criteria

1. WHEN a candidate requests account deletion, THE Backend SHALL hard-delete all candidate data including profile, assessments, applications, and identity records.
2. WHEN a candidate with existing matches deletes their account, THE Backend SHALL retain match records in anonymised form for 30 days, then permanently delete them.
3. THE Candidate_App SHALL present the account deletion option accessible within one tap from the profile screen.
4. WHEN a candidate signs up, THE Backend SHALL require acceptance of the privacy policy and terms of service before account creation.

### Requirement 20: Hirer Active Roles Dashboard

**User Story:** As a hirer, I want a minimal dashboard showing my active roles, so that I can track posting status and matches at a glance.

#### Acceptance Criteria

1. THE Hirer_Web SHALL display an active roles list showing: role title, posted date, expiry date, number of candidates reviewed, and number of matches.
2. WHEN a hirer clicks "Repost" on an expired or active role, THE Backend SHALL reset the role's expiry timer to 7 days from the current date.
3. WHEN a hirer clicks "Archive" on a role, THE Backend SHALL deactivate the role and remove it from candidate swipe stacks.

### Requirement 21: Audit Trail

**User Story:** As a platform operator, I want every significant action logged, so that the platform's fairness and compliance can be verified.

#### Acceptance Criteria

1. THE Backend SHALL log every match reveal event, hirer decision (yes/no), and candidate swipe (yes/no) to the audit trail.
2. THE Backend SHALL retain audit logs for a minimum of 90 days.
3. THE Backend SHALL include timestamp, actor ID, action type, and target entity ID in every audit log entry.

### Requirement 22: Voice Scoring Pipeline — Round-Trip Integrity

**User Story:** As a platform operator, I want the voice scoring pipeline to produce consistent, parseable results, so that scores are reliable and auditable.

#### Acceptance Criteria

1. THE Voice_Scorer SHALL return scoring results as valid JSON matching the defined schema (relevance, clarity, specificity, overall_score, summary, red_flags).
2. IF the Claude API returns a response that does not conform to the expected JSON schema, THEN THE Voice_Scorer SHALL reject the response and retry up to 3 times.
3. FOR ALL valid voice scoring JSON outputs, serializing then deserializing the output SHALL produce an equivalent object (round-trip property).

### Requirement 23: Infrastructure and Performance

**User Story:** As a platform operator, I want the infrastructure optimized for speed and reliability from day one, so that users experience a fast, stable platform.

#### Acceptance Criteria

1. THE Backend SHALL enable PgBouncer connection pooling on the Supabase database from initial deployment.
2. THE Backend SHALL serve all file assets (audio uploads, static content) via Supabase storage CDN.
3. THE Backend SHALL enforce HTTPS on all endpoints with HSTS headers set.
4. THE Candidate_App SHALL render swipe card animations at 60 frames per second.
5. THE Candidate_App SHALL load each new role card within 500 milliseconds.
6. THE Voice_Scorer SHALL complete the full async processing pipeline (Whisper transcription + Claude scoring) within 30 seconds of job dequeue.
7. WHEN a mutual match occurs, THE Backend SHALL deliver the Supabase realtime event within 2 seconds.
