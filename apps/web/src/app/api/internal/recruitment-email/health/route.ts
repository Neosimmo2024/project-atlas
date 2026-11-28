import { NextResponse } from "next/server";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/service-role";
import { operationError } from "@/lib/security/operation-error";
import { isAuthorizedRecruitmentOrchestrator } from "@/services/recruitment-email-orchestrator";
import { verifyBrevoAccountBinding } from "@/services/brevo-account-binding";
import { getLocalBookedEmails } from "@/services/local-calendar-stops";
import { probeMailbox } from "@/services/planet-mailbox";

export const runtime = "nodejs";
export const maxDuration = 120;
export async function GET(request: Request) {
  if (!(await isAuthorizedRecruitmentOrchestrator(request))) return NextResponse.json({error:"Unauthorized"}, {status:401});
  const tenant = "8e27b0ff-3f1a-41fa-8390-628c718723a2";
  const results = await Promise.allSettled([
    (async () => {
      const {error} = await createSupabaseServiceRoleClient().from("tenants").select("id").eq("id",tenant).single();
      if (error) throw error;
    })(),
    (async () => {
      const binding = await verifyBrevoAccountBinding(tenant,{enabled:true,accountTenantId:tenant,expectedOrganizationId:"69aae9fea303e8f4220b4e98",apiKey:process.env.BREVO_API_KEY});
      if (binding.status !== "verified") throw new Error("BREVO_" + binding.status.toUpperCase());
    })(),
    getLocalBookedEmails().then(() => undefined),
    probeMailbox(tenant).then(() => undefined)
  ]);
  const checks = Object.fromEntries(["database","brevo","calendar","mailbox"].map((name,i)=>[name,
    results[i].status === "fulfilled" ? {ok:true} : {ok:false,...operationError((results[i] as PromiseRejectedResult).reason)}]));
  return NextResponse.json({version:"atlas-repair-20261128",readOnly:true,sent:0,checks}, {status:results.every(r=>r.status==="fulfilled")?200:503});
}
