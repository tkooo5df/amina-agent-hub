import { describe, it, expect } from 'vitest';
import { createDeliverableToolSet } from '@/lib/ai/deliverable-tools';
import { ADMIN_VOICE_INSTRUCTIONS } from '@/lib/ai/admin-voice';
import { PUBLISHER_AGENT_INSTRUCTIONS } from '@/lib/ai/publisher-agent';

describe('Flexible Deliverable Output & Collaborative Planning Instructions', () => {
  it('supports text, image, and document deliverables with explicit replyMode control', async () => {
    const tools = createDeliverableToolSet();

    const textRes = (await tools.deliverOutput.execute!(
      {
        replyMode: 'voice_and_text',
        items: [
          {
            kind: 'text',
            title: 'إعلان أبريد',
            text: 'ركب مع أبريد بأحسن سعر في ولايتك!'
          },
          {
            kind: 'image',
            imageUrls: ['https://res.cloudinary.com/demo/image/upload/sample.jpg']
          },
          {
            kind: 'document',
            filename: 'campaign-plan.md',
            text: '# Plan\n- Step 1\n- Step 2'
          }
        ]
      },
      {} as never
    )) as {
      ok: boolean;
      deliverable: boolean;
      replyMode: string;
      count: number;
      items: Array<{ kind: string; title?: string; text?: string; filename?: string; imageUrls?: string[] }>;
    };

    expect(textRes.ok).toBe(true);
    expect(textRes.deliverable).toBe(true);
    expect(textRes.replyMode).toBe('voice_and_text');
    expect(textRes.count).toBe(3);
    expect(textRes.items[0].kind).toBe('text');
    expect(textRes.items[1].imageUrls?.[0]).toContain('cloudinary.com');
    expect(textRes.items[2].filename).toBe('campaign-plan.md');
  });

  it('instructs both main agent and publisher agent to analyze, plan, ask directly when needed, and deliver exact requested formats', () => {
    expect(ADMIN_VOICE_INSTRUCTIONS).toContain('ANALYZE -> PLAN -> DISCUSS/CLARIFY -> EXECUTE -> VERIFY');
    expect(ADMIN_VOICE_INSTRUCTIONS).toContain('ASK BOSS AMINE DIRECTLY');
    expect(ADMIN_VOICE_INSTRUCTIONS).toContain('deliverOutput');

    expect(PUBLISHER_AGENT_INSTRUCTIONS).toContain('ASK BOSS AMINE DIRECTLY');
    expect(PUBLISHER_AGENT_INSTRUCTIONS).toContain('deliverOutput');
  });
});
