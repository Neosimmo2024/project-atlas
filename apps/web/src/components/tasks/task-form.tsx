"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { atlasDateTimeInputToIso, toAtlasDateTimeInput } from "@/lib/date-time";
import { TASK_PRIORITY_OPTIONS, TASK_STATUS_OPTIONS } from "@/features/tasks/options";
import { projectMatchesTaskContext } from "@/features/tasks/project-options";
import { RELATIONSHIP_PIPELINE_STAGE_LABELS, RELATIONSHIP_TYPE_LABELS } from "@/features/relationships/options";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Interaction, Organization, Person, Task, TaskSourceType } from "@/types/domain";
import type { TaskProjectOption, TaskRelationshipOption } from "@/repositories/tasks";

type FieldError = { field: string; message: string };

type TaskFormProps = {
  mode: "create" | "edit";
  task?: Task;
  defaults?: Partial<Pick<Task, "person_id" | "organization_id" | "relationship_id" | "interaction_id" | "project_id" | "source_type" | "source_id" | "due_at" | "priority">>;
  peopleOptions: Pick<Person, "id" | "display_name">[];
  organizationOptions: Pick<Organization, "id" | "name">[];
  relationshipOptions: TaskRelationshipOption[];
  interactionOptions: Pick<Interaction, "id" | "title">[];
  projectOptions?: TaskProjectOption[];
};

function valueOrEmpty(value: string | number | Record<string, unknown> | null | undefined) {
  if (typeof value === "object" && value !== null) return JSON.stringify(value, null, 2);
  return value ?? "";
}

function defaultValue(task: Task | undefined, defaults: TaskFormProps["defaults"], key: keyof NonNullable<TaskFormProps["defaults"]>) {
  return task?.[key] ?? defaults?.[key] ?? "";
}

function relationshipLabel(relationship: TaskRelationshipOption) {
  const type = RELATIONSHIP_TYPE_LABELS[relationship.relationship_type] ?? relationship.relationship_type;
  const stage = RELATIONSHIP_PIPELINE_STAGE_LABELS[relationship.pipeline_stage] ?? relationship.pipeline_stage;
  return `${type} - ${stage}`;
}

function formToPayload(form: HTMLFormElement, originalDueAt?: string | null) {
  const data = new FormData(form);
  const sourceType = String(data.get("source_type") ?? "") as TaskSourceType | "";
  return {
    title: String(data.get("title") ?? ""),
    description: String(data.get("description") ?? ""),
    status: String(data.get("status") ?? "todo"),
    priority: String(data.get("priority") ?? "normal"),
    due_at: atlasDateTimeInputToIso(String(data.get("due_at") ?? ""), originalDueAt),
    assigned_to: String(data.get("assigned_to") ?? ""),
    person_id: String(data.get("person_id") ?? ""),
    organization_id: String(data.get("organization_id") ?? ""),
    relationship_id: String(data.get("relationship_id") ?? ""),
    interaction_id: String(data.get("interaction_id") ?? ""),
    project_id: String(data.get("project_id") ?? ""),
    source_type: sourceType || null,
    source_id: String(data.get("source_id") ?? ""),
    reason: String(data.get("reason") ?? ""),
    metadata: String(data.get("metadata") ?? "")
  };
}

function sourceTypeValue(task: Task | undefined, defaults: TaskFormProps["defaults"]) {
  if (task?.source_type) return task.source_type;
  return defaults?.source_id ? defaults.source_type ?? "" : "";
}

