export const ANALYTICS_EVENTS = {
  // Candidate web
  candidateWebOpened: 'candidate_web_opened',
  candidateSignupStarted: 'candidate_signup_started',
  candidateSignupCompleted: 'candidate_signup_completed',
  candidateLoginCompleted: 'candidate_login_completed',
  candidateCvUploadStarted: 'candidate_cv_upload_started',
  candidateCvUploadCompleted: 'candidate_cv_upload_completed',
  candidateProfileExtractionStarted: 'candidate_profile_extraction_started',
  candidateProfileExtractionCompleted: 'candidate_profile_extraction_completed',
  candidateAssessmentStarted: 'candidate_assessment_started',
  candidateAssessmentQuestionViewed: 'candidate_assessment_question_viewed',
  candidateAssessmentAnswerSubmitted: 'candidate_assessment_answer_submitted',
  candidateAssessmentCompleted: 'candidate_assessment_completed',
  candidateRoleCardViewed: 'candidate_role_card_viewed',
  candidateRoleSwipedYes: 'candidate_role_swiped_yes',
  candidateRoleSwipedNo: 'candidate_role_swiped_no',
  candidateMutualMatchCreated: 'candidate_mutual_match_created',
  candidateContactRevealed: 'candidate_contact_revealed',

  // Hirer web
  hirerWebOpened: 'hirer_web_opened',
  hirerSignupStarted: 'hirer_signup_started',
  hirerSignupCompleted: 'hirer_signup_completed',
  hirerLoginCompleted: 'hirer_login_completed',
  hirerRoleCreateStarted: 'hirer_role_create_started',
  hirerRoleCreateStepCompleted: 'hirer_role_create_step_completed',
  hirerRoleCreated: 'hirer_role_created',
  hirerQuestionPickerOpened: 'hirer_question_picker_opened',
  hirerCustomQuestionAdded: 'hirer_custom_question_added',
  hirerPlatformQuestionSelected: 'hirer_platform_question_selected',
  hirerAssessmentPackSelected: 'hirer_assessment_pack_selected',
  hirerCandidateListViewed: 'hirer_candidate_list_viewed',
  hirerCandidateProfileViewed: 'hirer_candidate_profile_viewed',
  hirerCandidateMarkedInterested: 'hirer_candidate_marked_interested',
  hirerMutualMatchCreated: 'hirer_mutual_match_created',
  hirerContactRevealed: 'hirer_contact_revealed',

  // Assessment
  assessmentStarted: 'assessment_started',
  assessmentQuestionServed: 'assessment_question_served',
  assessmentAnswerSubmitted: 'assessment_answer_submitted',
  assessmentCompleted: 'assessment_completed',
  assessmentResultGenerated: 'assessment_result_generated',

  // Role creation funnel
  roleBasicsCompleted: 'role_basics_completed',
  roleWeekOneWorkCompleted: 'role_week_one_work_completed',
  rolePrivateContextCompleted: 'role_private_context_completed',
  roleQuestionSetupCompleted: 'role_question_setup_completed',
  roleMatchingWeightsCompleted: 'role_matching_weights_completed',
  rolePublished: 'role_published',
} as const;

export type AnalyticsEventName = typeof ANALYTICS_EVENTS[keyof typeof ANALYTICS_EVENTS];
