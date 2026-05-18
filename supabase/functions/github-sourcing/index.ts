/**
 * github-sourcing Edge Function
 *
 * Built-in GitHub-only sourcing provider for role-triggered campaigns.
 *
 * Uses only public GitHub profile and repository metadata. It does not create
 * candidates, applications, review_queue rows, or matches. Leads are passed
 * back through sourcing-campaign/upsert_lead so dedupe, suppression, caps,
 * and outreach tracking stay centralized.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { securityHeaders } from "../_shared/security-headers.ts";
import { captureException } from "../_shared/sentry.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const GITHUB_TOKEN = Deno.env.get("GITHUB_TOKEN") ?? "";
const SOURCING_INTERNAL_SECRET = Deno.env.get("SOURCING_INTERNAL_SECRET") ?? "";
const GITHUB_API_BASE = "https://api.github.com";
const GITHUB_SOURCING_MAX_USERS = clampNumber(Deno.env.get("GITHUB_SOURCING_MAX_USERS"), 20, 1, 50);
const GITHUB_SOURCING_SEARCH_LIMIT = clampNumber(Deno.env.get("GITHUB_SOURCING_SEARCH_LIMIT"), 20, 1, 100);
const GITHUB_SOURCING_REPOS_PER_USER = clampNumber(Deno.env.get("GITHUB_SOURCING_REPOS_PER_USER"), 8, 0, 30);
const GITHUB_SOURCING_MIN_SKILLS = clampNumber(Deno.env.get("GITHUB_SOURCING_MIN_SKILLS"), 1, 0, 10);
const GITHUB_SOURCING_SEND_EMAILS = (Deno.env.get("GITHUB_SOURCING_SEND_EMAILS") ?? "false").toLowerCase() === "true";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ServiceClient = ReturnType<typeof getServiceClient>;

type SourcingRequest = {
  campaign_id: string;
  role_id: string;
  hirer_id?: string;
  role_snapshot: Record<string, unknown>;
  search_query: Record<string, unknown>;
};

type GitHubSearchUser = {
  login: string;
  html_url?: string;
};

type GitHubProfile = {
  login: string;
  html_url: string;
  name: string | null;
  email: string | null;
  location: string | null;
  bio: string | null;
  company: string | null;
  blog: string | null;
  hireable: boolean | null;
  public_repos: number;
  followers: number;
  type: string;
};

type GitHubRepo = {
  name: string;
  html_url: string;
  description: string | null;
  language: string | null;
  topics?: string[];
  fork: boolean;
  archived: boolean;
  stargazers_count: number;
  updated_at: string;
};

type SkillEvidence = {
  skill: string;
  sources: string[];
  matched_terms: string[];
};

function getServiceClient() {
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  };
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(), ...securityHeaders() },
  });
}

function isServiceRequest(req: Request): boolean {
  const authHeader = req.headers.get("Authorization") ?? "";
  const apiKeyHeader = req.headers.get("apikey") ?? "";
  const internalSecretHeader = req.headers.get("x-internal-secret") ?? "";
  return Boolean(
    (SUPABASE_SERVICE_ROLE_KEY &&
      (apiKeyHeader === SUPABASE_SERVICE_ROLE_KEY || authHeader === `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`)) ||
      (SOURCING_INTERNAL_SECRET && internalSecretHeader === SOURCING_INTERNAL_SECRET),
  );
}

function clampNumber(raw: string | null, fallback: number, min: number, max: number): number {
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.floor(value), min), max);
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value);
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
}

function unique(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const value = raw.trim();
    const key = value.toLowerCase();
    if (!value || seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result;
}

function cleanText(value: unknown, max = 240): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().replace(/\s+/g, " ");
  if (!text) return null;
  return text.slice(0, max);
}

function normalizeText(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9+#.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeComparable(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9+#]/g, "");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function textContainsTerm(haystack: string, term: string): boolean {
  const normalizedTerm = normalizeText(term);
  if (!normalizedTerm) return false;
  if (normalizedTerm.length <= 2) {
    return new RegExp(`\\b${escapeRegExp(normalizedTerm)}\\b`).test(haystack);
  }
  return haystack.includes(normalizedTerm);
}

function textContainsComparable(haystack: string, term: string): boolean {
  const normalizedTerm = normalizeComparable(term);
  if (normalizedTerm.length <= 2) return false;
  return haystack.includes(normalizedTerm);
}

const LANGUAGE_QUALIFIERS: Record<string, string> = {
  c: "C",
  "c++": "C++",
  cpp: "C++",
  "c#": "C#",
  csharp: "C#",
  dart: "Dart",
  go: "Go",
  golang: "Go",
  java: "Java",
  javascript: "JavaScript",
  js: "JavaScript",
  kotlin: "Kotlin",
  php: "PHP",
  python: "Python",
  r: "R",
  ruby: "Ruby",
  rust: "Rust",
  scala: "Scala",
  swift: "Swift",
  typescript: "TypeScript",
  ts: "TypeScript",
};

const SKILL_SYNONYMS: Record<string, string[]> = {
  "node.js": ["node.js", "nodejs", "node"],
  nodejs: ["node.js", "nodejs", "node"],
  "react native": ["react native", "react-native"],
  "machine learning": ["machine learning", "ml"],
  ml: ["machine learning", "ml"],
  "large language models": ["large language models", "llm", "llms"],
  llm: ["large language models", "llm", "llms"],
  llms: ["large language models", "llm", "llms"],
  kubernetes: ["kubernetes", "k8s"],
  postgresql: ["postgresql", "postgres"],
  "amazon web services": ["amazon web services", "aws"],
  aws: ["amazon web services", "aws"],
  "google cloud": ["google cloud", "gcp"],
  gcp: ["google cloud", "gcp"],
  "ci/cd": ["ci/cd", "cicd", "github actions"],
};

function collectRoleSkills(role: Record<string, unknown>, searchQuery: Record<string, unknown>): string[] {
  return unique([
    ...stringList(role.required_skills),
    ...stringList(role.pending_required_skills),
    ...stringList(role.nice_to_have_skills),
    ...stringList(role.pending_nice_to_have_skills),
    ...stringList(searchQuery.required_skills),
    ...stringList(searchQuery.secondary_skills),
  ]).slice(0, 16);
}

function githubLocationQualifier(value: string | null): string | null {
  if (!value) return null;
  const safe = value.replace(/"/g, "").trim();
  if (!safe) return null;
  return /\s/.test(safe) ? `location:"${safe}"` : `location:${safe}`;
}

function githubTerm(value: string): string {
  const safe = value.replace(/"/g, "").trim();
  if (!safe) return "";
  return /[^a-zA-Z0-9+#.-]/.test(safe) ? `"${safe}"` : safe;
}

function titleKeywords(title: string | null): string[] {
  if (!title) return [];
  const blocked = new Set(["engineer", "developer", "senior", "mid", "junior", "level", "role", "lead"]);
  return title
    .split(/\s+/)
    .map((word) => word.replace(/[^a-zA-Z0-9+#.-]/g, ""))
    .filter((word) => word.length > 2 && !blocked.has(word.toLowerCase()))
    .slice(0, 3);
}

function buildGithubQueries(input: SourcingRequest): string[] {
  const role = input.role_snapshot;
  const roleSkills = collectRoleSkills(role, input.search_query);
  const city = cleanText(role.city, 80);
  const country = cleanText(role.country, 80);
  const locationTerms = unique([
    city ?? "",
    country ?? "",
    ...stringList(input.search_query.location_terms),
  ].filter(Boolean)).slice(0, 2);
  const locationClauses = locationTerms.map(githubLocationQualifier).filter((item): item is string => Boolean(item));
  const primarySkills = roleSkills.slice(0, 4).map(githubTerm).filter(Boolean);
  const titleTerms = titleKeywords(cleanText(role.title, 120)).map(githubTerm).filter(Boolean);

  const languageSkills = roleSkills
    .map((skill) => LANGUAGE_QUALIFIERS[normalizeComparable(skill)])
    .filter((item): item is string => Boolean(item));

  const queries: string[] = [];
  const baseClauses = primarySkills.slice(0, 3);
  for (const locationClause of locationClauses.length ? locationClauses : [""]) {
    if (baseClauses.length > 0) {
      queries.push([...baseClauses, locationClause, "type:user"].filter(Boolean).join(" "));
    }
    for (const language of unique(languageSkills).slice(0, 3)) {
      queries.push([`language:${githubTerm(language)}`, locationClause, "type:user"].filter(Boolean).join(" "));
    }
    if (titleTerms.length > 0 && primarySkills[0]) {
      queries.push([...titleTerms, primarySkills[0], locationClause, "type:user"].filter(Boolean).join(" "));
    }
  }

  if (queries.length === 0) {
    queries.push("type:user");
  }

  return unique(queries)
    .map((query) => query.slice(0, 240))
    .slice(0, 6);
}

async function githubFetch<T>(path: string): Promise<T> {
  if (!GITHUB_TOKEN) {
    throw new Error("GITHUB_TOKEN is not set.");
  }

  const response = await fetch(`${GITHUB_API_BASE}${path}`, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      "User-Agent": "CutTheCrapp-Sourcing",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });

  const text = await response.text();
  if (!response.ok) {
    let message = text.slice(0, 240);
    try {
      const body = JSON.parse(text) as { message?: string };
      message = body.message ?? message;
    } catch {
      // Keep raw message.
    }
    const remaining = response.headers.get("x-ratelimit-remaining");
    throw new Error(`GitHub API error ${response.status}${remaining === "0" ? " (rate limit reached)" : ""}: ${message}`);
  }

  return text ? JSON.parse(text) as T : {} as T;
}

async function searchGithubUsers(queries: string[]): Promise<{ logins: string[]; searchedQueries: string[] }> {
  const logins: string[] = [];
  const seen = new Set<string>();
  const searchedQueries: string[] = [];

  for (const query of queries) {
    if (logins.length >= GITHUB_SOURCING_MAX_USERS) break;
    const data = await githubFetch<{ items?: GitHubSearchUser[] }>(
      `/search/users?q=${encodeURIComponent(query)}&per_page=${GITHUB_SOURCING_SEARCH_LIMIT}`,
    );
    searchedQueries.push(query);

    for (const item of data.items ?? []) {
      const login = item.login?.trim();
      const key = login?.toLowerCase();
      if (!login || !key || seen.has(key)) continue;
      seen.add(key);
      logins.push(login);
      if (logins.length >= GITHUB_SOURCING_MAX_USERS) break;
    }
  }

  return { logins, searchedQueries };
}

async function fetchGithubProfile(login: string): Promise<GitHubProfile> {
  return await githubFetch<GitHubProfile>(`/users/${encodeURIComponent(login)}`);
}

async function fetchGithubRepos(login: string): Promise<GitHubRepo[]> {
  if (GITHUB_SOURCING_REPOS_PER_USER <= 0) return [];
  return await githubFetch<GitHubRepo[]>(
    `/users/${encodeURIComponent(login)}/repos?sort=updated&direction=desc&per_page=${GITHUB_SOURCING_REPOS_PER_USER}`,
  );
}

function publicProfileEmail(profile: GitHubProfile): string | null {
  const email = cleanText(profile.email, 180)?.toLowerCase() ?? null;
  if (!email || !email.includes("@")) return null;
  if (email.includes("noreply.github.com")) return null;
  return email;
}

function inferSkillEvidence(skills: string[], profile: GitHubProfile, repos: GitHubRepo[]): SkillEvidence[] {
  const profileText = normalizeText([
    profile.bio,
    profile.company,
    profile.blog,
    profile.location,
  ].filter(Boolean).join(" "));
  const repoText = normalizeText(repos.map((repo) => [
    repo.name,
    repo.description,
    repo.language,
    ...(repo.topics ?? []),
  ].filter(Boolean).join(" ")).join(" "));
  const profileComparableText = normalizeComparable(profileText);
  const repoComparableText = normalizeComparable(repoText);
  const repoLanguages = new Set(repos.map((repo) => normalizeComparable(repo.language ?? "")).filter(Boolean));
  const repoTopics = new Set(repos.flatMap((repo) => repo.topics ?? []).map(normalizeComparable).filter(Boolean));

  const evidence: SkillEvidence[] = [];
  for (const skill of skills) {
    const normalizedSkill = normalizeComparable(skill);
    const synonyms = unique([
      skill,
      normalizedSkill,
      ...(SKILL_SYNONYMS[skill.toLowerCase()] ?? []),
      ...(SKILL_SYNONYMS[normalizedSkill] ?? []),
    ]).filter(Boolean);
    const matchedTerms: string[] = [];
    const sources = new Set<string>();

    for (const term of synonyms) {
      const normalizedTerm = normalizeComparable(term);
      if (!normalizedTerm && !normalizeText(term)) continue;
      if (textContainsTerm(profileText, term) || textContainsComparable(profileComparableText, term)) {
        matchedTerms.push(term);
        sources.add("github_profile");
      }
      if (textContainsTerm(repoText, term) || textContainsComparable(repoComparableText, term)) {
        matchedTerms.push(term);
        sources.add("github_repositories");
      }
      if (repoLanguages.has(normalizedTerm) || repoTopics.has(normalizedTerm)) {
        matchedTerms.push(term);
        sources.add("github_repository_metadata");
      }
    }

    const languageQualifier = LANGUAGE_QUALIFIERS[normalizedSkill];
    if (languageQualifier && repoLanguages.has(normalizeComparable(languageQualifier))) {
      matchedTerms.push(languageQualifier);
      sources.add("github_repository_language");
    }

    if (sources.size > 0) {
      evidence.push({
        skill,
        sources: [...sources],
        matched_terms: unique(matchedTerms).slice(0, 6),
      });
    }
  }

  return evidence;
}

function buildLeadEvidence(profile: GitHubProfile, repos: GitHubRepo[], skillEvidence: SkillEvidence[]): Record<string, unknown> {
  return {
    provider: "github",
    github_login: profile.login,
    public_profile_url: profile.html_url,
    public_email_present: Boolean(publicProfileEmail(profile)),
    profile: {
      bio_present: Boolean(profile.bio),
      location: profile.location,
      company_present: Boolean(profile.company),
      hireable: profile.hireable,
      public_repos: profile.public_repos,
      followers: profile.followers,
    },
    matched_skill_evidence: skillEvidence,
    recent_repositories: repos.slice(0, 6).map((repo) => ({
      name: repo.name,
      url: repo.html_url,
      language: repo.language,
      topics: repo.topics ?? [],
      description_present: Boolean(repo.description),
      fork: repo.fork,
      archived: repo.archived,
      updated_at: repo.updated_at,
    })),
  };
}

async function upsertSourcingLead(input: {
  campaignId: string;
  profile: GitHubProfile;
  repos: GitHubRepo[];
  skillEvidence: SkillEvidence[];
}): Promise<{ created?: boolean; sent?: boolean; reason?: string }> {
  const contactEmail = publicProfileEmail(input.profile);
  const observedSkills = input.skillEvidence.map((item) => item.skill);
  const response = await fetch(`${SUPABASE_URL}/functions/v1/sourcing-campaign`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(SOURCING_INTERNAL_SECRET ? { "x-internal-secret": SOURCING_INTERNAL_SECRET } : {}),
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    },
    body: JSON.stringify({
      action: "upsert_lead",
      campaign_id: input.campaignId,
      source: "github",
      source_url: input.profile.html_url,
      contact_email: contactEmail,
      display_name: input.profile.name ?? input.profile.login,
      observed_skills: observedSkills,
      observed_location: input.profile.location,
      evidence: buildLeadEvidence(input.profile, input.repos, input.skillEvidence),
      send_immediately: Boolean(contactEmail && GITHUB_SOURCING_SEND_EMAILS),
    }),
  });

  const body = await response.text();
  if (!response.ok) {
    throw new Error(`sourcing-campaign upsert_lead failed with status ${response.status}: ${body.slice(0, 240)}`);
  }

  try {
    return body ? JSON.parse(body) as { created?: boolean; sent?: boolean; reason?: string } : {};
  } catch {
    return {};
  }
}

async function updateCampaignError(serviceClient: ServiceClient, campaignId: string, message: string | null): Promise<void> {
  await serviceClient
    .from("sourcing_campaigns")
    .update({ last_error: message, updated_at: new Date().toISOString() })
    .eq("id", campaignId);
}

function parseRequest(raw: unknown): SourcingRequest | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  if (!isUuid(body.campaign_id) || !isUuid(body.role_id)) return null;
  if (!body.role_snapshot || typeof body.role_snapshot !== "object" || Array.isArray(body.role_snapshot)) return null;
  if (!body.search_query || typeof body.search_query !== "object" || Array.isArray(body.search_query)) return null;

  return {
    campaign_id: body.campaign_id,
    role_id: body.role_id,
    hirer_id: isUuid(body.hirer_id) ? body.hirer_id : undefined,
    role_snapshot: body.role_snapshot as Record<string, unknown>,
    search_query: body.search_query as Record<string, unknown>,
  };
}

async function runGithubSourcing(serviceClient: ServiceClient, input: SourcingRequest): Promise<Response> {
  if (!GITHUB_TOKEN) {
    await updateCampaignError(serviceClient, input.campaign_id, "GITHUB_TOKEN is not set.");
    return jsonResponse({ error: "GITHUB_TOKEN is not set." }, 500);
  }

  const skills = collectRoleSkills(input.role_snapshot, input.search_query);
  const queries = buildGithubQueries(input);
  const { logins, searchedQueries } = await searchGithubUsers(queries);

  let profilesChecked = 0;
  let leadsConsidered = 0;
  let leadsUpserted = 0;
  let contactableLeads = 0;
  let outreachSent = 0;
  const skipped: Record<string, number> = {};

  for (const login of logins) {
    try {
      const profile = await fetchGithubProfile(login);
      if (profile.type !== "User") {
        skipped.non_user = (skipped.non_user ?? 0) + 1;
        continue;
      }

      profilesChecked += 1;
      const repos = await fetchGithubRepos(login);
      const skillEvidence = inferSkillEvidence(skills, profile, repos);
      if (skillEvidence.length < GITHUB_SOURCING_MIN_SKILLS) {
        skipped.insufficient_skill_evidence = (skipped.insufficient_skill_evidence ?? 0) + 1;
        continue;
      }

      leadsConsidered += 1;
      const contactEmail = publicProfileEmail(profile);
      if (contactEmail) contactableLeads += 1;
      const result = await upsertSourcingLead({
        campaignId: input.campaign_id,
        profile,
        repos,
        skillEvidence,
      });
      if (result.created !== false) leadsUpserted += 1;
      if (result.sent) outreachSent += 1;
      if (result.reason) skipped[result.reason] = (skipped[result.reason] ?? 0) + 1;
    } catch (err) {
      skipped.profile_failed = (skipped.profile_failed ?? 0) + 1;
      console.warn(`github-sourcing profile ${login} failed:`, err instanceof Error ? err.message : String(err));
    }
  }

  await updateCampaignError(serviceClient, input.campaign_id, null);

  return jsonResponse({
    ok: true,
    provider: "github",
    searched_queries: searchedQueries,
    users_found: logins.length,
    profiles_checked: profilesChecked,
    leads_considered: leadsConsidered,
    leads_upserted: leadsUpserted,
    contactable_leads: contactableLeads,
    outreach_sent: outreachSent,
    email_send_enabled: GITHUB_SOURCING_SEND_EMAILS,
    skipped,
  }, 200);
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  if (!isServiceRequest(req)) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  let parsedBody: SourcingRequest | null = null;
  try {
    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON body." }, 400);
    }

    parsedBody = parseRequest(rawBody);
    if (!parsedBody) return jsonResponse({ error: "Invalid GitHub sourcing request." }, 400);

    const serviceClient = getServiceClient();
    return await runGithubSourcing(serviceClient, parsedBody);
  } catch (err) {
    captureException(err, { functionName: "github-sourcing", campaign_id: parsedBody?.campaign_id });
    const message = err instanceof Error ? err.message : String(err);
    console.error("github_sourcing_failed", message);
    if (parsedBody?.campaign_id) {
      await updateCampaignError(getServiceClient(), parsedBody.campaign_id, message.slice(0, 500));
    }
    return jsonResponse({ error: "GitHub sourcing failed.", details: message }, 500);
  }
});
