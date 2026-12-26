import { createClient } from "@/lib/supabase/server";

export default async function SupabaseStatus() {
  const supabase = await createClient();
  const { error } = await supabase.auth.getUser();

  return error
    ? "Add your anon key to .env.local to connect."
    : "Connected to your Supabase project.";
}
