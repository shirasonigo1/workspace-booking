import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env, missingEnv } from './env';

export const supabase: SupabaseClient | null =
  missingEnv.length === 0 ? createClient(env.supabaseUrl!, env.supabaseKey!) : null;
