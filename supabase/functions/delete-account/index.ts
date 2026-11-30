// Apex Grade Studio: deletes the signed-in user's own cloud account.
//
// Who is deleted is decided by Supabase Auth from the caller's own access token (getUser), never from the request
// body. The service-role key exists only inside this function (Supabase injects it); it is never sent to the browser.
//
// Deploy:  supabase functions deploy delete-account
// Optional: supabase secrets set APP_ORIGIN=https://your-app.example.edu   (restricts browser calls to your app)
import { createClient } from 'npm:@supabase/supabase-js@2';

const allowedOrigin = Deno.env.get('APP_ORIGIN') ?? '*';
const corsHeaders = {
  'Access-Control-Allow-Origin': allowedOrigin,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ success: false, error: 'Method not allowed.' }, 405);

  const authorization = req.headers.get('Authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) {
    return json({ success: false, error: 'Sign in first.' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const publishableKey = Deno.env.get('SUPABASE_PUBLISHABLE_KEY') ?? Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !publishableKey || !serviceRoleKey) {
    console.error('delete-account: Supabase environment variables are missing');
    return json({ success: false, error: 'The account service is not configured.' }, 500);
  }

  // 1. Who is calling? Supabase Auth verifies the caller's own token.
  const caller = createClient(supabaseUrl, publishableKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error: userError } = await caller.auth.getUser();
  if (userError || !data?.user) {
    return json({ success: false, error: 'Your session has expired. Sign in again.' }, 401);
  }

  // 2. Delete that user (and only that user) with the admin client.
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: deleteError } = await admin.auth.admin.deleteUser(data.user.id);
  if (deleteError) {
    console.error('delete-account: could not delete user', data.user.id, deleteError.message);
    return json({ success: false, error: 'The account could not be deleted. Please try again.' }, 500);
  }
  return json({ success: true });
});
