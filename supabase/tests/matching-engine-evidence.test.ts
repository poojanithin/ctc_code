import {
  checkEligibility,
  type AssessmentEligibilityData,
  type CandidateEligibilityData,
  type RoleEligibilityData,
} from './helpers/eligibility-node';

const assessment: AssessmentEligibilityData = {
  is_complete: true,
  is_valid: true,
  mcq_score: 90,
  voice_score: null,
};

const role: RoleEligibilityData = {
  id: 'role-ai',
  category: 'Engineering',
  required_skills: ['LangChain', 'Python', 'RAG Systems', 'Azure', 'Docker'],
  pending_required_skills: ['langgraph', 'llm deployment', 'agentic workflows'],
  work_preference: 'On-site',
  city: 'Dubai',
  country: 'UAE',
  region: 'GCC',
  who_can_apply: 'anyone',
  visa_sponsorship_available: true,
  relocation_support_available: true,
  experience_needed: '3-5',
};

const candidate: CandidateEligibilityData = {
  id: 'candidate-ai',
  role_category: 'Engineering',
  skills: ['Python'],
  pending_skills: [],
  secondary_skills: [],
  pending_secondary_skills: [],
  work_preference: 'Remote',
  city: 'Dubai',
  country: 'UAE',
  region: 'GCC',
  location_flexibility: 'anywhere',
  requires_visa_sponsorship: false,
  years_experience: '3-5',
  profile_complete: true,
  last_active_at: new Date().toISOString(),
  selectivity_score: 0,
};

describe('matching engine evidence eligibility', () => {
  it('counts secondary and pending secondary skills for required skill evidence', () => {
    const result = checkEligibility(
      {
        ...candidate,
        skills: ['Python', 'Multi-Agent Architecture'],
        secondary_skills: ['LangChain'],
        pending_secondary_skills: ['Langgraph'],
        work_preference: 'Hybrid',
      },
      role,
      assessment,
    );

    expect(result.eligible).toBe(true);
    expect(result.criteria.work_preference_compatible).toBe(false);
    expect(result.skill_evidence.structured_count).toBeGreaterThanOrEqual(3);
  });

  it('does not hard reject category mismatch when skill evidence and assessment pass', () => {
    const result = checkEligibility(
      {
        ...candidate,
        role_category: 'Finance',
        skills: ['LangChain', 'RAG Design'],
        pending_skills: ['Lang graph'],
      },
      role,
      assessment,
    );

    expect(result.eligible).toBe(true);
    expect(result.criteria.category_match).toBe(false);
  });

  it('lets project and voice evidence rescue a candidate with two structured matches', () => {
    const result = checkEligibility(
      {
        ...candidate,
        skills: ['Python'],
        secondary_skills: ['Docker'],
        extracted_projects: [
          {
            description: 'Built a production RAG retrieval pipeline with LangChain and vector search.',
            scale: 'production',
          },
        ],
      },
      role,
      {
        ...assessment,
        raw_transcript: 'I deployed multi-agent workflows for LLM serving and monitored hallucinations in production.',
      },
    );

    expect(result.eligible).toBe(true);
    expect(result.skill_evidence.production_evidence_count).toBeGreaterThanOrEqual(1);
  });

  it('still hard rejects visa mismatch when the role does not sponsor visa', () => {
    const result = checkEligibility(
      {
        ...candidate,
        skills: ['Python', 'LangChain', 'Docker'],
        requires_visa_sponsorship: true,
      },
      { ...role, visa_sponsorship_available: false },
      assessment,
    );

    expect(result.eligible).toBe(false);
    expect(result.criteria.visa_compatible).toBe(false);
  });

  it('still hard rejects incomplete assessment even when skills are strong', () => {
    const result = checkEligibility(
      {
        ...candidate,
        skills: ['Python', 'LangChain', 'Docker', 'Azure'],
      },
      role,
      { ...assessment, is_complete: false },
    );

    expect(result.eligible).toBe(false);
    expect(result.criteria.assessment_gate_passed).toBe(false);
  });
});
