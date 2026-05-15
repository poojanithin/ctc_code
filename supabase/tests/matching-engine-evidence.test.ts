import {
  checkEligibility,
  type AssessmentEligibilityData,
  type CandidateEligibilityData,
  type RoleEligibilityData,
} from './helpers/eligibility-node';
import {
  scoreRequirementEvidenceFacts,
  type RequirementEvidenceExtraction,
} from './helpers/requirement-evidence-node';
import { computeRankScore } from './helpers/ranking-node';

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

  it('does not let generic voice keywords rescue missing non-voice evidence', () => {
    const result = checkEligibility(
      {
        ...candidate,
        skills: ['Python'],
        secondary_skills: ['Docker'],
      },
      role,
      {
        ...assessment,
        raw_transcript: 'I know RAG, LangChain, LLM deployment and Azure are important in production systems.',
      },
    );

    expect(result.eligible).toBe(false);
    expect(result.skill_evidence.evidence_count).toBeGreaterThan(result.skill_evidence.non_voice_evidence_count);
    expect(result.skill_evidence.non_voice_evidence_count).toBe(2);
  });

  it('maps Hugging Face to required LLM deployment evidence', () => {
    const result = checkEligibility(
      {
        ...candidate,
        years_experience: '0-2',
        skills: ['Python', 'RAG Systems', 'Hugging Face'],
      },
      role,
      assessment,
    );

    expect(result.eligible).toBe(true);
    expect(result.skill_evidence.matches.map((match) => match.concept)).toEqual(
      expect.arrayContaining(['python', 'rag systems', 'llm deployment']),
    );
  });

  it('ranks requirement evidence above perfect MCQ with weaker coverage', () => {
    const now = new Date('2026-05-15T00:00:00.000Z');
    const base = {
      candidate_id: 'candidate',
      role_id: 'role-ai',
      skills_overlap_count: 0,
      required_skills_count: 8,
      voice_score: null,
      selectivity_score: 0.5,
      profile_complete: true,
      last_active_at: now.toISOString(),
      experience_match_score: 1,
      evidence_similarity_score: 0.1,
    };

    const genericHighMcq = computeRankScore({
      ...base,
      candidate_id: 'generic-high-mcq',
      mcq_score: 100,
      requirement_evidence_score: 0.43,
      production_evidence_score: 0.33,
    }, now);
    const strongerEvidence = computeRankScore({
      ...base,
      candidate_id: 'stronger-evidence',
      mcq_score: 89,
      requirement_evidence_score: 0.68,
      production_evidence_score: 0.33,
    }, now);

    expect(strongerEvidence.rank_score).toBeGreaterThan(genericHighMcq.rank_score);
  });

  it('shadow scores saved facts deterministically with source multipliers', () => {
    const extraction: RequirementEvidenceExtraction = {
      version: 'requirement_evidence_facts_v1',
      status: 'ok',
      model: 'test',
      generated_at: '2026-05-15T00:00:00.000Z',
      facts: [
        {
          requirement: 'LangChain',
          source: 'skill_tag',
          evidence_text: 'Skill tag: LangChain',
          strength: 'moderate',
          reason: 'direct skill tag',
        },
        {
          requirement: 'RAG Systems',
          source: 'cv_project',
          evidence_text: 'Built a production RAG system.',
          strength: 'strong',
          reason: 'project evidence',
        },
        {
          requirement: 'Azure',
          source: 'voice',
          evidence_text: 'Mentioned Azure in voice.',
          strength: 'weak',
          reason: 'voice support only',
        },
        {
          requirement: 'Docker',
          source: 'none',
          evidence_text: null,
          strength: 'none',
          reason: 'no evidence',
        },
      ],
    };

    const score = scoreRequirementEvidenceFacts(extraction);

    expect(score?.requirement_scores.map((entry) => entry.score)).toEqual([
      0.595,
      1,
      0.105,
      0,
    ]);
    expect(score?.requirement_evidence_score).toBeCloseTo(0.425);
    expect(score?.production_evidence_score).toBeCloseTo(1 / 3);
  });

  it('shadow ranking rewards stronger saved evidence without changing the current rank formula', () => {
    const now = new Date('2026-05-15T00:00:00.000Z');
    const base = {
      candidate_id: 'candidate',
      role_id: 'role-ai',
      skills_overlap_count: 0,
      required_skills_count: 4,
      mcq_score: 84,
      voice_score: null,
      selectivity_score: 0.5,
      profile_complete: true,
      last_active_at: now.toISOString(),
      experience_match_score: 1,
      evidence_similarity_score: 0.1,
    };
    const currentRanking = computeRankScore({
      ...base,
      requirement_evidence_score: 0.5,
      production_evidence_score: 0,
    }, now);
    const shadowFacts = scoreRequirementEvidenceFacts({
      version: 'requirement_evidence_facts_v1',
      status: 'ok',
      model: 'test',
      generated_at: now.toISOString(),
      facts: [
        {
          requirement: 'LangChain',
          source: 'cv_project',
          evidence_text: 'Built LangChain retrieval in production.',
          strength: 'strong',
          reason: 'project evidence',
        },
        {
          requirement: 'Python',
          source: 'experience_timeline',
          evidence_text: 'Python for 4 years',
          strength: 'strong',
          reason: 'timeline evidence',
        },
        {
          requirement: 'RAG Systems',
          source: 'skill_tag',
          evidence_text: 'Skill tag: RAG Systems',
          strength: 'moderate',
          reason: 'skill tag',
        },
        {
          requirement: 'Azure',
          source: 'none',
          evidence_text: null,
          strength: 'none',
          reason: 'no evidence',
        },
      ],
    });
    const shadowRanking = computeRankScore({
      ...base,
      structured_fit_score: shadowFacts?.requirement_evidence_score,
      requirement_evidence_score: shadowFacts?.requirement_evidence_score,
      production_evidence_score: shadowFacts?.production_evidence_score,
    }, now);

    expect(shadowFacts?.production_evidence_score).toBeGreaterThan(0.6);
    expect(shadowRanking.rank_score).toBeGreaterThan(currentRanking.rank_score);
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
