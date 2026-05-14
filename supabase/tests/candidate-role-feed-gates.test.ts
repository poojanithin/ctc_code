import {
  passesCandidateRoleFeedHardGates,
  type FeedCandidate,
  type FeedRole,
} from './helpers/candidate-role-feed-gates-node';

const baseCandidate: FeedCandidate = {
  role_category: 'Engineering',
  skills: ['Python', 'LangChain'],
  secondary_skills: [],
  pending_skills: [],
  pending_secondary_skills: [],
  raw_skills_text: null,
  raw_secondary_skills_text: null,
  cv_text: null,
  work_preference: 'Hybrid',
  city: 'Dubai',
  country: 'UAE',
  region: 'GCC',
  location_flexibility: 'city_only',
  requires_visa_sponsorship: false,
  years_experience: '3-5',
};

const baseRole: FeedRole = {
  category: 'Engineering',
  required_skills: ['Python', 'LangChain', 'RAG Systems', 'Azure', 'Docker'],
  pending_required_skills: [],
  nice_to_have_skills: [],
  pending_nice_to_have_skills: [],
  work_preference: 'Hybrid',
  city: 'Dubai',
  country: 'UAE',
  region: 'GCC',
  who_can_apply: 'anyone',
  visa_sponsorship_available: true,
  experience_needed: '3-5',
  is_active: true,
  expired: false,
};

function passes(candidate: Partial<FeedCandidate> = {}, role: Partial<FeedRole> = {}, alreadyApplied = false): boolean {
  return passesCandidateRoleFeedHardGates(
    { ...baseCandidate, ...candidate },
    { ...baseRole, ...role },
    alreadyApplied,
  );
}

describe('candidate role feed hard gates', () => {
  it('remote role allows all candidate work preferences', () => {
    expect(passes({ work_preference: 'Remote' }, { work_preference: 'Remote' })).toBe(true);
    expect(passes({ work_preference: 'Hybrid' }, { work_preference: 'Remote' })).toBe(true);
    expect(passes({ work_preference: 'On-site' }, { work_preference: 'Remote' })).toBe(true);
  });

  it('on-site role allows on-site candidate', () => {
    expect(passes({ work_preference: 'On-site' }, { work_preference: 'On-site' })).toBe(true);
  });

  it('on-site role allows hybrid candidate with relocation flexibility', () => {
    expect(passes(
      { work_preference: 'Hybrid', location_flexibility: 'same_region' },
      { work_preference: 'On-site' },
    )).toBe(true);
  });

  it('on-site role rejects hybrid candidate without relocation flexibility', () => {
    expect(passes(
      { work_preference: 'Hybrid', location_flexibility: 'city_only' },
      { work_preference: 'On-site' },
    )).toBe(false);
  });

  it('role with five required skills allows candidate with two matching skills', () => {
    expect(passes({ skills: ['Python', 'Docker'] })).toBe(true);
  });

  it('role with five required skills allows candidate with skills present in CV text', () => {
    expect(passes({
      skills: [],
      cv_text: 'Built Python services and LangChain RAG workflows in production.',
    })).toBe(true);
  });

  it('role with five required skills rejects candidate with no structured or CV skill matches', () => {
    expect(passes({ skills: ['Project Management', 'SQL'], cv_text: 'Managed reporting workstreams.' })).toBe(false);
  });

  it('already applied role is not shown again', () => {
    expect(passes({}, {}, true)).toBe(false);
  });

  it('expired role is not shown', () => {
    expect(passes({}, { expired: true })).toBe(false);
  });

  it('null work preference candidate passes work preference gate', () => {
    expect(passes({ work_preference: null }, { work_preference: 'On-site' })).toBe(true);
  });

  it('visa-required candidate fails when role does not sponsor visa', () => {
    expect(passes({ requires_visa_sponsorship: true }, { visa_sponsorship_available: false })).toBe(false);
  });

  it('candidate more than one band below role fails experience sanity gate', () => {
    expect(passes({ years_experience: '0-2' }, { experience_needed: '6-10' })).toBe(false);
  });
});
