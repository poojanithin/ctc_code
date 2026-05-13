export const FEATURE_FLAGS = {
  enablePlatformQuestionPacks: 'enable_platform_question_packs',
  enableCandidateAssessmentV2: 'enable_candidate_assessment_v2',
  enableHirerRoleCreationV2: 'enable_hirer_role_creation_v2',
  enableSessionReplayCandidateOnboarding: 'enable_session_replay_candidate_onboarding',
  enableSessionReplayHirerRoleCreation: 'enable_session_replay_hirer_role_creation',
} as const;

export type FeatureFlagKey = typeof FEATURE_FLAGS[keyof typeof FEATURE_FLAGS];
