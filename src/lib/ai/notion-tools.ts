import 'server-only';
import { tool } from 'ai';
import { z } from 'zod';
import {
  notionAppendBlocks,
  notionCreatePage,
  notionReadPage,
  notionSearch,
  notionUpdateBlockOrTitle
} from '@/lib/notion/notion-client';

const blockSchema = z.object({
  type: z
    .enum([
      'paragraph',
      'heading_1',
      'heading_2',
      'heading_3',
      'bulleted_list_item',
      'numbered_list_item',
      'to_do'
    ])
    .default('paragraph'),
  text: z.string().min(1),
  checked: z.boolean().optional()
});

export function createNotionToolSet() {
  return {
    notionSearch: tool({
      description:
        'Search pages and databases in Boss Amine Notion workspace (Ghardaia Tour Space / ABRIDE AGENT). Always call this first to find page IDs before reading or editing.',
      inputSchema: z.object({
        query: z.string().optional(),
        filterType: z.enum(['page', 'database']).optional(),
        pageSize: z.number().int().min(1).max(25).default(15)
      }),
      execute: async (params) => notionSearch(params)
    }),

    notionReadPage: tool({
      description: 'Read a Notion page title, URL, and all content blocks (with block IDs for editing).',
      inputSchema: z.object({
        pageId: z.string().min(4)
      }),
      execute: async (params) => notionReadPage(params)
    }),

    notionCreatePage: tool({
      description:
        'Create a new page inside an existing Notion parent page or database with optional content blocks.',
      inputSchema: z.object({
        parentId: z.string().min(4),
        parentType: z.enum(['page_id', 'database_id']).default('page_id'),
        title: z.string().min(1),
        blocks: z.array(blockSchema).optional()
      }),
      execute: async (params) => notionCreatePage(params)
    }),

    notionAppendContent: tool({
      description:
        'Append new headings, paragraphs, bullet lists, numbered lists, or to-do checkboxes to an existing Notion page.',
      inputSchema: z.object({
        pageId: z.string().min(4),
        blocks: z.array(blockSchema).min(1)
      }),
      execute: async (params) => notionAppendBlocks(params)
    }),

    notionUpdateBlockOrTitle: tool({
      description:
        'Edit an existing Notion block text/checkbox OR rename a Notion page title.',
      inputSchema: z.object({
        pageId: z.string().optional(),
        newTitle: z.string().optional(),
        blockId: z.string().optional(),
        blockType: z
          .enum([
            'paragraph',
            'heading_1',
            'heading_2',
            'heading_3',
            'bulleted_list_item',
            'numbered_list_item',
            'to_do'
          ])
          .optional(),
        text: z.string().optional(),
        checked: z.boolean().optional()
      }),
      execute: async (params) => notionUpdateBlockOrTitle(params)
    })
  };
}
