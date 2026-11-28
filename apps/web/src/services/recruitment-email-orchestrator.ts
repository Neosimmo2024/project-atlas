import { isMarketingSnapshot, parisFollowUpAt } from "@/features/recruitment-email/marketing-follow-ups";
import { resolveMarketingFollowUp } from "@/services/marketing-follow-ups";
import { syncLocalCalendarStops } from "@/services/local-calendar-stops";
import { isLocalSnapshot, localFollowUpAt } from "@/features/recruitment-email/local-campaign";
import { resolveLocalCampaign } from "@/services/local-email-campaign";
import { resolveLyonFollowUp } from "@/services/lyon-email-campaign";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/service-role";
import { recruitmentEmailPolicy } from "@/features/recruitment-email/campaign-policy";
import { sendInitialRecruitmentEmail, sendRecruitmentFollowUpEmail } from "@/services/brevo";

type SequenceRow = {
  id: string;
  tenant_id: string;
  person_id: string;
  email: string;
  status: "pending" | "sent" | "error" | "stopped";
  lifecycle_status: "idle" | "scheduled" | "running" | "completed" | "stopped" | "error";
  sent_at: string | null;
  campaign_snapshot?: unknown;
};

type StepRow = {
  id: string;
  tenant_id: string;
  sequence_id: string;
  person_id: string;
  step_index: number;
  step_key: "initial" | "follow_up_1" | "follow_up_2";
  status: "scheduled" | "processing" | "sent" | "error" | "cancelled";
  scheduled_at: string;
  sent_at?: string | null;
};

type PersonRow = {
  id: string;
  display_name: string;
  comments?: string | null;
  contact_allowed: boolean;
  do_not_contact: boolean;
};

export type RecruitmentOrchestrationSummary = {
  calendarVerified: boolean;
  scheduled: number;
  stopped: number;
  claimed: number;
  skipped: number;
  sent: number;
  errors: number;
};

export async function isAuthorizedRecruitmentOrchestrator(request: Request) {
  const authorization = request.headers.get("authorization")?.trim() ?? "";
  const prefix = "Bearer ";
  if (!authorization.startsWith(prefix)) return false;
  const provided = authorization.slice(prefix.length).trim();
  if (provided.length < 32) return false;

  const supabase = createSupabaseServiceRoleClient();
  const { data, error } = await supabase.rpc("verify_recruitment_cron_secret", { p_secret: provided });
  if (error) return false;
  return data === true;
}

function scheduledAt(initialSentAt: string, days: number) {
  const date = new Date(initialSentAt);
  if (Number.isNaN(date.getTime())) throw new Error("Invalid initial recruitment sent_at timestamp.");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString();
}

async function stopSequenceForContactRestriction(sequence: SequenceRow) {
  const supabase = createSupabaseServiceRoleClient();
  const now = new Date().toISOString();
  const { error: sequenceError } = await supabase
    .from("recruitment_email_sequences")
    .update({
      status: "stopped",
      lifecycle_status: "stopped",
      next_action_at: null,
      stopped_at: now,
      stop_reason: "contact_not_allowed"
    })
    .eq("id", sequence.id);
  if (sequenceError) throw sequenceError;

  const { error: stepError } = await supabase
    .from("recruitment_email_sequence_steps")
    .update({ status: "cancelled", last_error: "Contact interdit avant planification" })
    .eq("sequence_id", sequence.id)
    .in("status", ["scheduled", "processing"]);
  if (stepError) throw stepError;

  const { error: attemptError } = await supabase
    .from("recruitment_email_sequence_attempts")
    .update({ status: "cancelled", completed_at: now, error_message: "Contact interdit avant planification" })
    .eq("sequence_id", sequence.id)
    .eq("status", "processing");
  if (attemptError) throw attemptError;
}

async function insertTimelineEvent(input: {
  sequence: SequenceRow;
  eventType: "recruitment_email_queued" | "recruitment_email_stopped";
  title: string;
  description: string;
  metadata: Record<string, unknown>;
  idempotencyKey: string;
}) {
  const supabase = createSupabaseServiceRoleClient();
  const { error } = await supabase.from("timeline_events").upsert({
    tenant_id: input.sequence.tenant_id,
    event_type: input.eventType,
    title: input.title,
    description: input.description,
    occurred_at: new Date().toISOString(),
    created_by: null,
    person_id: input.sequence.person_id,
    source_type: "person",
    source_id: input.sequence.person_id,
    metadata: input.metadata,
    visibility: "tenant",
    idempotency_key: input.idempotencyKey
  }, { onConflict: "tenant_id,idempotency_key", ignoreDuplicates: true });
  if (error) throw error;
}

