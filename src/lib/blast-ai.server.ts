// Blast Analyzer v2 — AI Classification + Deterministic Post-Validation.
// Server-only.

import { parseJsonMaybe, parseJsonObject, sanitizeApiDetail } from "./blast-helpers.server";
import type { ThreadTimelineMessage, VerifiedAppointment } from "./blast-attribution-types";
import {
  validateAndNormalizeAttribution,
  type ValidatedAttributionOutput,
} from "./blast-attribution-validator";
import {
  applyBlastClassificationGuards,
  buildContextualRulesCandidate,
  classifyConversationByRules,
} from "./blast-rules.server";
import {
  blastReplyJsonSchema,
  blastReplyRelaxedSystemPrompt,
  blastReplySystemPrompt,
  blastReplyUserContent,
} from "./blast-ai-prompt.server";

export type BlastAiConfig = {
  provider: "openai" | "openrouter";
  baseUrl: string;
  apiKey: string;
  model: string;
};

export function readAiConfig(): BlastAiConfig {
  const configuredBaseUrl = (
    process.env["OPENAI_BASE_URL"] ||
    process.env["OPENAI_API_BASE_URL"] ||
    process.env["AI_BASE_URL"] ||
    ""
  ).trim();
  const detectedProvider =
    configuredBaseUrl.includes("openrouter") || process.env["OPENROUTER_API_KEY"]
      ? "openrouter"
      : "openai";
  const provider = normalizeAiProvider(process.env["AI_PROVIDER"] || detectedProvider);
  const baseUrl = normalizeAiBaseUrl(
    configuredBaseUrl ||
      (provider === "openrouter" ? "https://openrouter.ai/api/v1" : "https://api.openai.com/v1"),
  );
  const apiKey = (
    provider === "openrouter"
      ? process.env["OPENROUTER_API_KEY"] || ""
      : process.env["OPENAI_API_KEY"] || ""
  ).trim();
  const configuredModel = provider === "openrouter" ? "anthropic/claude-haiku-5.5" : "gpt-4o-mini";
  const model = normalizeOpenAiModel(configuredModel, provider);
  return { provider, baseUrl, apiKey, model };
}

function normalizeAiProvider(provider: string): "openai" | "openrouter" {
  return String(provider || "openai")
    .trim()
    .toLowerCase() === "openrouter"
    ? "openrouter"
    : "openai";
}
function normalizeAiBaseUrl(value: string): string {
  return String(value || "")
    .trim()
    .replace(/\/$/, "");
}
function normalizeOpenAiModel(model: string, provider: "openai" | "openrouter"): string {
  const clean = String(model || "gpt-4o-mini").trim();
  if (provider === "openrouter") return clean.includes("/") ? clean : `openai/${clean}`;
  return clean.startsWith("openai/") ? clean.slice("openai/".length) : clean;
}

const blastClassificationLabels = new Set([
  "Positive",
  "Neutral",
  "Negative",
  "Opt-out",
  "Needs review",
]);
const blastClassificationAliases = new Map<string, string>([
  ["positive", "Positive"],
  ["interested", "Positive"],
  ["interest", "Positive"],
  ["neutral", "Neutral"],
  ["negative", "Negative"],
  ["not interested", "Negative"],
  ["low interest", "Negative"],
  ["opt-out", "Opt-out"],
  ["opt out", "Opt-out"],
  ["optout", "Opt-out"],
  ["unsubscribe", "Opt-out"],
  ["needs review", "Needs review"],
  ["review needed", "Needs review"],
  ["manual review", "Needs review"],
]);

export function normalizeBlastClassification(value: string): string | null {
  const label = String(value || "").trim();
  if (blastClassificationLabels.has(label)) return label;
  const normalized = label.toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  return blastClassificationAliases.get(normalized) || null;
}

export function normalizeServiceRelevance(value: string): string {
  const normalized = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
  const map = new Map<string, string>([
    ["promoted service", "Promoted service"],
    ["same service", "Promoted service"],
    ["different service", "Different service"],
    ["other service", "Different service"],
    ["unclear", "Unclear"],
    ["unknown", "Unclear"],
  ]);
  return map.get(normalized) || "Unclear";
}

export function hasValidAiClassification(parsed: any): boolean {
  if (!parsed || typeof parsed !== "object") return false;
  if (Boolean(normalizeBlastClassification((parsed as any).classification))) return true;
  for (const value of Object.values(parsed) as any[]) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      if (normalizeBlastClassification(value.classification)) return true;
    }
  }
  return false;
}

