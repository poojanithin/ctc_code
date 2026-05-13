#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let createClient;
try {
  ({ createClient } = require('@supabase/supabase-js'));
} catch {
  ({ createClient } = require('../../supabase/tests/node_modules/@supabase/supabase-js'));
}

const DEFAULT_PACK_PATH = '/Users/pooja/Downloads/ai_engineer_assessment_packs_20260513.json';

function usage() {
  console.error('Usage: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/review/import-assessment-pack.mjs [pack.json]');
  process.exit(1);
}

function splitTags(value) {
  if (!value || typeof value !== 'string') return [];
  return value
    .split('|')
    .map((item) => item.trim())
    .filter(Boolean);
}

function titleCaseSkill(value) {
  const cleaned = String(value ?? '').trim().replace(/_/g, ' ').replace(/\s+/g, ' ');
  if (!cleaned) return null;
  const known = {
    rag: 'RAG',
    ai: 'AI',
    api: 'API',
    llm: 'LLM',
    mlops: 'MLOps',
    langchain: 'LangChain',
    langgraph: 'LangGraph',
    openai: 'OpenAI',
    typescript: 'TypeScript',
    javascript: 'JavaScript',
    postgresql: 'PostgreSQL',
    python: 'Python',
    sql: 'SQL',
  };
  return cleaned
    .split(' ')
    .map((part) => known[part.toLowerCase()] ?? part[0].toUpperCase() + part.slice(1))
    .join(' ');
}

function normalizeCorrect(value) {
  const answer = String(value ?? '').trim().toUpperCase();
  if (!['A', 'B', 'C', 'D'].includes(answer)) {
    throw new Error(`Invalid correct answer: ${value}`);
  }
  return answer;
}

function scenarioEntries(pack) {
  return Object.entries(pack)
    .filter(([key, value]) => key.startsWith('scenario_') && value && typeof value === 'object')
    .sort(([a], [b]) => Number(a.split('_')[1] ?? 0) - Number(b.split('_')[1] ?? 0));
}

async function upsertOne(supabase, table, row, onConflict, select = 'id') {
  const { data, error } = await supabase
    .from(table)
    .upsert(row, { onConflict })
    .select(select)
    .single();
  if (error) throw new Error(`${table} upsert failed: ${error.message}`);
  return data;
}

async function ensureSkill(supabase, rawName) {
  const name = titleCaseSkill(rawName);
  if (!name) return null;
  const { data, error } = await supabase
    .from('skills')
    .upsert({ name, category: 'Engineering' }, { onConflict: 'name' })
    .select('id,name')
    .single();
  if (error) throw new Error(`skills upsert failed for ${name}: ${error.message}`);
  return data;
}

