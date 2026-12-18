export const RESILIENT_EXECUTION_PROTOCOL = `
PERSEVERANCE & SELF-HEALING EXECUTION PROTOCOL (MANDATORY ON EVERY TASK):
- Execute every request thoroughly, accurately, and cleanly with verified proof.
- NEVER quit or give up on the first obstacle (missing selector, obstructed button, stale page, tab mismatch, transient API error, or unexpanded section)!
- When ANY step or tool returns ok: false, incomplete state, or unexpected UI:
  1. ANALYZE & DIAGNOSE FIRST: Inspect what actually happened — call browserInspectAndAct(mode: "inspect", scanFullPage: true, includeScreenshot: true, query: "..."), browserTabsAndNavigate(action: "list" | "diagnostics"), getPublisherStatus, checkPublisherAuth, or getProjectKnowledge.
  2. ADAPT STRATEGY & RECOVER:
     * Element/button not visible -> scroll_to, expand menus, scanFullPage: true, search with query keyword, or check open iframes/tabs.
     * Click intercepted/ignored -> pass force: true, use exact x/y coordinates from inspect, try parent clickable wrapper, or dismiss modal overlays (Escape / Close button).
     * Page half-loaded or stale -> wait 2000ms, reload tab, or re-navigate to the canonical URL.
     * Wrong project/workspace or selector mismatch -> verify workspaceId via getPublisherWorkspaces, switch cleanly, and retry.
  3. RETRY UNTIL VERIFIED SUCCESS: Execute the corrected plan step-by-step and confirm the final outcome visually on screenshot or verified tool output before replying!
- HARD STOP RULES (DO NOT BYPASS): If genuinely blocked by a login wall, 2FA prompt, CAPTCHA ("verify you are human"), missing API key, or disabled project agent permission (blockedByProjectSettings), NEVER attempt to bypass security/CAPTCHA and NEVER guess outcomes — attach screenshot + exact diagnosis and inform Boss Amine directly.
`;

export interface ToolFailureDetail {
  toolName: string;
  error: string;
  terminal: boolean;
}

export interface ExecutionDiagnosis {
  hasRecoverableFailure: boolean;
  hasTerminalBlocker: boolean;
  emptyResponse: boolean;
  unresolvedFailures: ToolFailureDetail[];
  terminalBlockers: ToolFailureDetail[];
}

export interface StepLike {
  toolCalls?: Array<{ toolName: string }>;
  toolResults?: Array<{ toolName: string; output?: unknown }>;
}

export interface AgentResultLike {
  text?: string;
  steps?: StepLike[];
  totalUsage?: { inputTokens?: number; outputTokens?: number };
}

const TERMINAL_ERROR_PATTERNS = [
  /captcha/i,
  /verify you are human/i,
  /cloudflare turnstile/i,
  /\b2fa\b/i,
  /two[- ]factor/i,
  /login required/i,
  /not logged in/i,
  /session expired/i,
  /blockedByProjectSettings/i,
  /Project scope violation/i,
  /removed\/disabled for project/i,
  /GEMINI_API_KEY is missing/i,
  /unauthorized/i,
  /Could not reach the publisher server/i,
  /External Publisher app points to localhost/i,
  /local PC or FBLIVE tunnel is offline/i
];

export function isTerminalBlockerMessage(msg: string, output?: Record<string, unknown>): boolean {
  if (output?.blockedByProjectSettings === true) return true;
  if (output?.needsClarification === true) return true;
  if (output?.requiresLogin === true || output?.captchaDetected === true) return true;
  return TERMINAL_ERROR_PATTERNS.some((re) => re.test(msg));
}

export function analyzeToolExecutionIssues(
  steps: StepLike[] | undefined,
  text: string | undefined
): ExecutionDiagnosis {
  const failureByTool = new Map<string, ToolFailureDetail>();
  const resolvedTools = new Set<string>();
  const terminalBlockers: ToolFailureDetail[] = [];

  for (const step of steps || []) {
    for (const tr of step.toolResults || []) {
      const out =
        tr.output && typeof tr.output === 'object'
          ? (tr.output as Record<string, unknown>)
          : undefined;
      if (!out) continue;

      if (out.ok === true) {
        resolvedTools.add(tr.toolName);
        failureByTool.delete(tr.toolName);
        continue;
      }

      if (out.ok === false || (out.verifiedSuccess === false && out.stillRunning !== true)) {
        const rawErr =
          typeof out.error === 'string' && out.error.trim()
            ? out.error.trim()
            : typeof out.message === 'string' && out.message.trim()
              ? out.message.trim()
              : `${tr.toolName} returned ok=false`;
        const terminal = isTerminalBlockerMessage(rawErr, out);
        const detail: ToolFailureDetail = {
          toolName: tr.toolName,
          error: rawErr.slice(0, 320),
          terminal
        };
        if (terminal) {
          terminalBlockers.push(detail);
        } else {
          failureByTool.set(tr.toolName, detail);
        }
      }
    }
  }

  const unresolvedFailures = Array.from(failureByTool.values());
  const emptyResponse = !String(text || '').trim() && (steps?.length || 0) === 0;

  return {
    hasRecoverableFailure: unresolvedFailures.length > 0 && terminalBlockers.length === 0,
    hasTerminalBlocker: terminalBlockers.length > 0,
    emptyResponse,
    unresolvedFailures,
    terminalBlockers
  };
}

