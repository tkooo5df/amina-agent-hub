import 'server-only';
import { tool } from 'ai';
import { z } from 'zod';

export const deliverableItemSchema = z.object({
  kind: z.enum(['text', 'image', 'document']).describe('Type of deliverable to send directly to Boss Amine'),
  title: z.string().optional().describe('Optional short title or label'),
  text: z
    .string()
    .optional()
    .describe('Exact written text, ad copy, caption, script, or report for kind="text" or file contents for kind="document"'),
  imageUrls: z
    .array(z.string().url())
    .optional()
    .describe('Image URLs (e.g. from generateAiImages, searchWebImages, or screenshots) for kind="image"'),
  filename: z
    .string()
    .optional()
    .describe('Filename such as "ad-copy.md" or "report.txt" when kind="document"')
});

export type DeliverableItem = z.infer<typeof deliverableItemSchema>;

export const deliverableToolSchema = z.object({
  replyMode: z
    .enum(['auto', 'voice_and_text', 'text_only', 'voice_only'])
    .default('voice_and_text')
    .describe(
      'How to deliver the response on Telegram: use "text_only" if Boss Amine asked for text without voice, "voice_and_text" when sending written copy/images/files alongside a brief spoken confirmation, or "auto".'
    ),
  items: z
    .array(deliverableItemSchema)
    .min(1)
    .max(8)
    .describe('Exact deliverables requested by Boss Amine (texts, images, or documents)')
});

export function createDeliverableToolSet() {
  return {
    deliverOutput: tool({
      description:
        'Deliver exact requested outputs directly to Boss Amine in the format he asked for (copyable written texts/captions/scripts/reports, generated/found images, or downloadable documents), and control whether Telegram replies with voice+text, text_only, or voice_only. ALWAYS call this whenever Boss Amine asks for written texts, posts, scripts, structured reports, files, or images!',
      inputSchema: deliverableToolSchema,
      execute: async ({ replyMode, items }) => {
        const normalized = items.map((item) => ({
          kind: item.kind,
          ...(item.title?.trim() ? { title: item.title.trim() } : {}),
          ...(item.text?.trim() ? { text: item.text.trim() } : {}),
          ...(item.imageUrls?.length ? { imageUrls: item.imageUrls } : {}),
          ...(item.filename?.trim() ? { filename: item.filename.trim() } : {})
        }));
        return {
          ok: true,
          deliverable: true,
          replyMode,
          count: normalized.length,
          items: normalized
        };
      }
    })
  };
}