export function TaskForm({ mode, task, defaults, peopleOptions, organizationOptions, relationshipOptions, interactionOptions, projectOptions = [] }: TaskFormProps) {
  const router = useRouter();
  const [personId, setPersonId] = useState(defaultValue(task, defaults, "person_id") as string);
  const [organizationId, setOrganizationId] = useState(defaultValue(task, defaults, "organization_id") as string);
  const [relationshipId, setRelationshipId] = useState(defaultValue(task, defaults, "relationship_id") as string);
  const [projectId, setProjectId] = useState(defaultValue(task, defaults, "project_id") as string);
  const [fieldErrors, setFieldErrors] = useState<FieldError[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const endpoint = mode === "create" ? "/api/tasks" : `/api/tasks/${task?.id}`;
  const errorsByField = fieldErrors.reduce<Record<string, string>>((acc, item) => {
    acc[item.field] = item.message;
    return acc;
  }, {});

  function FieldError({ name }: { name: string }) {
    const message = errorsByField[name];
    return message ? <span className="field-error">{message}</span> : null;
  }

  const filteredProjectOptions = useMemo(() => {
    const hasContext = Boolean(personId || organizationId || relationshipId);
    if (!hasContext) return projectOptions.filter(project => project.id === projectId);
    const relationshipsById = new Map(relationshipOptions.map((relationship) => [relationship.id, relationship]));
    return projectOptions.filter((project) =>
      project.id === projectId || projectMatchesTaskContext(project, relationshipsById, { personId, organizationId, relationshipId })
    );
  }, [organizationId, personId, projectId, projectOptions, relationshipId, relationshipOptions]);

  const selectedProjectAvailable = !projectId || filteredProjectOptions.some((project) => project.id === projectId);
  const projectHelp = personId || organizationId || relationshipId
    ? filteredProjectOptions.length === 0
      ? "Aucun projet actif associé au contexte sélectionné."
      : mode === "edit"
        ? "Ce champ modifie l'association projet affichée dans le bloc Contexte."
        : "Projets actifs associés au contexte sélectionné."
    : "Sélectionnez d'abord une personne, une organisation ou une relation pour afficher les projets associés.";

  async function readResponseBody(response: Response) {
    const text = await response.text();
    if (!text) return {};

    try {
      return JSON.parse(text);
    } catch {
      return { error: text };
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError(null);
    setFieldErrors([]);

    try {
      const response = await fetch(endpoint, {
        method: mode === "create" ? "POST" : "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(formToPayload(event.currentTarget, task?.due_at ?? defaults?.due_at))
      });
      const result = await readResponseBody(response);

      if (!response.ok) {
        setFieldErrors(result.fields ?? []);
        setError(result.error ?? "Impossible d'enregistrer la tâche.");
        return;
      }

      router.push(`/tasks/${result.data.id}`);
      router.refresh();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Erreur réseau pendant l'enregistrement de la tâche.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form className="form task-form" onSubmit={submit}>
      {error ? <p className="error" role="alert" aria-live="assertive">{error}</p> : null}

      <div className="form-grid">
        <label>Titre<Input name="title" required defaultValue={task?.title ?? ""} /><FieldError name="title" /></label>
        <label>
          Statut
          <select className="input" name="status" defaultValue={task?.status ?? "todo"}>
            {TASK_STATUS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
          <FieldError name="status" />
        </label>
        <label>
          Priorité
          <select className="input" name="priority" defaultValue={task?.priority ?? "normal"}>
            {TASK_PRIORITY_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
          <FieldError name="priority" />
        </label>
        <label>Échéance<Input name="due_at" type="datetime-local" aria-describedby="task-due-at-help" defaultValue={toAtlasDateTimeInput(task?.due_at ?? defaults?.due_at)} /><span id="task-due-at-help" className="field-help">Heure de Paris (été/hiver).</span><FieldError name="due_at" /></label>
      </div>
      <input type="hidden" name="assigned_to" value={valueOrEmpty(task?.assigned_to) as string} />

      <label>Description<textarea className="input textarea" name="description" defaultValue={valueOrEmpty(task?.description) as string} /><FieldError name="description" /></label>

      <div className="form-grid">
        <label>
          Personne
          <select className="input" name="person_id" value={personId} onChange={(event) => {
            setPersonId(event.target.value);
            setProjectId("");
          }}>
            <option value="">Aucune personne</option>
            {personId && !peopleOptions.some(option => option.id === personId) ? <option value={personId}>Personne associée (hors liste)</option> : null}
            {peopleOptions.map((person) => <option key={person.id} value={person.id}>{person.display_name}</option>)}
          </select>
          <FieldError name="person_id" />
        </label>
        <label>
          Organisation
          <select className="input" name="organization_id" value={organizationId} onChange={(event) => {
            setOrganizationId(event.target.value);
            setProjectId("");
          }}>
            <option value="">Aucune organisation</option>
            {organizationId && !organizationOptions.some(option => option.id === organizationId) ? <option value={organizationId}>Organisation associée (hors liste)</option> : null}
            {organizationOptions.map((organization) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}
          </select>
          <FieldError name="organization_id" />
        </label>
        <label>
          Relation
          <select className="input" name="relationship_id" value={relationshipId} onChange={(event) => {
            setRelationshipId(event.target.value);
            setProjectId("");
          }}>
            <option value="">Aucune relation</option>
            {relationshipId && !relationshipOptions.some(option => option.id === relationshipId) ? <option value={relationshipId}>Relation associée (hors liste)</option> : null}
            {relationshipOptions.map((relationship) => <option key={relationship.id} value={relationship.id}>{relationshipLabel(relationship)}</option>)}
          </select>
          <FieldError name="relationship_id" />
        </label>
        <label>
          Échange
          <select className="input" name="interaction_id" defaultValue={defaultValue(task, defaults, "interaction_id")}>
            <option value="">Aucun échange</option>
            {defaultValue(task, defaults, "interaction_id") && !interactionOptions.some(option => option.id === defaultValue(task, defaults, "interaction_id")) ? <option value={String(defaultValue(task, defaults, "interaction_id"))}>Échange associé (hors liste)</option> : null}
            {interactionOptions.map((interaction) => <option key={interaction.id} value={interaction.id}>{interaction.title}</option>)}
          </select>
          <FieldError name="interaction_id" />
        </label>
        <label>
          {mode === "edit" ? "Modifier le projet associé" : "Projet"}
          <select className="input" name="project_id" value={projectId} onChange={(event) => setProjectId(event.target.value)}>
            <option value="">Aucun projet</option>
            {!selectedProjectAvailable ? <option value={projectId}>Projet associé (hors liste)</option> : null}
            {filteredProjectOptions.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}
          </select>
          <span className="field-help">{projectHelp}</span>
          <FieldError name="project_id" />
        </label>
      </div>

      <label>Raison<Input name="reason" defaultValue={valueOrEmpty(task?.reason) as string} /><FieldError name="reason" /></label>
      <input type="hidden" name="source_type" value={sourceTypeValue(task, defaults)} />
      <input type="hidden" name="source_id" value={defaultValue(task, defaults, "source_id")} />
      <input type="hidden" name="metadata" value={valueOrEmpty(task?.metadata) as string} />
      <FieldError name="source_type" />
      <FieldError name="source_id" />
      <FieldError name="metadata" />

      {fieldErrors.length > 0 ? (
        <ul className="error-list">
          {fieldErrors.map((item) => <li key={`${item.field}-${item.message}`}>{item.message}</li>)}
        </ul>
      ) : null}
      <div className="actions">
        <Button type="submit" disabled={loading}>{loading ? "Enregistrement..." : "Enregistrer"}</Button>
      </div>
    </form>
  );
}
