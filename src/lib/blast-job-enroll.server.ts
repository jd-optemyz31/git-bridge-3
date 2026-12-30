// Blast Analyzer — workflow lookup and enrollment (workflow logs) stages. Server-only.

import { valueText } from "./blast-helpers.server";
import { highLevelRequest, type HlClient } from "./blast-highlevel.server";
import {
  ENROLL_PAGES_PER_STEP,
  STEP_BUDGET_MS,
  thirtyDayWindows,
  type BlastJobInput,
  type BlastJobState,
  type BlastLogEntry,
} from "./blast-job-shared.server";

function logContactId(log: any): string {
  return (
    valueText(log, ["contactId", "contact_id"]) ||
    valueText(log?.contact || {}, ["id", "_id"]) ||
    ""
  );
}
function logContactName(log: any): string {
  const c = log?.contact || {};
  const full = [c.firstName, c.lastName].filter(Boolean).join(" ").trim();
  return (
    valueText(log, ["contactName", "contact_name", "fullName", "name"]) ||
    c.name ||
    full ||
    c.email ||
    log?.email ||
    ""
  );
}

export async function resolveWorkflow(
  client: HlClient,
  token: string,
  input: BlastJobInput,
  state: BlastJobState,
  log: (l: BlastLogEntry["level"], m: string) => void,
) {
  log("info", `Looking up workflow "${input.workflowName}" in the CRM…`);
  const payload = await highLevelRequest(client, {
    method: "GET",
    endpointPath: "/workflows/",
    token,
    query: { locationId: client.locationId },
  });
  const workflows: any[] = Array.isArray(payload?.workflows) ? payload.workflows : [];
  log("info", `${workflows.length} workflow(s) found in this location.`);
  const needle = input.workflowName.trim().toLowerCase();
  const exact = workflows.filter(
    (w) =>
      String(w.id) === input.workflowName.trim() || String(w.name || "").toLowerCase() === needle,
  );
  const partial = workflows.filter((w) =>
    String(w.name || "")
      .toLowerCase()
      .includes(needle),
  );
  const matches = exact.length ? exact : partial;
  if (!matches.length) {
    throw new Error(
      `No workflow named "${input.workflowName}" was found. Check the spelling (names are matched case-insensitively).`,
    );
  }
  if (matches.length > 1) {
    throw new Error(
      `"${input.workflowName}" matches ${matches.length} workflows: ${matches
        .slice(0, 8)
        .map((w) => `"${w.name}"`)
        .join(", ")}. Enter the full exact name.`,
    );
  }
  const wf = matches[0];
  state.workflowId = String(wf.id);
  state.workflowName = String(wf.name || wf.id);
  state.windows = thirtyDayWindows(input.dateStart, input.dateEnd);
  state.windowIndex = 0;
  state.cursor = null;
  state.stage = "enroll";
  log("info", `Using workflow "${state.workflowName}" (${wf.status || "unknown status"}).`);
  const sixtyDaysAgo = Date.now() - 60 * 86_400_000;
  if (Date.parse(`${input.dateStart}T00:00:00.000Z`) < sixtyDaysAgo) {
    log(
      "warn",
      "The CRM only keeps workflow logs for the last 60 days. Contacts who entered before that will not be found.",
    );
  }
}

async function fetchWorkflowLogPage(
  client: HlClient,
  token: string,
  state: BlastJobState,
  window: { startDate: string; endDate: string },
) {
  const versions = state.logsVersion === "v3" ? ["v3"] : ["v4", "v3"];
  let lastError: any;
  for (const version of versions) {
    try {
      const payload = await highLevelRequest(client, {
        method: "GET",
        endpointPath: `/workflows/${state.workflowId}/logs`,
        token,
        apiVersion: version,
        query: {
          locationId: client.locationId,
          statuses: "added_to_workflow",
          startDate: window.startDate,
          endDate: window.endDate,
          limit: 100,
          ...(state.cursor
            ? {
                action: "next",
                referenceId: state.cursor.referenceId,
                referenceCreatedAt: state.cursor.referenceCreatedAt,
              }
            : {}),
        },
      });
      state.logsVersion = version;
      return payload;
    } catch (e: any) {
      lastError = e;
      if (![400, 401].includes(Number(e?.status))) throw e;
    }
  }
  throw lastError;
}

export async function collectEnrollments(
  client: HlClient,
  token: string,
  input: BlastJobInput,
  state: BlastJobState,
  log: (l: BlastLogEntry["level"], m: string) => void,
) {
  const startedAt = Date.now();
  const known = new Set(state.contacts.map((c) => c.id));
  for (let i = 0; i < ENROLL_PAGES_PER_STEP; i++) {
    if (i > 0 && Date.now() - startedAt > STEP_BUDGET_MS) return;
    const window = state.windows[state.windowIndex];
    if (!window) {
      state.stage =
        (input.replyTag || "").trim() && state.contacts.length ? "tagged" : "conversations";
      log(
        "info",
        `${state.contacts.length} unique contact(s) went through the workflow in this date range.`,
      );
      if (!state.contacts.length) {
        log(
          "warn",
          "No contacts entered this workflow in the selected dates. Check the date range and workflow name.",
        );
      }
      return;
    }
    let payload: any;
    try {
      payload = await fetchWorkflowLogPage(client, token, state, window);
    } catch (e: any) {
      // Keep the pages already collected in this step; the next step retries.
      if (Number(e?.status) === 429 && i > 0) {
        log("warn", "CRM rate limit hit — saving progress and pausing before the next page.");
        return;
      }
      throw e;
    }
    const logs: any[] = Array.isArray(payload?.logs) ? payload.logs : [];
    let added = 0;
    for (const entry of logs) {
      const id = logContactId(entry);
      if (!id || known.has(id)) continue;
      known.add(id);
      state.contacts.push({ id, name: logContactName(entry) });
      added++;
    }
    const next = payload?.nextCursor;
    if (next && next.referenceId && next.referenceCreatedAt) {
      state.cursor = {
        referenceId: String(next.referenceId),
        referenceCreatedAt: String(next.referenceCreatedAt),
      };
    } else {
      log(
        "info",
        `Window ${state.windowIndex + 1}/${state.windows.length} done (${window.startDate.slice(0, 10)} → ${window.endDate.slice(0, 10)}).`,
      );
      state.windowIndex += 1;
      state.cursor = null;
    }
    if (added)
      log("info", `+${added} contact(s) from workflow logs (total ${state.contacts.length}).`);
  }
}
