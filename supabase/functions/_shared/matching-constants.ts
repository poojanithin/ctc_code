export const DOMAIN_VALUES = [
  "fintech",
  "payments",
  "banking",
  "lending",
  "insurance",
  "healthtech",
  "ecommerce",
  "logistics",
  "saas",
  "cybersecurity",
  "ai_infrastructure",
  "developer_tools",
  "telecom",
  "government",
  "other",
] as const;

export const SCALE_VALUES = ["early", "growth", "series_b", "enterprise"] as const;

export const LEADERSHIP_LEVELS = ["individual", "tech_lead", "manager", "senior_leader"] as const;

export const TRAJECTORY_LEVELS = ["ic_only", "ic_lead", "ic_lead_head", "founder_operator"] as const;

export type DomainValue = (typeof DOMAIN_VALUES)[number];
export type ScaleValue = (typeof SCALE_VALUES)[number];
export type LeadershipLevel = (typeof LEADERSHIP_LEVELS)[number];
export type TrajectoryLevel = (typeof TRAJECTORY_LEVELS)[number];

export interface DomainExperience {
  domain: DomainValue;
  years: number;
}

export interface DomainRequirement {
  domain: DomainValue;
  priority: "primary" | "secondary";
  required: boolean;
}

export function isDomainValue(value: unknown): value is DomainValue {
  return typeof value === "string" && (DOMAIN_VALUES as readonly string[]).includes(value);
}

export function isScaleValue(value: unknown): value is ScaleValue {
  return typeof value === "string" && (SCALE_VALUES as readonly string[]).includes(value);
}

export function isLeadershipLevel(value: unknown): value is LeadershipLevel {
  return typeof value === "string" && (LEADERSHIP_LEVELS as readonly string[]).includes(value);
}

export function isTrajectoryLevel(value: unknown): value is TrajectoryLevel {
  return typeof value === "string" && (TRAJECTORY_LEVELS as readonly string[]).includes(value);
}
