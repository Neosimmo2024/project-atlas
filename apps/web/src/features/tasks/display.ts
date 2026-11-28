/** Keep the stored text intact; only shorten its presentation. */
export function taskPreview(text: string | null | undefined, limit = 280) {
  if (!text?.trim()) return "Aucune description.";
  const firstMessage = text.split(/\n\s*>|\n(?:Le .+a écrit\s*:|On .+wrote\s*:)/i)[0].trim();
  const compact = (firstMessage || text).replace(/\s+/g, " ").trim();
  return compact.length > limit ? compact.slice(0, limit).trimEnd() + "…" : compact;
}

export function includeSelectedOption<T extends { id: string }>(options: T[], selected: T | null) {
  return selected && !options.some(option => option.id === selected.id) ? [selected, ...options] : options;
}
