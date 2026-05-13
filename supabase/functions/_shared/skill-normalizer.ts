import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

type ServiceClient = ReturnType<typeof createClient>;

const ALIAS_MAP: Record<string, string | null> = {
  "node": "Node.js",
  "nodejs": "Node.js",
  "node js": "Node.js",
  "postgres": "PostgreSQL",
  "postgresql": "PostgreSQL",
  "pg": "PostgreSQL",
  "js": "JavaScript",
  "javascript": "JavaScript",
  "ts": "TypeScript",
  "typescript": "TypeScript",
  "k8s": "Kubernetes",
  "kube": "Kubernetes",
  "react.js": "React",
  "reactjs": "React",
  "vue.js": "Vue",
  "vuejs": "Vue",
  "next": "Next.js",
  "nextjs": "Next.js",
  "mongo": "MongoDB",
  "gcp": "GCP",
  "aws": "AWS",
  "azure": "Azure",
  "rest": "REST APIs",
  "rest api": "REST APIs",
  "rest apis": "REST APIs",
  "cicd": "CI/CD",
  "ci cd": "CI/CD",
  "system design": "System Design",
  "rag": "RAG Systems",
  "rag systems": "RAG Systems",
  "llm": "LLM Pipelines",
  "llm pipelines": "LLM Pipelines",
  "vector db": "Vector Databases",
  "vector database": "Vector Databases",
  "vector databases": "Vector Databases",
  "langchain": "LangChain",
  "openai": "OpenAI API",
  "openai api": "OpenAI API",
  "claude": "Claude API",
  "claude api": "Claude API",
  "anthropic api": "Claude API",
  "huggingface": "Hugging Face",
  "hugging face": "Hugging Face",
  "multi agent": "Multi-Agent Architecture",
  "multi-agent": "Multi-Agent Architecture",
  "finetuning": "Fine-tuning",
  "fine tuning": "Fine-tuning",
  "ai": null,
  "ml": null,
};

export interface SkillNormalizationResult {
  canonical: string[];
  pending: string[];
  rawText: string;
}

function cleanSkill(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function keyFor(value: string): string {
  return cleanSkill(value)
    .toLowerCase()
    .replace(/[._/]+/g, " ")
    .replace(/[^\p{L}\p{N}+#-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function displayPending(value: string): string {
  return cleanSkill(value).slice(0, 60);
}

export function normalizeSkillList(
  rawSkills: string[],
  canonicalNames: string[],
  maxCanonical: number,
  excludedCanonical: string[] = []
): SkillNormalizationResult {
  const canonicalByLower = new Map(canonicalNames.map((name) => [name.toLowerCase(), name]));
  const canonicalByKey = new Map(canonicalNames.map((name) => [keyFor(name), name]));
  const excluded = new Set(excludedCanonical.map((name) => name.toLowerCase()));
  const canonical: string[] = [];
  const pending: string[] = [];
  const seenCanonical = new Set<string>();
  const seenPending = new Set<string>();
  const cleaned = rawSkills.map(cleanSkill).filter(Boolean);

  for (const raw of cleaned) {
    const lower = raw.toLowerCase();
    const normalizedKey = keyFor(raw);
    const alias = ALIAS_MAP[normalizedKey] ?? ALIAS_MAP[lower];

    let canonicalName: string | null | undefined;
    if (alias !== undefined) {
      canonicalName = alias;
    } else {
      canonicalName = canonicalByLower.get(lower) ?? canonicalByKey.get(normalizedKey);
    }

    if (canonicalName && !excluded.has(canonicalName.toLowerCase())) {
      const dedupeKey = canonicalName.toLowerCase();
      if (!seenCanonical.has(dedupeKey) && canonical.length < maxCanonical) {
        seenCanonical.add(dedupeKey);
        canonical.push(canonicalName);
      }
      continue;
    }

    const pendingSkill = displayPending(raw);
    const pendingKey = keyFor(pendingSkill);
    if (pendingSkill && !seenPending.has(pendingKey)) {
      seenPending.add(pendingKey);
      pending.push(pendingSkill);
    }
  }

  return {
    canonical,
    pending,
    rawText: cleaned.join(", "),
  };
}

export async function fetchCanonicalSkillNames(serviceClient: ServiceClient): Promise<string[]> {
  const { data, error } = await serviceClient
    .from("skills")
    .select("name")
    .order("name");

  if (error) throw error;
  return ((data ?? []) as Array<{ name: string }>).map((row) => row.name);
}

export async function recordSuggestedSkills(
  serviceClient: ServiceClient,
  rawSkills: string[],
  input: { candidateId?: string | null; roleId?: string | null; source: string }
): Promise<void> {
  for (const raw of rawSkills) {
    const rawSkill = displayPending(raw);
    if (!rawSkill) continue;

    try {
      const { data: existing } = await serviceClient
        .from("suggested_skills")
        .select("id,frequency")
        .eq("raw_skill", rawSkill)
        .maybeSingle();

      if (existing?.id) {
        await serviceClient
          .from("suggested_skills")
          .update({
            frequency: Number(existing.frequency ?? 1) + 1,
            suggested_by: input.candidateId ?? null,
            suggested_by_role: input.roleId ?? null,
            source: input.source,
          })
          .eq("id", existing.id);
      } else {
        await serviceClient
          .from("suggested_skills")
          .insert({
            raw_skill: rawSkill,
            suggested_by: input.candidateId ?? null,
            suggested_by_role: input.roleId ?? null,
            source: input.source,
            frequency: 1,
          });
      }
    } catch (err) {
      console.warn(
        `Failed to record suggested skill "${rawSkill}":`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }
}