function flattenAiClassificationObject(obj: any): any {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return obj;
  if (obj.classification) return obj;
  for (const value of Object.values(obj) as any[]) {
    if (value && typeof value === "object" && !Array.isArray(value) && value.classification)
      return value;
  }
  return obj;
}

function extractChatCompletionText(payload: any): string {
  const message = payload?.choices?.[0]?.message || {};
  const content = message.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content))
    return content
      .map((i: any) => i.text || i.content || "")
      .filter(Boolean)
      .join("\n")
      .trim();
  return "";
}

function extractChatCompletionJson(payload: any): any {
  const message = payload?.choices?.[0]?.message || {};
  if (message.parsed && typeof message.parsed === "object")
    return flattenAiClassificationObject(message.parsed);
  if (message.refusal) return null;
  const content = message.content;
  if (content && typeof content === "object" && !Array.isArray(content))
    return flattenAiClassificationObject(content);
  const parsed = parseJsonObject(extractChatCompletionText(payload));
  return parsed ? flattenAiClassificationObject(parsed) : null;
}

function isOpenRouterParameterRoutingIssue(reason = ""): boolean {
  const clean = String(reason).toLowerCase();
  return (
    clean.includes("no endpoints found") ||
    clean.includes("requested parameters") ||
    clean.includes("provider routing")
  );
}

export function openAiFallbackReason(error: any, aiConfig: BlastAiConfig): string {
  const label = aiConfig.provider === "openrouter" ? "OpenRouter" : "OpenAI";
  if (error?.fallbackReason) return error.fallbackReason;
  if (
    error?.name === "TimeoutError" ||
    String(error?.message || "")
      .toLowerCase()
      .includes("timeout")
  )
    return `${label} request timed out.`;
  if (String(error?.message || "").includes("fetch failed"))
    return `${label} request could not reach the API.`;
  return `${label} classification did not complete.`;
}

async function requestAiClassification(
  aiConfig: BlastAiConfig,
  userPayloadOpts: Parameters<typeof blastReplyUserContent>[0],
): Promise<any> {
  const schema = blastReplyJsonSchema();
  const label = aiConfig.provider === "openrouter" ? "OpenRouter" : "OpenAI";
  const userContent = blastReplyUserContent(userPayloadOpts);

  if (aiConfig.provider === "openrouter") {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      authorization: `Bearer ${aiConfig.apiKey}`,
    };
    const referer = process.env["OPENROUTER_SITE_URL"] || process.env["APP_URL"] || "";
    const appName = process.env["OPENROUTER_APP_NAME"] || "Lead Hero Health Check Tool";
    if (referer) headers["HTTP-Referer"] = referer;
    if (appName) {
      headers["X-Title"] = appName;
      headers["X-OpenRouter-Title"] = appName;
    }

    const requestOpenRouter = async (body: any) => {
      const response = await fetch(`${aiConfig.baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) {
        const errorText = await response.text();
        const parsed = parseJsonObject(errorText);
        const detail = sanitizeApiDetail(parsed?.error?.message || errorText);
        const error: any = new Error(`${label} classification failed with ${response.status}`);
        error.fallbackReason = `${label} request failed (${response.status}).${detail ? ` ${detail}` : ""}`;
        throw error;
      }
      return extractChatCompletionJson(parseJsonMaybe(await response.text()));
    };

    try {
      const strictParsed = await requestOpenRouter({
        model: aiConfig.model,
        messages: [
          { role: "system", content: blastReplySystemPrompt() },
          { role: "user", content: userContent },
        ],
        response_format: {
          type: "json_schema",
          json_schema: { name: "blast_attribution_v2", strict: true, schema },
        },
        provider: { require_parameters: true },
        temperature: 0,
        max_tokens: 2200,
      });
      if (hasValidAiClassification(strictParsed)) return strictParsed;
    } catch (error) {
      if (!isOpenRouterParameterRoutingIssue(openAiFallbackReason(error, aiConfig))) throw error;
    }

    const relaxedParsed = await requestOpenRouter({
      model: aiConfig.model,
      messages: [
        { role: "system", content: blastReplyRelaxedSystemPrompt() },
        { role: "user", content: userContent },
      ],
      response_format: { type: "json_object" },
      temperature: 0,
      max_tokens: 2200,
    });
    if (hasValidAiClassification(relaxedParsed)) return relaxedParsed;

    try {
      const plainParsed = await requestOpenRouter({
        model: aiConfig.model,
        messages: [
          { role: "system", content: blastReplyRelaxedSystemPrompt() },
          { role: "user", content: userContent },
        ],
        temperature: 0,
        max_tokens: 2200,
      });
      if (hasValidAiClassification(plainParsed)) return plainParsed;
    } catch {
      // ignore
    }

    const error: any = new Error(`${label} returned an invalid classification response.`);
    error.fallbackReason = `${label} returned an invalid classification response.`;
    throw error;
  }

  const response = await fetch(`${aiConfig.baseUrl}/responses`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${aiConfig.apiKey}` },
    body: JSON.stringify({
      model: aiConfig.model,
      input: [
        { role: "system", content: blastReplySystemPrompt() },
        { role: "user", content: userContent },
      ],
      text: {
        format: { type: "json_schema", name: "blast_attribution_v2", strict: true, schema },
      },
      max_output_tokens: 2200,
    }),
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) {
    const error: any = new Error(`${label} classification failed with ${response.status}`);
    error.fallbackReason = `${label} request failed with status ${response.status}.`;
    throw error;
  }
  const data = await response.json();
  const text =
    typeof data?.output_text === "string"
      ? data.output_text
      : (data?.output || [])
          .flatMap((item: any) => item.content || [])
          .map((c: any) => c.text || "")
          .join("\n")
          .trim();
  return parseJsonObject(text);
}

