import { createClient } from "@supabase/supabase-js";

// Same Supabase project as the iOS app (see
// ios/BookMyClass/Sources/BookMyClass/Services/SupabaseConfig.swift) — one
// backend, two clients. Unlike the iOS client, supabase-js needs no custom
// date/case codec: it returns PostgREST JSON as-is (snake_case, ISO
// strings), which is what packages/shared's types already model.
export const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY);