export function buildRecoveryFollowUpPrompt(
  diagnosis: ExecutionDiagnosis,
  attemptNumber: number,
  maxAttempts: number
): string {
  const issuesList = diagnosis.unresolvedFailures
    .map((f, i) => `${i + 1}. Tool "${f.toolName}" failed: ${f.error}`)
    .join('\n');

  return `[SELF-HEALING RECOVERY ATTEMPT ${attemptNumber}/${maxAttempts}]
The previous attempt did not finish cleanly because of the following issue(s):
${issuesList || '- The response was empty or did not verify completion.'}

NOW DO THIS STEP-BY-STEP BEFORE ANSWERING:
1. Analyze WHY those tool call(s) failed using diagnostics/inspection (e.g. browserInspectAndAct scanFullPage:true, browserTabsAndNavigate list/diagnostics, getPublisherStatus, or checkPublisherAuth).
2. Try a DIFFERENT, smarter recovery action (alternate selector/query, scroll_to, force:true click, switching tab, waiting & reloading, or adjusting parameters).
3. Verify the task actually succeeded with real proof/screenshot before concluding. If a genuine Login/2FA/CAPTCHA or missing service key blocks completion, explain clearly with the screenshot.`;
}

export async function runWithSelfHealingRecovery<T extends AgentResultLike>(params: {
  models: readonly string[];
  maxRecoveryAttempts?: number;
  runModelAttempt: (input: {
    modelId: string;
    attempt: number;
    recoveryInstruction?: string;
    previousResult?: T;
  }) => Promise<T>;
  onModelUsage?: (info: {
    modelId: string;
    status: 'ok' | 'rate_limited' | 'error';
    latencyMs: number;
    usage?: { inputTokens?: number; outputTokens?: number };
  }) => void;
}): Promise<{
  result: T;
  modelUsed: string;
  attempts: number;
  recovered: boolean;
  recoveryNotes: string[];
  diagnosis: ExecutionDiagnosis;
}> {
  const maxAttempts = Math.max(1, 1 + (params.maxRecoveryAttempts ?? 2));
  let recoveryInstruction: string | undefined;
  let lastResult: T | undefined;
  let lastModelUsed = params.models[0] || 'gemini-3-flash-preview';
  let lastDiagnosis: ExecutionDiagnosis = {
    hasRecoverableFailure: false,
    hasTerminalBlocker: false,
    emptyResponse: false,
    unresolvedFailures: [],
    terminalBlockers: []
  };
  const recoveryNotes: string[] = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let attemptResult: T | undefined;
    let attemptModel = params.models[0] || lastModelUsed;
    let lastModelErr: unknown;

    for (const modelId of params.models) {
      const t0 = Date.now();
      try {
        attemptResult = await params.runModelAttempt({
          modelId,
          attempt,
          recoveryInstruction,
          previousResult: lastResult
        });
        attemptModel = modelId;
        lastModelUsed = modelId;
        params.onModelUsage?.({
          modelId,
          status: 'ok',
          latencyMs: Date.now() - t0,
          usage: attemptResult.totalUsage
        });
        break;
      } catch (err) {
        lastModelErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        params.onModelUsage?.({
          modelId,
          status: /429|quota/i.test(msg) ? 'rate_limited' : 'error',
          latencyMs: Date.now() - t0
        });
      }
    }

    if (!attemptResult) {
      if (lastResult) {
        return {
          result: lastResult,
          modelUsed: lastModelUsed,
          attempts: attempt - 1,
          recovered: false,
          recoveryNotes,
          diagnosis: lastDiagnosis
        };
      }
      throw lastModelErr || new Error('All models failed during resilient execution');
    }

    lastResult = attemptResult;
    lastDiagnosis = analyzeToolExecutionIssues(attemptResult.steps, attemptResult.text);

    if (
      lastDiagnosis.hasTerminalBlocker ||
      (!lastDiagnosis.hasRecoverableFailure && !lastDiagnosis.emptyResponse)
    ) {
      return {
        result: attemptResult,
        modelUsed: attemptModel,
        attempts: attempt,
        recovered: attempt > 1 && !lastDiagnosis.hasRecoverableFailure,
        recoveryNotes,
        diagnosis: lastDiagnosis
      };
    }

    if (attempt < maxAttempts) {
      const summary = lastDiagnosis.unresolvedFailures
        .map((f) => `${f.toolName}: ${f.error}`)
        .join(' | ');
      recoveryNotes.push(
        `Attempt ${attempt}: diagnosed recoverable issue(s) [${summary || 'empty output'}] -> retrying with recovery analysis.`
      );
      recoveryInstruction = buildRecoveryFollowUpPrompt(
        lastDiagnosis,
        attempt + 1,
        maxAttempts
      );
    }
  }

  return {
    result: lastResult as T,
    modelUsed: lastModelUsed,
    attempts: maxAttempts,
    recovered: false,
    recoveryNotes,
    diagnosis: lastDiagnosis
  };
}