/**
 * Full v2 analyzer: evaluates pre-blast + matched blast + post-blast timeline with AI
 * (or contextual rules fallback) and enforces deterministic post-classification invariants.
 */
export async function classifyBlastReplyWithAi({
  phrase,
  promotedOffer,
  blastSentDate = "",
  preBlast = [],
  matchedBlast,
  postBlast,
  thread = [],
  verifiedAppointments = [],
  historyIncomplete = false,
  historyWarning = "",
  dndStatus = { isDnd: false, channel: "SMS", source: "none" },
  aiConfig,
  customAiCaller,
}: {
  phrase: string;
  promotedOffer: string;
  blastSentDate?: string;
  preBlast?: ThreadTimelineMessage[];
  matchedBlast?: ThreadTimelineMessage | undefined;
  postBlast?: ThreadTimelineMessage[];
  /** Legacy compatibility: if postBlast is omitted, thread (excluding outbound anchor) is used */
  thread?: ThreadTimelineMessage[];
  verifiedAppointments?: VerifiedAppointment[];
  historyIncomplete?: boolean;
  historyWarning?: string;
  dndStatus?: { isDnd: boolean; channel: string; source: string };
  aiConfig: BlastAiConfig;
  /** Optional injectable mock caller for deterministic testing */
  customAiCaller?: (payload: any) => Promise<any>;
}): Promise<ValidatedAttributionOutput & { confidence: number }> {
  const effectivePostBlast =
    postBlast ??
    (thread.length > 0 && String(thread[0]?.direction).toLowerCase() === "outbound"
      ? thread.slice(1)
      : thread);
  const effectiveMatchedBlast: ThreadTimelineMessage | undefined =
    matchedBlast ??
    (thread.length > 0 && String(thread[0]?.direction).toLowerCase() === "outbound"
      ? thread[0]
      : promotedOffer
        ? { direction: "outbound", time: blastSentDate, channel: "SMS", text: promotedOffer }
        : undefined);

  const ruleResult = classifyConversationByRules(effectivePostBlast);
  const rulesCandidate = buildContextualRulesCandidate({
    preBlast,
    matchedBlast: effectiveMatchedBlast,
    postBlast: effectivePostBlast,
    analysisMethod: aiConfig.apiKey || customAiCaller ? "Rules fallback" : "Rules",
    analysisNote: aiConfig.apiKey || customAiCaller ? "" : "AI API key is not configured.",
  });

  if (dndStatus.isDnd) {
    // Even if contact is now DND, check scheduling & attribution independently (Section 2)
    const validated = validateAndNormalizeAttribution({
      candidate: {
        ...rulesCandidate,
        classification: "Opt-out",
        summary: "CRM marks this contact as Do Not Disturb for the blast channel.",
        evidence: `CRM reports Do Not Disturb for ${dndStatus.channel}.`,
        replyConfidence: 0.99,
        analysisMethod: "CRM DND",
        analysisNote: "",
      },
      preBlast,
      matchedBlast: effectiveMatchedBlast,
      postBlast: effectivePostBlast,
      verifiedAppointments,
      historyIncomplete,
      historyWarning,
      isRulesFallback: true,
    });
    return { ...validated, classification: "Opt-out", confidence: validated.replyConfidence };
  }

  if (!aiConfig.apiKey && !customAiCaller) {
    const validated = validateAndNormalizeAttribution({
      candidate: rulesCandidate,
      preBlast,
      matchedBlast: effectiveMatchedBlast,
      postBlast: effectivePostBlast,
      verifiedAppointments,
      historyIncomplete,
      historyWarning,
      isRulesFallback: true,
    });
    return { ...validated, confidence: validated.replyConfidence };
  }

  try {
    const payloadOpts = {
      phrase,
      promotedOffer,
      blastSentDate: blastSentDate || effectiveMatchedBlast?.time || "",
      preBlast,
      postBlast: effectivePostBlast,
      verifiedAppointments,
      historyIncomplete,
      historyWarning,
    };
    const parsed = customAiCaller
      ? await customAiCaller(payloadOpts)
      : await requestAiClassification(aiConfig, payloadOpts);

    const rawCls = normalizeBlastClassification(parsed?.classification);
    if (!rawCls) {
      const error: any = new Error("AI returned an invalid classification response.");
      error.fallbackReason = "AI returned an invalid classification response.";
      throw error;
    }
    const serviceRelevance = normalizeServiceRelevance(parsed?.serviceRelevance);
    const guardedCls = applyBlastClassificationGuards({
      classification: rawCls,
      serviceRelevance,
      ruleResult,
    });

    const validated = validateAndNormalizeAttribution({
      candidate: {
        classification: guardedCls,
        replySubcategory: String(parsed?.replySubcategory || ""),
        serviceRelevance,
        relevanceReason: sanitizeApiDetail(parsed?.relevanceReason || ""),
        summary: sanitizeApiDetail(parsed?.summary || ""),
        evidence: sanitizeApiDetail(parsed?.evidence || rulesCandidate.evidence || ""),
        schedulingStatus: parsed?.schedulingStatus,
        serviceRequested: sanitizeApiDetail(parsed?.serviceRequested || ""),
        serviceType: parsed?.serviceType,
        appointmentDate: String(parsed?.appointmentDate || "").trim(),
        blastAttribution: parsed?.blastAttribution,
        promotionAppliedToExistingBooking: Boolean(parsed?.promotionAppliedToExistingBooking),
        jobValue: parsed?.jobValue ?? null,
        jobValueStatus: String(parsed?.jobValueStatus || ""),
        replyConfidence: parsed?.replyConfidence,
        bookingConfidence: parsed?.bookingConfidence,
        attributionConfidence: parsed?.attributionConfidence,
        preBlastContext: sanitizeApiDetail(parsed?.preBlastContext || ""),
        postBlastSummary: sanitizeApiDetail(parsed?.postBlastSummary || parsed?.summary || ""),
        bookingEvidence: sanitizeApiDetail(parsed?.bookingEvidence || ""),
        attributionEvidence: sanitizeApiDetail(parsed?.attributionEvidence || ""),
        exclusionReason: sanitizeApiDetail(parsed?.exclusionReason || ""),
        manualReviewReason: sanitizeApiDetail(parsed?.manualReviewReason || ""),
        individualBookings: Array.isArray(parsed?.individualBookings)
          ? parsed.individualBookings
          : undefined,
        analysisMethod: guardedCls !== rawCls ? "AI + validation" : "AI",
        analysisNote:
          guardedCls !== rawCls ? `Reply sentiment adjusted from ${rawCls} by policy guard.` : "",
      },
      preBlast,
      matchedBlast: effectiveMatchedBlast,
      postBlast: effectivePostBlast,
      verifiedAppointments,
      historyIncomplete,
      historyWarning,
      isRulesFallback: false,
    });
    return { ...validated, confidence: validated.replyConfidence };
  } catch (error) {
    const validated = validateAndNormalizeAttribution({
      candidate: {
        ...rulesCandidate,
        analysisMethod: "Rules fallback",
        analysisNote: openAiFallbackReason(error, aiConfig),
      },
      preBlast,
      matchedBlast: effectiveMatchedBlast,
      postBlast: effectivePostBlast,
      verifiedAppointments,
      historyIncomplete,
      historyWarning,
      isRulesFallback: true,
    });
    return { ...validated, confidence: validated.replyConfidence };
  }
}
