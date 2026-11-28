import Link from "next/link";
import { InteractionCard } from "@/components/interactions/interaction-card";
import { TaskDescription } from "@/components/tasks/task-description";
import { TaskCard } from "@/components/tasks/task-card";
import { TimelineFilters, normalizeTimelineCategory } from "@/components/timeline/timeline-filters";
import { TimelineList } from "@/components/timeline/timeline-list";
import { formatDate, formatMoney, projectStageLabel, projectStatusLabel, projectTypeLabel } from "./project-utils";
import { EntityTabs } from "@/components/ui";
import { RELATIONSHIP_PIPELINE_STAGE_LABELS, RELATIONSHIP_TYPE_LABELS } from "@/features/relationships/options";
import type { InteractionsListResult } from "@/repositories/interactions";
import type { ProjectDetail } from "@/repositories/projects";
import type { TasksListResult } from "@/repositories/tasks";
import type { TimelineListResult } from "@/repositories/timeline-events";

type ProjectTabsProps = {
  detail: ProjectDetail;
  tasks: TasksListResult;
  interactions: InteractionsListResult;
  chronology: TimelineListResult;
  tab: string;
  timelineCategory: string;
};

function tabHref(projectId: string, tab: string) {
  return `/projects/${projectId}?tab=${tab}`;
}

function relationshipLabel(relationship: NonNullable<ProjectDetail["relationship"]>) {
  const type = RELATIONSHIP_TYPE_LABELS[relationship.relationship_type] ?? relationship.relationship_type;
  const stage = RELATIONSHIP_PIPELINE_STAGE_LABELS[relationship.pipeline_stage] ?? relationship.pipeline_stage;
  return `${type} - ${stage}`;
}

export function ProjectTabs({ detail, tasks, interactions, chronology, tab, timelineCategory }: ProjectTabsProps) {
  const current = ["overview", "tasks", "interactions", "history"].includes(tab) ? tab : "overview";
  const project = detail.project;
  const historyHiddenFields = { tab: "history" };
  const newTaskHref = `/tasks/new?sourceType=project&sourceId=${project.id}&projectId=${project.id}&personId=${project.person_id ?? ""}&organizationId=${project.organization_id ?? ""}&relationshipId=${project.relationship_id ?? ""}`;
  const newInteractionHref = `/interactions/new?projectId=${project.id}&personId=${project.person_id ?? ""}&organizationId=${project.organization_id ?? ""}&relationshipId=${project.relationship_id ?? ""}`;

  return (
    <section className="card stack">
      <EntityTabs label="Onglets Projet">
        <Link className={current === "overview" ? "active" : ""} href={tabHref(project.id, "overview")}>Vue d’ensemble</Link>
        <Link className={current === "tasks" ? "active" : ""} href={tabHref(project.id, "tasks")}>Tâches</Link>
        <Link className={current === "interactions" ? "active" : ""} href={tabHref(project.id, "interactions")}>Échanges</Link>
        <Link className={current === "history" ? "active" : ""} href={tabHref(project.id, "history")}>Historique</Link>
      </EntityTabs>

      {current === "overview" ? (
        <div className="stack">
          {project.short_description ? <section className="stack"><h2>Point sur le projet</h2><TaskDescription text={project.short_description} /></section> : null}
          <div className="grid">
            <section className="stack">
              <h2>Informations du Projet</h2>
              <p><strong>Type</strong><br />{projectTypeLabel(project.project_type)}</p>
              <p><strong>Statut</strong><br />{projectStatusLabel(project.status)}</p>
              <p><strong>Étape</strong><br />{projectStageLabel(project.stage)}</p>
              <p><strong>Valeur estimée</strong><br />{formatMoney(project.estimated_value, project.currency)}</p>
              <p><strong>Date de clôture</strong><br />{formatDate(project.expected_close_at)}</p>
            </section>
            <section className="stack">
              <h2>Contacts</h2>
              <p><strong>Personne</strong><br />{detail.person ? <Link href={`/people/${detail.person.id}`}>{detail.person.display_name}</Link> : "-"}</p>
              <p><strong>Organisation</strong><br />{detail.organization ? <Link href={`/organizations/${detail.organization.id}`}>{detail.organization.name}</Link> : "-"}</p>
              <p><strong>Relation</strong><br />{detail.relationship ? <Link href={`/relationships/${detail.relationship.id}`}>{relationshipLabel(detail.relationship)}</Link> : "-"}</p>
            </section>
          </div>
          <section className="stack">
            <h2>Trois dernières tâches</h2>
            {tasks.tasks.slice(0, 3).length === 0 ? <p className="muted">Aucune tâche liée.</p> : tasks.tasks.slice(0, 3).map((task) => <TaskCard key={task.id} task={task} />)}
          </section>
          <section className="stack">
            <h2>Trois derniers échanges</h2>
            {interactions.interactions.slice(0, 3).length === 0 ? <p className="muted">Aucun échange lié.</p> : interactions.interactions.slice(0, 3).map((interaction) => <InteractionCard key={interaction.id} interaction={interaction} />)}
          </section>
        </div>
      ) : null}

      {current === "tasks" ? (
        <div className="stack">
          <div className="actions"><Link className="button link-button" href={newTaskHref}>Créer une tâche</Link></div>
          {tasks.tasks.length === 0 ? <p className="muted">Aucune tâche liée.</p> : tasks.tasks.map((task) => <TaskCard key={task.id} task={task} />)}
        </div>
      ) : null}

      {current === "interactions" ? (
        <div className="stack">
          <div className="actions"><Link className="button link-button" href={newInteractionHref}>Ajouter un échange</Link></div>
          {interactions.interactions.length === 0 ? <p className="muted">Aucun échange lié.</p> : interactions.interactions.map((interaction) => <InteractionCard key={interaction.id} interaction={interaction} />)}
        </div>
      ) : null}

      {current === "history" ? (
        <div className="stack">
          <div className="page-header">
            <h2>Historique</h2>
            <TimelineFilters category={normalizeTimelineCategory(timelineCategory)} hiddenFields={historyHiddenFields} />
          </div>
          <TimelineList result={chronology} basePath={`/projects/${project.id}`} category={timelineCategory} hiddenFields={historyHiddenFields} />
        </div>
      ) : null}
    </section>
  );
}
