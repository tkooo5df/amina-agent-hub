import 'server-only';
import { tool } from 'ai';
import { z } from 'zod';
import {
  notionAppendBlocks,
  notionCreateDatabase,
  notionCreatePage,
  notionGetDatabaseSchemaAndRows,
  notionReadPage,
  notionSearch,
  notionUpdateBlockOrTitle,
  notionUpdateDatabaseSchema,
  notionUpsertDatabaseRow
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

const propertyDefSchema = z.object({
  name: z.string().min(1),
  type: z.enum([
    'title',
    'rich_text',
    'number',
    'select',
    'multi_select',
    'date',
    'checkbox',
    'url',
    'email',
    'phone_number'
  ]),
  options: z
    .array(
      z.object({
        name: z.string().min(1),
        color: z.string().optional()
      })
    )
    .optional()
});

export function createNotionToolSet() {
  return {
    notionSearch: tool({
      description:
        'Search pages and databases in Boss Amine Notion workspace. Always call this first to inspect existing pages and databases before creating or organizing.',
      inputSchema: z.object({
        query: z.string().optional(),
        filterType: z.enum(['page', 'database']).optional(),
        pageSize: z.number().int().min(1).max(25).default(15)
      }),
      execute: async (params) => notionSearch(params)
    }),

    notionReadPage: tool({
      description: 'Read a Notion page title, properties, URL, and all content blocks.',
      inputSchema: z.object({
        pageId: z.string().min(4)
      }),
      execute: async (params) => notionReadPage(params)
    }),

    notionCreatePage: tool({
      description:
        'Create a new page inside an existing Notion parent page with optional content blocks.',
      inputSchema: z.object({
        parentId: z.string().min(4),
        parentType: z.enum(['page_id', 'database_id']).default('page_id'),
        title: z.string().min(1),
        blocks: z.array(blockSchema).optional()
      }),
      execute: async (params) => notionCreatePage(params)
    }),

    notionCreateDatabase: tool({
      description:
        'Create an organized inline Notion Database (Table) inside a parent page with well-structured Properties (e.g. title, select status/priority, date for التوقيت, checkbox for تم الفحص, rich_text for ملاحظات). Use this whenever organizing tasks, plans, content calendars, or trackers.',
      inputSchema: z.object({
        parentPageId: z.string().min(4),
        title: z.string().min(1),
        isInline: z.boolean().default(true),
        properties: z.array(propertyDefSchema).min(1)
      }),
      execute: async (params) => notionCreateDatabase(params)
    }),

    notionGetDatabase: tool({
      description:
        'Inspect a Notion database schema (all property names, types, and select options) and list its existing rows.',
      inputSchema: z.object({
        databaseId: z.string().min(4),
        pageSize: z.number().int().min(1).max(50).default(25)
      }),
      execute: async (params) => notionGetDatabaseSchemaAndRows(params)
    }),

    notionUpdateDatabaseSchema: tool({
      description:
        'Add or update Properties (columns such as التوقيت date, تم الفحص checkbox, الحالة select, الأولوية select) on an existing Notion database.',
      inputSchema: z.object({
        databaseId: z.string().min(4),
        properties: z.array(propertyDefSchema).min(1)
      }),
      execute: async (params) => notionUpdateDatabaseSchema(params)
    }),

    notionUpsertDatabaseRow: tool({
      description:
        'Create a new row in a Notion database OR update an existing row, filling EVERY property cleanly with a flat key-value object (e.g. { "المهمة": "...", "الحالة": "قيد التنفيذ", "الأولوية": "عالية", "التوقيت": "2027-01-02", "تم الفحص": false, "ملاحظات": "..." }). Always inspect schema with notionGetDatabase first so property names match.',
      inputSchema: z.object({
        databaseId: z.string().optional(),
        rowPageId: z.string().optional(),
        values: z.record(z.string(), z.unknown()),
        blocks: z.array(blockSchema).optional()
      }),
      execute: async (params) => notionUpsertDatabaseRow(params)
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