async function main() {
  const sourcePath = process.argv[2] ?? DEFAULT_PACK_PATH;
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) usage();

  const resolved = path.resolve(sourcePath);
  const packs = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  if (!Array.isArray(packs)) throw new Error('Pack file must contain a JSON array.');

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const roleFamily = await upsertOne(
    supabase,
    'role_families',
    {
      name: 'AI Engineer',
      aliases: ['AI Engineer', 'ML Engineer', 'Applied AI Engineer', 'GenAI Engineer'],
      description: 'Builds, evaluates, debugs, and operates AI systems in production.',
    },
    'name'
  );

  const skillsByRaw = new Map();
  const seenQuestionKeys = new Set();
  const counters = { packs: 0, scenarios: 0, questions: 0, duplicateQuestionsSkipped: 0, questionSkills: 0 };

  for (const pack of packs) {
    counters.packs += 1;

    await upsertOne(
      supabase,
      'assessment_import_sources',
      {
        id: pack.assessment_pack_id,
        role_family_id: roleFamily.id,
        role_name: pack.role,
        level: pack.level,
        theme: pack.theme,
        source_file: path.basename(resolved),
        status: (pack.status ?? pack.pack_status) === 'inactive' ? 'inactive' : 'active',
        metadata: {
          time_limit_minutes: pack.time_limit_minutes,
          scenario_count: pack.scenario_count,
          question_count: pack.question_count,
          total_weight: pack.total_weight,
          scoring_dimensions: pack.scoring_dimensions ?? [],
          ai_age_skills: pack.ai_age_skills ?? [],
        },
      },
      'id',
      'id'
    );

    for (const skillName of pack.ai_age_skills ?? []) {
      const skill = await ensureSkill(supabase, skillName);
      if (!skill) continue;
      skillsByRaw.set(String(skillName).toLowerCase(), skill);
      await supabase
        .from('role_family_skills')
        .upsert({
          role_family_id: roleFamily.id,
          skill_id: skill.id,
          weight: 1,
          is_core: true,
        }, { onConflict: 'role_family_id,skill_id' });
    }

    await supabase
      .from('assessment_blueprints')
      .upsert({
        role_family_id: roleFamily.id,
        level: pack.level,
        question_count: 9,
        scenario_count_min: 2,
        scenario_count_max: 3,
        difficulty_mix: pack.level === 'intern'
          ? { easy: 9 }
          : pack.level === 'senior'
            ? { hard: 9 }
            : { medium: 9 },
        skill_distribution: {},
        scoring_dimensions: pack.scoring_dimensions ?? [],
        status: 'active',
      }, { onConflict: 'role_family_id,level' });

    for (const [scenarioKey, scenario] of scenarioEntries(pack)) {
      const scenarioOrder = Number(scenarioKey.split('_')[1] ?? 0);
      const scenarioRow = await upsertOne(
        supabase,
        'assessment_scenarios',
        {
          source_pack_id: pack.assessment_pack_id,
          source_scenario_id: scenario.scenario_id ?? scenarioKey,
          role_family_id: roleFamily.id,
          level: pack.level,
          title: scenario.title,
          context: scenario.context,
          scenario_order: scenarioOrder,
          status: 'active',
        },
        'source_pack_id,source_scenario_id'
      );
      counters.scenarios += 1;

      for (const question of scenario.questions ?? []) {
        const sourceQuestionId = `${scenario.scenario_id ?? scenarioKey}:${question.question_id}`;
        const sourceQuestionKey = `${pack.assessment_pack_id}:${sourceQuestionId}`;
        if (seenQuestionKeys.has(sourceQuestionKey)) {
          counters.duplicateQuestionsSkipped += 1;
          continue;
        }
        seenQuestionKeys.add(sourceQuestionKey);

        const skillTags = splitTags(question.ai_age_skill);
        const scoringDimensions = splitTags(question.scoring_dimension);
        const riskAreas = splitTags(question.risk_area);
        const tags = [
          pack.role,
          pack.level,
          question.topic,
          ...skillTags,
          ...scoringDimensions,
          ...riskAreas,
        ].filter(Boolean);

        const questionRow = await upsertOne(
          supabase,
          'questions',
          {
            text: question.question,
            option_a: question.a,
            option_b: question.b,
            option_c: question.c,
            option_d: question.d,
            correct_answer: normalizeCorrect(question.correct),
            tags,
            source: 'platform',
            status: 'active',
            hirer_id: null,
            role_family_id: roleFamily.id,
            assessment_scenario_id: scenarioRow.id,
            source_pack_id: pack.assessment_pack_id,
            source_question_id: sourceQuestionId,
            level: pack.level,
            difficulty: question.difficulty,
            question_order: Number(question.order),
            transition_text: question.transition,
            explanation: question.explanation,
            scoring_dimensions: scoringDimensions,
            risk_areas: riskAreas,
            depends_on_previous: Boolean(question.depends_on_previous),
            weight: Number(question.weight ?? 1),
            is_platform: true,
          },
          'source_pack_id,source_question_id',
          'id'
        );
        counters.questions += 1;

        for (const skillTag of skillTags) {
          const key = skillTag.toLowerCase();
          const skill = skillsByRaw.get(key) ?? await ensureSkill(supabase, skillTag);
          if (!skill) continue;
          skillsByRaw.set(key, skill);
          const { error } = await supabase
            .from('question_skills')
            .upsert({
              question_id: questionRow.id,
              skill_id: skill.id,
              weight: 1,
              is_primary: true,
            }, { onConflict: 'question_id,skill_id' });
          if (error) throw new Error(`question_skills upsert failed: ${error.message}`);
          counters.questionSkills += 1;
        }
      }
    }
  }

  console.log(JSON.stringify({ status: 'ok', source: resolved, ...counters }, null, 2));
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