async function scheduleStep(sequence: SequenceRow, stepIndex: 1 | 2, dueAt: string, days: number) {
  const supabase = createSupabaseServiceRoleClient();
  const stepKey = stepIndex === 1 ? "follow_up_1" : "follow_up_2";
  const idempotencyKey = `recruitment-email-step:${sequence.id}:${stepIndex}`;
  const { error: insertError } = await supabase
    .from("recruitment_email_sequence_steps")
    .insert({
      tenant_id: sequence.tenant_id,
      sequence_id: sequence.id,
      person_id: sequence.person_id,
      step_index: stepIndex,
      step_key: stepKey,
      status: "scheduled",
      scheduled_at: dueAt,
      idempotency_key: idempotencyKey
    });

  if (insertError && insertError.code !== "23505") throw insertError;
  if (insertError?.code === "23505") return false;

  const { error: sequenceError } = await supabase
    .from("recruitment_email_sequences")
    .update({
      lifecycle_status: "scheduled",
      current_step: stepIndex,
      next_action_at: dueAt,
      completed_at: null,
      stop_reason: null
    })
    .eq("id", sequence.id)
    .neq("lifecycle_status", "stopped")
    .neq("lifecycle_status", "completed");
  if (sequenceError) throw sequenceError;

  await insertTimelineEvent({
    sequence,
    eventType: "recruitment_email_queued",
    title: "Relance email de recrutement planifiée",
    description: `${stepKey} — ${dueAt}`,
    metadata: {
      sequence_id: sequence.id,
      step_index: stepIndex,
      scheduled_at: dueAt,
      policy: `J+${days}`,
      source: "lot_9b_native_orchestrator"
    },
    idempotencyKey: `recruitment_email_scheduled:${sequence.id}:${stepIndex}`
  });
  return true;
}

async function prepareFollowUps(limit = 100, batchSize = limit) {
  const supabase = createSupabaseServiceRoleClient();
  const { data, error } = await supabase
    .from("recruitment_email_sequences")
    .select("id,tenant_id,person_id,email,status,lifecycle_status,sent_at,campaign_snapshot")
    .eq("status", "sent")
    .is("next_action_at", null)
    .not("sent_at", "is", null)
    .neq("lifecycle_status", "stopped")
    .neq("lifecycle_status", "completed")
    .order("sent_at", { ascending: true }).order("id", { ascending: true })
    .limit(Math.min(Math.max(limit, 1), 500));
  if (error) throw error;

  let scheduled = 0;
  let stopped = 0;
  // Rotate preparation across ticks, including when an early candidate remains blocked.
  const candidates = (data ?? []) as SequenceRow[];
  const pages = Math.ceil(candidates.length / batchSize);
  const tick = Math.floor(Date.now() / (15 * 60_000));
  const offset = pages ? (tick % pages) * batchSize : 0;
  for (const sequence of candidates.slice(offset, offset + batchSize)) {
    const { data: person, error: personError } = await supabase
      .from("people")
      .select("id,display_name,comments,contact_allowed,do_not_contact")
      .eq("tenant_id", sequence.tenant_id)
      .eq("id", sequence.person_id)
      .maybeSingle();
    if (personError) throw personError;
    const typedPerson = person as PersonRow | null;
    const policy = recruitmentEmailPolicy(typedPerson?.comments);
    const local = await resolveLocalCampaign(supabase, sequence.tenant_id, sequence.person_id, sequence.campaign_snapshot);
    if (local?.blocked) continue;
    const marketing = await resolveMarketingFollowUp(supabase, sequence.tenant_id, sequence.person_id, sequence.campaign_snapshot);
    if (marketing?.blocked) continue;
    const lyon = isLocalSnapshot(sequence.campaign_snapshot) || isMarketingSnapshot(sequence.campaign_snapshot) ? null : await resolveLyonFollowUp(supabase, sequence.tenant_id, sequence.person_id, typedPerson?.comments, sequence.campaign_snapshot);
    if (lyon?.blocked) continue;
    const days = marketing && !marketing.blocked ? marketing.snapshot.days : local && !local.blocked ? local.snapshot.days : lyon && !lyon.blocked ? lyon.snapshot.days : policy.days;
    const dueAt = marketing ? parisFollowUpAt : local ? localFollowUpAt : lyon?.snapshot.follow_up_anchor ? (at: string, days: number) => parisFollowUpAt(at, days, 9, 30) : scheduledAt;
    const anchor = lyon && !lyon.blocked ? lyon.snapshot.follow_up_anchor ?? sequence.sent_at! : sequence.sent_at!;
    if (!typedPerson || !typedPerson.contact_allowed || typedPerson.do_not_contact) {
      await stopSequenceForContactRestriction(sequence);
      await insertTimelineEvent({
        sequence,
        eventType: "recruitment_email_stopped",
        title: "Séquence email de recrutement arrêtée",
        description: "contact_not_allowed",
        metadata: { sequence_id: sequence.id, reason: "contact_not_allowed", source: "lot_9b_native_orchestrator" },
        idempotencyKey: `recruitment_email_stopped:${sequence.id}`
      });
      stopped += 1;
      continue;
    }

    const { data: steps, error: stepsError } = await supabase
      .from("recruitment_email_sequence_steps")
      .select("id,tenant_id,sequence_id,person_id,step_index,step_key,status,scheduled_at,sent_at")
      .eq("sequence_id", sequence.id)
      .in("step_index", [1, 2]);
    if (stepsError) throw stepsError;
    const typedSteps = (steps ?? []) as StepRow[];
    const first = typedSteps.find((step) => step.step_index === 1);
    const second = typedSteps.find((step) => step.step_index === 2);

    if (!first) {
      if (await scheduleStep(sequence, 1, dueAt(anchor, days[1]), days[1])) scheduled += 1;
      continue;
    }
    if (first.status === "sent" && !second) {
      const planned = dueAt(anchor, days[2]);
      const afterFirst = local && first.sent_at ? localFollowUpAt(first.sent_at, days[2] - days[1]) : planned;
      if (await scheduleStep(sequence, 2, afterFirst > planned ? afterFirst : planned, days[2])) scheduled += 1;
    }
  }
  return { scheduled, stopped };
}

