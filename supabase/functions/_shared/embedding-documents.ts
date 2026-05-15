export const EMBEDDING_MODEL_VERSION = "text-embedding-3-small";
export const EMBEDDING_DOCUMENT_VERSION = 1;

type MaybeArray = string[] | null | undefined;

function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().replace(/\s+/g, " ");
  return cleaned.length > 0 ? cleaned : null;
}

function cleanList(values: MaybeArray): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const output: string[] = [];
  for (const value of values) {
    const cleaned = cleanText(value);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(cleaned);
  }
  return output;
}

function appendLine(lines: string[], label: string, value: unknown): void {
  const cleaned = cleanText(value);
  if (cleaned) lines.push(`${label}: ${cleaned}`);
}

function appendList(lines: string[], label: string, values: MaybeArray): void {
  const cleaned = cleanList(values);
  if (cleaned.length > 0) lines.push(`${label}: ${cleaned.join(", ")}`);
}

function appendJsonSignal(lines: string[], label: string, value: unknown): void {
  if (value === undefined || value === null) return;
  if (Array.isArray(value) && value.length === 0) return;
  if (typeof value === "object" && Object.keys(value as Record<string, unknown>).length === 0) return;
  lines.push(`${label}: ${JSON.stringify(value)}`);
}

export function buildCandidateEmbeddingDocument(input: Record<string, unknown>): string {
  const lines: string[] = [];
  appendLine(lines, "Target role category", input.role_category);
  appendList(lines, "Primary skills", [
    ...cleanList(input.skills as MaybeArray),
    ...cleanList(input.pending_skills as MaybeArray),
  ]);
  appendList(lines, "Secondary skills", [
    ...cleanList(input.secondary_skills as MaybeArray),
    ...cleanList(input.pending_secondary_skills as MaybeArray),
  ]);
  appendLine(lines, "Years experience", input.years_experience);
  appendLine(lines, "Work preference", input.work_preference);
  appendLine(lines, "Location flexibility", input.location_flexibility);
  appendLine(lines, "Requires visa sponsorship", String(Boolean(input.requires_visa_sponsorship)));
  appendJsonSignal(lines, "Career goals", input.what_you_want_next);
  appendJsonSignal(lines, "Extracted projects", input.extracted_projects);
  appendJsonSignal(lines, "Domain experience", input.domain_experience);
  appendLine(lines, "Scale experience", input.scale_experience);
  appendLine(lines, "Leadership level", input.leadership_level);
  appendLine(lines, "Trajectory level", input.trajectory_level);
  appendJsonSignal(lines, "Experience timeline", input.extracted_experience_timeline);
  appendJsonSignal(lines, "Category-specific fields", input.category_fields);
  return lines.join("\n");
}

export function buildRoleEmbeddingDocument(input: Record<string, unknown>): string {
  const lines: string[] = [];
  appendLine(lines, "Role title", input.title);
  appendLine(lines, "Role category", input.category);
  appendLine(lines, "First-week work", input.week_one);
  appendLine(lines, "Private matching context", input.private_job_context);
  appendList(lines, "Required skills", [
    ...cleanList(input.required_skills as MaybeArray),
    ...cleanList(input.pending_required_skills as MaybeArray),
  ]);
  appendList(lines, "Nice-to-have skills", [
    ...cleanList(input.nice_to_have_skills as MaybeArray),
    ...cleanList(input.pending_nice_to_have_skills as MaybeArray),
  ]);
  appendLine(lines, "Experience needed", input.experience_needed);
  appendLine(lines, "Work preference", input.work_preference);
  appendLine(lines, "Who can apply", input.who_can_apply);
  appendLine(lines, "Visa sponsorship available", String(Boolean(input.visa_sponsorship_available)));
  appendLine(lines, "Relocation support available", String(Boolean(input.relocation_support_available)));
  appendLine(lines, "Team size", input.team_size);
  appendLine(lines, "Voice question", input.voice_question);
  appendJsonSignal(lines, "Domain requirements", input.domain_requirements);
  appendLine(lines, "Scale requirement", input.scale_requirement);
  appendLine(lines, "Leadership requirement", input.leadership_requirement);
  appendLine(lines, "Trajectory requirement", input.trajectory_requirement);
  return lines.join("\n");
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function defaultCanonicalSkillName(rawSkill: string): string {
  const cleaned = cleanText(rawSkill) ?? rawSkill;
  const compact = cleaned.replace(/\s+/g, " ");
  const special: Record<string, string> = {
    "lang graph": "LangGraph",
    langgraph: "LangGraph",
    "c#": "C#",
  };
  const key = compact.toLowerCase();
  if (special[key]) return special[key];
  return compact
    .split(" ")
    .map((part) => {
      if (part.length <= 3 && part === part.toUpperCase()) return part;
      return part.slice(0, 1).toUpperCase() + part.slice(1);
    })
    .join(" ");
}
