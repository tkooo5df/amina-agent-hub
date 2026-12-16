import { describe, it, expect, vi } from 'vitest';
import {
  analyzeToolExecutionIssues,
  buildRecoveryFollowUpPrompt,
  isTerminalBlockerMessage,
  RESILIENT_EXECUTION_PROTOCOL,
  runWithSelfHealingRecovery,
  type AgentResultLike
} from '@/lib/ai/resilient-runner';

describe('Resilient Self-Healing Analyze -> Recover -> Retry Engine', () => {
  it('distinguishes recoverable failures from resolved tool retries and terminal blockers', () => {
    const recoveredInTurn = analyzeToolExecutionIssues(
      [
        {
          toolResults: [
            { toolName: 'browserInspectAndAct', output: { ok: false, error: 'Selector timeout' } }
          ]
        },
        {
          toolResults: [
            { toolName: 'browserInspectAndAct', output: { ok: true, screenshotUrl: 'https://img/1.jpg' } }
          ]
        }
      ],
      'Fixed and clicked the button cleanly.'
    );
    expect(recoveredInTurn.hasRecoverableFailure).toBe(false);
    expect(recoveredInTurn.unresolvedFailures).toHaveLength(0);

    const unresolved = analyzeToolExecutionIssues(
      [
        {
          toolResults: [
            { toolName: 'replyToSocialCommentInBrowser', output: { ok: false, error: 'Button obstructed by modal' } }
          ]
        }
      ],
      'Could not click yet'
    );
    expect(unresolved.hasRecoverableFailure).toBe(true);
    expect(unresolved.hasTerminalBlocker).toBe(false);
    expect(unresolved.unresolvedFailures[0].toolName).toBe('replyToSocialCommentInBrowser');

    const prompt = buildRecoveryFollowUpPrompt(unresolved, 2, 3);
    expect(prompt).toContain('SELF-HEALING RECOVERY ATTEMPT 2/3');
    expect(prompt).toContain('Button obstructed by modal');

    expect(isTerminalBlockerMessage('Blocked by Cloudflare Turnstile CAPTCHA')).toBe(true);
    expect(isTerminalBlockerMessage('Error', { blockedByProjectSettings: true })).toBe(true);
    expect(isTerminalBlockerMessage('Element index 14 not clickable')).toBe(false);
    expect(RESILIENT_EXECUTION_PROTOCOL).toContain('ANALYZE & DIAGNOSE FIRST');
  });

  it('automatically analyzes failed tool attempts, injects recovery prompt, and retries until success', async () => {
    const runAttempt = vi
      .fn<
        (arg: {
          modelId: string;
          attempt: number;
          recoveryInstruction?: string;
        }) => Promise<AgentResultLike>
      >()
      .mockResolvedValueOnce({
        text: 'Failed on first selector',
        steps: [
          {
            toolResults: [
              { toolName: 'browserInspectAndAct', output: { ok: false, error: 'Element not found' } }
            ]
          }
        ]
      })
      .mockResolvedValueOnce({
        text: 'Diagnosed DOM, scrolled and completed reply cleanly!',
        steps: [
          {
            toolResults: [
              { toolName: 'browserInspectAndAct', output: { ok: true, screenshotUrl: 'https://img/ok.jpg' } }
            ]
          }
        ]
      });

    const out = await runWithSelfHealingRecovery({
      models: ['gemini-3-flash-preview', 'gemini-3.1-flash-lite-preview'],
      maxRecoveryAttempts: 2,
      runModelAttempt: ({ modelId, attempt, recoveryInstruction }) =>
        runAttempt({ modelId, attempt, recoveryInstruction })
    });

    expect(out.attempts).toBe(2);
    expect(out.recovered).toBe(true);
    expect(out.recoveryNotes).toHaveLength(1);
    expect(out.result.text).toContain('completed reply cleanly');
    expect(runAttempt).toHaveBeenCalledTimes(2);
    expect(runAttempt.mock.calls[0][0].recoveryInstruction).toBeUndefined();
    expect(runAttempt.mock.calls[1][0].recoveryInstruction).toContain('Element not found');
  });

  it('does not loop blindly on terminal blockers like CAPTCHA or disabled project settings', async () => {
    const runAttempt = vi.fn().mockResolvedValue({
      text: 'Blocked by project settings.',
      steps: [
        {
          toolResults: [
            {
              toolName: 'openAllPlatformsForMonitoring',
              output: { ok: false, blockedByProjectSettings: true, error: 'Agent disabled for project' }
            }
          ]
        }
      ]
    });

    const out = await runWithSelfHealingRecovery({
      models: ['gemini-3-flash-preview'],
      maxRecoveryAttempts: 2,
      runModelAttempt: () => runAttempt()
    });

    expect(out.attempts).toBe(1);
    expect(out.recovered).toBe(false);
    expect(out.diagnosis.hasTerminalBlocker).toBe(true);
    expect(runAttempt).toHaveBeenCalledTimes(1);
  });

  it('falls back across Gemini model chain on 429 quota limits before recovering', async () => {
    const modelsTried: string[] = [];
    const runAttempt = vi.fn().mockImplementation(async ({ modelId }: { modelId: string }) => {
      modelsTried.push(modelId);
      if (modelId === 'gemini-3-flash-preview') {
        throw new Error('429 Resource Exhausted');
      }
      return {
        text: 'Completed via fallback model',
        steps: [{ toolResults: [{ toolName: 'getAllSystemData', output: { ok: true } }] }]
      };
    });

    const out = await runWithSelfHealingRecovery({
      models: ['gemini-3-flash-preview', 'gemini-3.1-flash-lite-preview'],
      maxRecoveryAttempts: 1,
      runModelAttempt: ({ modelId }) => runAttempt({ modelId })
    });

    expect(modelsTried).toEqual(['gemini-3-flash-preview', 'gemini-3.1-flash-lite-preview']);
    expect(out.modelUsed).toBe('gemini-3.1-flash-lite-preview');
    expect(out.attempts).toBe(1);
  });
});