async function processDueSteps(limit = 25, calendarVerified = true) {
  const supabase = createSupabaseServiceRoleClient();
  const { data, error } = await supabase.rpc("claim_due_recruitment_email_steps", {
    p_limit: Math.min(Math.max(limit, 1), 100)
  });
  if (error) throw error;
  const claimed = (data ?? []) as StepRow[];

  let sent = 0;
  let errors = 0;
  let skipped = 0;
  for (const step of claimed) {
    if (step.step_index !== 0 && step.step_index !== 1 && step.step_index !== 2) {
      const { error: completeError } = await supabase.rpc("complete_recruitment_email_step", {
        p_step_id: step.id,
        p_success: false,
        p_provider_message_id: null,
        p_error: "Étape de relance invalide pour le worker Atlas."
      });
      if (completeError) throw completeError;
      errors += 1;
      continue;
    }

    const [{ data: sequence, error: sequenceError }, { data: person, error: personError }] = await Promise.all([
      supabase
        .from("recruitment_email_sequences")
        .select("id,email,status,lifecycle_status,campaign_snapshot")
        .eq("tenant_id", step.tenant_id)
        .eq("id", step.sequence_id)
        .maybeSingle(),
      supabase
        .from("people")
        .select("id,display_name,comments,contact_allowed,do_not_contact")
        .eq("tenant_id", step.tenant_id)
        .eq("id", step.person_id)
        .maybeSingle()
    ]);
    if (sequenceError) throw sequenceError;
    if (personError) throw personError;

    // The claim is a snapshot: a reply/refusal can stop the sequence before this read.
    // Do not complete a cancelled/deleted step or overwrite its terminal state.
    const currentSequence = sequence as Pick<SequenceRow, "email" | "status" | "lifecycle_status" | "campaign_snapshot"> | null;
    if (!currentSequence || currentSequence.status !== (step.step_index === 0 ? "pending" : "sent")
      || currentSequence.lifecycle_status === "stopped" || currentSequence.lifecycle_status === "completed") {
      skipped += 1;
      continue;
    }

    const typedPerson = person as PersonRow | null;
    // A Lyon draft must never use a national follow-up, even if an old step
    // was queued before the draft guard was introduced.
    const local = await resolveLocalCampaign(supabase, step.tenant_id, step.person_id, currentSequence.campaign_snapshot);
    const marketing = await resolveMarketingFollowUp(supabase, step.tenant_id, step.person_id, currentSequence.campaign_snapshot);
    const lyon = isLocalSnapshot(currentSequence.campaign_snapshot) || isMarketingSnapshot(currentSequence.campaign_snapshot) ? null : await resolveLyonFollowUp(supabase, step.tenant_id, step.person_id, typedPerson?.comments, currentSequence.campaign_snapshot);
    if (marketing?.blocked || local?.blocked || lyon?.blocked || ((local || lyon || marketing) && !calendarVerified) || (step.step_index === 0 && !local)) {
      const { error: draftError } = await supabase.rpc("complete_recruitment_email_step", {
        p_step_id: step.id, p_success: false, p_provider_message_id: null,
        p_error: marketing?.blocked ? "Campagne Bordeaux suspendue, modifiée ou contact désinscrit." : (local || lyon || marketing) && !calendarVerified ? "Contrôle des rendez-vous Calendly indisponible : envoi bloqué." : local?.blocked ? "Campagne Saint-Maur suspendue ou modifiée." : "Campagne Lyon en brouillon : relance bloquée, aucun email envoyé."
      });
      if (draftError) throw draftError;
      errors += 1;
      continue;
    }
    const email = currentSequence.email;
    let result: Awaited<ReturnType<typeof sendRecruitmentFollowUpEmail>>;
    if (!typedPerson || !typedPerson.contact_allowed || typedPerson.do_not_contact || !email) {
      result = { success: false, error: "Contact non autorisé ou email manquant au moment de l’envoi." };
    } else if (step.step_index === 0 && local && !local.blocked) {
      result = await sendInitialRecruitmentEmail({ sequenceId: step.sequence_id, email, displayName: typedPerson.display_name,
        templateId: local.snapshot.template_ids[0], params: { PRENOM: local.snapshot.first_name, VILLE: local.snapshot.city } });
    } else if (step.step_index === 1 || step.step_index === 2) {
      result = await sendRecruitmentFollowUpEmail({
        stepId: step.id,
        stepIndex: step.step_index,
        email,
        displayName: typedPerson.display_name,
        ...(marketing && !marketing.blocked ? { templateId: marketing.snapshot.template_ids[step.step_index], params: { PRENOM: marketing.snapshot.first_name } } : local && !local.blocked ? { templateId: local.snapshot.template_ids[step.step_index], params: { PRENOM: local.snapshot.first_name, VILLE: local.snapshot.city } } : lyon && !lyon.blocked ? { templateId: lyon.snapshot.template_ids[step.step_index] } : {})
      });
    } else { result = { success: false, error: "Étape initiale sans campagne locale validée." }; }

    const { error: completeError } = await supabase.rpc(step.step_index === 0 ? "complete_local_recruitment_initial" : "complete_recruitment_email_step", {
      p_step_id: step.id,
      p_success: result.success,
      p_provider_message_id: result.success ? result.messageId : null,
      p_error: result.success ? null : result.error
    });
    if (completeError) throw completeError;
    if (result.success) sent += 1;
    else errors += 1;
  }

  return { claimed: claimed.length, sent, errors, skipped };
}

export async function runRecruitmentEmailOrchestration(input?: { prepareLimit?: number; claimLimit?: number; prepareBatchSize?: number }) {
  const calendar = await syncLocalCalendarStops(createSupabaseServiceRoleClient());
  // A provider outage must leave queued work untouched for the next cron run.
  // Claiming first would consume attempts and turn a temporary guard failure into a permanent error.
  if (!calendar.verified) return { calendarVerified: false, scheduled: 0, stopped: calendar.stopped, claimed: 0, skipped: 0, sent: 0, errors: 1 } satisfies RecruitmentOrchestrationSummary;
  const processed = await processDueSteps(input?.claimLimit ?? 25, calendar.verified);
  const prepared = await prepareFollowUps(input?.prepareLimit ?? 100, input?.prepareBatchSize);
  return {
    calendarVerified: calendar.verified,
    scheduled: prepared.scheduled,
    stopped: prepared.stopped + calendar.stopped,
    claimed: processed.claimed,
    skipped: processed.skipped,
    sent: processed.sent,
    errors: processed.errors
  } satisfies RecruitmentOrchestrationSummary;
}
