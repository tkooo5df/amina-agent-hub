import { z } from 'zod';

const fallbackHubUrl =
  process.env.NEXT_PUBLIC_SITE_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : 'http://localhost:3001');

const envSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z
    .string()
    .url()
    .default(process.env.VITE_SUPABASE_URL || 'https://qqchtixgytqnngvizlum.supabase.co'),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().default(process.env.VITE_SUPABASE_ANON_KEY || ''),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional().default(''),
  GEMINI_API_KEY: z.string().optional(),
  NEXT_PUBLIC_SITE_URL: z.string().default(fallbackHubUrl),
  TOURISM_SITE_URL: z.string().default('https://ghaexplore.vercel.app')
});

export const env = envSchema.parse({
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.VITE_SUPABASE_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY:
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  NEXT_PUBLIC_SITE_URL: fallbackHubUrl,
  TOURISM_SITE_URL:
    process.env.TOURISM_SITE_URL ||
    process.env.NEXT_PUBLIC_TOURISM_SITE_URL ||
    'https://ghaexplore.vercel.app'
});
