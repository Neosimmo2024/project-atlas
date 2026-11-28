import { describe, expect, it } from "vitest";
import { includeSelectedOption, taskPreview } from "./display";

describe("task presentation", () => {
  it("keeps a selected contact beyond the first page and does not duplicate an existing option", () => {
    const page = Array.from({length: 200}, (_, i) => ({id: String(i)}));
    expect(includeSelectedOption(page, {id: "500"})[0].id).toBe("500");
    expect(includeSelectedOption(page, {id: "5"})).toBe(page);
    expect(includeSelectedOption(page, null)).toBe(page);
  });
  it("shows the actual reply before quoted mail without changing the source", () => {
    const source = "Réponse reçue : STOP\n\n> Le 1 novembre, Renato a écrit :\n> ancien mail https://example.com";
    expect(taskPreview(source)).toBe("Réponse reçue : STOP");
    expect(source).toContain("ancien mail");
  });
  it("bounds long cards and keeps short ordinary descriptions", () => {
    expect(taskPreview("x".repeat(900))).toHaveLength(281);
    expect(taskPreview("Appeler demain")).toBe("Appeler demain");
  });
});
