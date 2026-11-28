export function operationError(error: unknown) {
  const record = error && typeof error === "object" ? error as {code?: unknown; message?: unknown; name?: unknown} : {};
  const code = typeof record.code === "string" && /^[A-Z0-9_]{2,80}$/.test(record.code) ? record.code : undefined;
  const messageCode = typeof record.message === "string" && /^[A-Z][A-Z0-9_]{2,100}$/.test(record.message) ? record.message : undefined;
  return { code: code ?? messageCode ?? "DEPENDENCY_FAILED", kind: error instanceof Error ? error.name : "ProviderError" };
}
