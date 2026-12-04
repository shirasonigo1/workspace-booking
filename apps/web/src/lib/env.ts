/** Browser-visible configuration. Missing values show a setup screen instead of a blank page. */
export const env = {
  supabaseUrl: import.meta.env.VITE_SUPABASE_URL as string | undefined,
  supabaseKey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined,
};

export const missingEnv = [
  !env.supabaseUrl && 'VITE_SUPABASE_URL',
  !env.supabaseKey && 'VITE_SUPABASE_PUBLISHABLE_KEY',
].filter((v): v is string => Boolean(v));
