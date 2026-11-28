import { operationError } from "@/lib/security/operation-error";
import { reconcileMarketingFollowUps } from "@/services/marketing-follow-ups";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/service-role";
import { logServerError } from "@/lib/security/logger";
import { syncConfiguredMailboxes } from "@/services/planet-mailbox";
import { NextResponse } from "next/server";
import {
  isAuthorizedRecruitmentOrchestrator,
  runRecruitmentEmailOrchestration
} from "@/services/recruitment-email-orchestrator";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request) {
  if (!(await isAuthorizedRecruitmentOrchestrator(request))) {
    return NextResponse.json({ error: "Unauthorized orchestration request." }, { status: 401 });
  }

  let stage = "mailbox";
  try {
    await syncConfiguredMailboxes();
    stage = "reconciliation";
    await reconcileMarketingFollowUps(createSupabaseServiceRoleClient());
    stage = "orchestration";
    const summary = await runRecruitmentEmailOrchestration({ prepareLimit: 500, claimLimit: 5, prepareBatchSize: 8 });
    return NextResponse.json({ data: summary });
  } catch (error) {
    logServerError("Recruitment email orchestration failed", { stage, ...operationError(error) });
    return NextResponse.json({ error: "Recruitment email orchestration failed." }, { status: 500 });
  }
}

