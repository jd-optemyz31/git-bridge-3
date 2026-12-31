import { describe, expect, test } from "bun:test";
import { resolveScheduledService } from "./blast-schedule.server";

const keywordThread = [{ direction: "inbound", text: "You're booked for Monday at 10am" }];
const plainThread = [{ direction: "inbound", text: "How much for a detail?" }];

describe("resolveScheduledService", () => {
  test("AI saying not booked overrides booking keywords", () => {
    expect(resolveScheduledService(false, keywordThread, "Positive")).toBe(false);
  });
  test("AI saying booked counts even without keywords", () => {
    expect(resolveScheduledService(true, plainThread, "Positive")).toBe(true);
  });
  test("only Positive replies can be scheduled", () => {
    expect(resolveScheduledService(true, keywordThread, "Neutral")).toBe(false);
  });
  test("falls back to keywords when AI gave no answer", () => {
    expect(resolveScheduledService(null, keywordThread, "Positive")).toBe(true);
    expect(resolveScheduledService(undefined, plainThread, "Positive")).toBe(false);
  });
});
