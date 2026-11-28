/** Bounded retries for reads only. Mutations and mail sends are never retried here. */
export async function retryRead(url: string, init: RequestInit = {}, transport: typeof fetch = fetch) {
  if (!["GET", "HEAD"].includes((init.method ?? "GET").toUpperCase())) throw new Error("READ_RETRY_METHOD_REJECTED");
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await transport(url, { ...init, signal: init.signal ?? AbortSignal.timeout(15000) });
      if (attempt >= 2 || ![429, 500, 502, 503, 504, 520, 522, 524].includes(response.status)) return response;
      const seconds = Number(response.headers.get("retry-after"));
      await response.body?.cancel();
      await new Promise(resolve => setTimeout(resolve, Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, 3000) : 500 * (attempt + 1)));
    } catch (error) {
      if (!(error instanceof TypeError) || attempt >= 2 || init.signal?.aborted) throw error;
      await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
}
