import { randomUUID } from "node:crypto";
import type { ActivityRecord } from "@/server/activities";
import { getDb } from "@/server/db";

type AiGenerationInput = {
  activity: ActivityRecord;
  prompt: string;
  rawResponse?: string;
  schemaValid: boolean;
  businessValid: boolean;
  durationMs: number;
  status: "success" | "failed";
  error?: string;
  requestId?: string;
} & ({ kind: "plans"; planVersionId?: never } | { kind: "plan_adjustment" | "red_team"; planVersionId: string });

export function insertAiGeneration(input: AiGenerationInput): string {
  const id = randomUUID();
  const values = [
    id,
    input.activity.id,
    input.activity.currentBriefVersion,
    input.prompt,
    input.rawResponse ?? null,
    input.schemaValid ? 1 : 0,
    input.businessValid ? 1 : 0,
    input.durationMs,
    input.status,
    input.error ?? null,
    input.requestId ?? null,
    new Date().toISOString(),
  ];
  if (input.kind === "plans") {
    getDb().prepare(
      `INSERT INTO ai_generations
       (id, activity_id, brief_version, kind, prompt, raw_response, schema_valid, business_valid, duration_ms, status, error, request_id, created_at)
       VALUES (?, ?, ?, 'plans', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(...values);
  } else {
    getDb().prepare(
      `INSERT INTO ai_generations
       (id, activity_id, brief_version, plan_version_id, kind, prompt, raw_response, schema_valid, business_valid, duration_ms, status, error, request_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, input.activity.id, input.activity.currentBriefVersion, input.planVersionId, input.kind, ...values.slice(3));
  }
  return id;
}
