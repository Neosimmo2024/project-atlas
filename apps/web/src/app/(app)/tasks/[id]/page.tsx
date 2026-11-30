import { DirectReply } from "@/components/mailbox/direct-reply";
import { canReply, REPLY_SOURCE } from "@/features/mailbox/direct-reply";
import Link from "next/link";
import { includeSelectedOption } from "@/features/tasks/display";
import { TaskDescription } from "@/components/tasks/task-description";
import { formatAtlasDate } from "@/lib/date-time";
import { notFound } from "next/navigation";
import { DeleteTaskButton } from "@/components/tasks/delete-task-button";
import { SafeBackLink } from "@/components/navigation/safe-back-link";
import { TaskForm } from "@/components/tasks/task-form";
import { TaskStatusButton } from "@/components/tasks/task-status-button";
import { TASK_PRIORITY_LABELS, TASK_STATUS_LABELS } from "@/features/tasks/options";
import { safeTaskReturnTo } from "@/features/tasks/task-detail-return";
import { canDeleteTasks } from "@/features/tasks/search";
import {
  getTaskDetail,
  listTaskInteractionOptions,
  listTaskOrganizationOptions,
  listTaskPeopleOptions,
  listTaskProjectOptions,
  listTaskRelationshipOptions
} from "@/repositories/tasks";
import { getTenantContext } from "@/repositories/tenant-context";

type TaskDetailPageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function formatDate(value: string | null) {
  if (!value) return "-";
  return formatAtlasDate(value) ?? "-";
}

function valueOf(params: Record<string, string | string[] | undefined>, key: string) {
  const value = params[key];
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

export default async function TaskDetailPage({ params, searchParams }: TaskDetailPageProps) {
  const { id } = await params;
  const query = await searchParams;
  const context = await getTenantContext();
  if (!context) notFound();

  const detail = await getTaskDetail(context, id);
  if (!detail) notFound();

  const { task, person, organization, relationship, interaction, project } = detail;
  const returnTo = safeTaskReturnTo(valueOf(query, "returnTo"));
  const [peopleOptions, organizationOptions, relationshipOptions, interactionOptions, projectOptions] = await Promise.all([
    listTaskPeopleOptions(context),
    listTaskOrganizationOptions(context),
    listTaskRelationshipOptions(context),
    listTaskInteractionOptions(context),
    listTaskProjectOptions(context)
  ]);

  return (
    <div className="page stack">
      <header className="page-header">
        <div>
          <p className="muted">Tâches intelligentes</p>
          <h1>{task.title}</h1>
        </div>
        <SafeBackLink fallbackHref={returnTo} useHistory={returnTo === "/tasks"} />
      </header>

      <div className="grid">
        <section className="card stack">
          <h2>Statut</h2>
          <p><strong>Statut</strong><br />{TASK_STATUS_LABELS[task.status]}</p>
          <p><strong>Priorité</strong><br />{TASK_PRIORITY_LABELS[task.priority]}</p>
          <p><strong>Échéance (heure de Paris)</strong><br />{formatDate(task.due_at)}</p>
          <p><strong>Terminée le</strong><br />{formatDate(task.completed_at)}</p>
        </section>
        <section className="card stack">
          <h2>Contexte</h2>
          <p><strong>Personne</strong><br />{person ? <Link href={`/people/${person.id}`}>{person.display_name}</Link> : "-"}</p>
          <p><strong>Organisation</strong><br />{organization ? <Link href={`/organizations/${organization.id}`}>{organization.name}</Link> : "-"}</p>
          <p><strong>Relation</strong><br />{relationship ? <Link href={`/relationships/${relationship.id}`}>{relationship.relationship_type} - {relationship.pipeline_stage}</Link> : "-"}</p>
          <p><strong>Échange</strong><br />{interaction ? <Link href={`/interactions/${interaction.id}`}>{interaction.title}</Link> : "-"}</p>
          <p><strong>Projet</strong><br />{project ? <Link href={`/projects/${project.id}`}>{project.title}</Link> : "-"}</p>
        </section>
        <section className="card stack">
          <h2>Dates</h2>
          <p><strong>Créé le</strong><br />{formatDate(task.created_at)}</p>
          <p><strong>Modifié le</strong><br />{formatDate(task.updated_at)}</p>
        </section>
      </div>

      <section className="card stack">
        <h2>Description</h2>
        <TaskDescription text={task.description} />
        <p><strong>Raison</strong><br />{task.reason ?? "-"}</p>
      </section>

      {canReply(context) && task.metadata?.source === REPLY_SOURCE ? <DirectReply taskId={task.id} automaticState={typeof task.metadata?.reply_auto_state === "string" ? task.metadata.reply_auto_state : null} /> : null}

      <section className="card stack">
        <h2>Actions rapides</h2>
        <div className="actions">
          {task.status !== "completed" ? <TaskStatusButton task={task} nextStatus="completed">Terminer</TaskStatusButton> : <TaskStatusButton task={task} nextStatus="todo">Rouvrir</TaskStatusButton>}
        </div>
      </section>

      <section className="card stack">
        <h2>Modifier</h2>
        <TaskForm
          mode="edit"
          task={task}
          peopleOptions={includeSelectedOption(peopleOptions, person)}
          organizationOptions={includeSelectedOption(organizationOptions, organization)}
          relationshipOptions={includeSelectedOption(relationshipOptions, relationship)}
          interactionOptions={includeSelectedOption(interactionOptions, interaction)}
          projectOptions={includeSelectedOption(projectOptions, project)}
        />
      </section>

      {canDeleteTasks(context.role) ? (
        <section className="card stack danger-zone">
          <h2>Suppression</h2>
          <p>Suppression logique réservée aux rôles owner et admin.</p>
          <DeleteTaskButton taskId={task.id} />
        </section>
      ) : null}
    </div>
  );
}
