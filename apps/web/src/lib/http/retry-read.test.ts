import { afterEach, describe, expect, it, vi } from "vitest";
import { retryRead } from "./retry-read";
afterEach(() => vi.useRealTimers());
describe("read-only retries", () => {
  it("recovers from a temporary gateway failure", async () => {
    vi.useFakeTimers();
    const transport = vi.fn().mockResolvedValueOnce(new Response("", {status:503})).mockResolvedValueOnce(new Response("ok"));
    const result = retryRead("https://example.test", {}, transport);
    await vi.runAllTimersAsync();
    expect((await result).status).toBe(200);
    expect(transport).toHaveBeenCalledTimes(2);
  });
  it("recovers from a transient fetch failure", async () => {
    vi.useFakeTimers();
    const transport = vi.fn().mockRejectedValueOnce(new TypeError("fetch failed")).mockResolvedValueOnce(new Response("ok"));
    const result = retryRead("https://example.test", {}, transport);
    await vi.runAllTimersAsync();
    expect((await result).status).toBe(200);
  });
  it("does not retry an authentication denial", async () => {
    const transport = vi.fn().mockResolvedValue(new Response("", {status:401}));
    expect((await retryRead("https://example.test", {}, transport)).status).toBe(401);
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it("never retries a send or another mutation", async () => {
    const transport = vi.fn();
    await expect(retryRead("https://example.test", {method:"POST"}, transport)).rejects.toThrow("METHOD_REJECTED");
    expect(transport).not.toHaveBeenCalled();
  });
});
