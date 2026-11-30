import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

type TestUser = {
  email: string;
  password: string;
};

const requiredEnv = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "TASKS_TEST_TENANT_A_EMAIL",
  "TASKS_TEST_TENANT_A_PASSWORD",
  "TASKS_TEST_TENANT_B_EMAIL",
  "TASKS_TEST_TENANT_B_PASSWORD",
  "TASKS_TEST_NO_TENANT_EMAIL",
  "TASKS_TEST_NO_TENANT_PASSWORD"
] as const;

const hasIntegrationEnv = requiredEnv.every((key) => Boolean(process.env[key]));
const describeIntegration = hasIntegrationEnv ? describe : describe.skip;
const marker = `tasks-rls-${Date.now()}`;

function supabaseForUser(user: TestUser) {
  const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  return client.auth.signInWithPassword(user).then(({ error }) => {
    if (error) throw error;
    return client;
  });
}

async function firstTenantId(client: SupabaseClient) {
  const { data, error } = await client.from("tenant_users").select("tenant_id").eq("status", "active").limit(1).maybeSingle();
  if (error) throw error;
  return data?.tenant_id as string | undefined;
}

describeIntegration("tasks RLS integration", () => {
  let tenantA: SupabaseClient;
  let tenantB: SupabaseClient;
  let noTenant: SupabaseClient;
  let tenantAId: string;
  let tenantBId: string;
  let taskAId: string;
  let taskBId: string;

  beforeAll(async () => {
    tenantA = await supabaseForUser({ email: process.env.TASKS_TEST_TENANT_A_EMAIL!, password: process.env.TASKS_TEST_TENANT_A_PASSWORD! });
    tenantB = await supabaseForUser({ email: process.env.TASKS_TEST_TENANT_B_EMAIL!, password: process.env.TASKS_TEST_TENANT_B_PASSWORD! });
    noTenant = await supabaseForUser({ email: process.env.TASKS_TEST_NO_TENANT_EMAIL!, password: process.env.TASKS_TEST_NO_TENANT_PASSWORD! });
    tenantAId = (await firstTenantId(tenantA))!;
    tenantBId = (await firstTenantId(tenantB))!;
    if (!tenantAId || !tenantBId || tenantAId === tenantBId) throw new Error("Integration users must be provisioned in two distinct tenants.");

    const { data: taskA, error: errorA } = await tenantA.from("tasks").insert({
      tenant_id: tenantAId,
      title: `${marker} tenant A`,
      status: "todo",
      priority: "normal",
      metadata: { test: marker }
    }).select("id").single();
    if (errorA) throw errorA;
    taskAId = taskA.id as string;

    const { data: taskB, error: errorB } = await tenantB.from("tasks").insert({
      tenant_id: tenantBId,
      title: `${marker} tenant B`,
      status: "todo",
      priority: "normal",
      metadata: { test: marker }
    }).select("id").single();
    if (errorB) throw errorB;
    taskBId = taskB.id as string;
  });

  afterAll(async () => {
    await tenantA?.from("tasks").delete().like("title", `${marker}%`);
    await tenantB?.from("tasks").delete().like("title", `${marker}%`);
  });

  it("tenant A reads tenant A tasks", async () => {
    const { data, error } = await tenantA.from("tasks").select("id").eq("id", taskAId);
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
  });

  it("tenant A cannot read tenant B tasks", async () => {
    const { data, error } = await tenantA.from("tasks").select("id").eq("id", taskBId);
    expect(error).toBeNull();
    expect(data).toHaveLength(0);
  });

  it("tenant A cannot update or delete tenant B tasks", async () => {
    const update = await tenantA.from("tasks").update({ title: `${marker} forbidden update` }).eq("id", taskBId).select("id");
    expect(update.error).toBeNull();
    expect(update.data).toHaveLength(0);

    const deletion = await tenantA.from("tasks").delete().eq("id", taskBId).select("id");
    expect(deletion.error).toBeNull();
    expect(deletion.data).toHaveLength(0);
  });

  it("user without active tenant cannot access tasks", async () => {
    const { data, error } = await noTenant.from("tasks").select("id").limit(1);
    expect(error).toBeNull();
    expect(data).toHaveLength(0);
  });

  it("browser supplied tenant_id is rejected by RLS when it targets another tenant", async () => {
    const { data, error } = await tenantA.from("tasks").insert({
      tenant_id: tenantBId,
      title: `${marker} malicious tenant`,
      status: "todo",
      priority: "normal"
    }).select("id");
    expect(data ?? []).toHaveLength(0);
    expect(error).not.toBeNull();
  });
  it("protects mailbox evidence and serializes concurrent reply claims", async () => {
    const key = process.env.QA_SUPABASE_SERVICE_ROLE_KEY;
    if (!key) throw new Error("Service-role fixture required for mailbox RLS test");
    const service = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const metadata = { source: "recruitment_candidate_reply", reply_status: "draft", reply_revision: 0 };
    const forged = await tenantA.from("tasks").insert({ tenant_id: tenantAId, title: `${marker} forged reply`, metadata });
    expect(forged.error).not.toBeNull();
    const inserted = await service.from("tasks").insert({ tenant_id: tenantAId, title: `${marker} protected reply`, metadata }).select("id").single();
    expect(inserted.error).toBeNull();
    const id = inserted.data!.id;
    try {
      const reset = await tenantA.from("tasks").update({ metadata: { ...metadata, reply_status: "sent" } }).eq("id", id);
      expect(reset.error).not.toBeNull();
      const edit = await tenantA.from("tasks").update({ title: `${marker} renamed reply` }).eq("id", id);
      expect(edit.error).toBeNull();
      const foreign = await tenantB.from("tasks").select("id").eq("id", id);
      expect(foreign.data).toHaveLength(0);
      const claim = () => service.from("tasks").update({ metadata: { ...metadata, reply_status: "sending", reply_revision: 1 } })
        .eq("id", id).eq("metadata", JSON.stringify(metadata)).select("id");
      const claims = await Promise.all([claim(), claim()]);
      expect(claims.every(c => !c.error)).toBe(true);
      expect(claims.reduce((n, c) => n + (c.data?.length ?? 0), 0)).toBe(1);
      const fakeJournal = await tenantA.from("timeline_events").insert({ tenant_id: tenantAId, task_id: id,
        event_type: "recruitment_email_sent", title: "Forged", source_type: "task", source_id: id,
        idempotency_key: `${marker}:forged`, metadata: { source: "atlas_direct_reply" } });
      expect(fakeJournal.error).not.toBeNull();
    } finally { await service.from("tasks").delete().eq("id", id); }
  });

});
