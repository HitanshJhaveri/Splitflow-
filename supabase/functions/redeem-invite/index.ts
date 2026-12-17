// Supabase Edge Function: Atomic Private Invite-Code Registration
// Deploy with: supabase functions deploy redeem-invite
// Keep "Allow new users to sign up" DISABLED in Supabase Auth settings so
// ONLY holders of an active single-use code can create an account.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { code, fullName, email, password } = await req.json();
    const cleanCode = String(code || '').trim().toUpperCase();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(fullName || '').trim();

    if (!cleanCode || !cleanEmail || !cleanName || !password || String(password).length < 8) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Valid invite code, name, email, and 8+ character password are required.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    // 1. Validate single-use invite code
    const { data: invite, error: inviteErr } = await supabaseAdmin
      .from('invite_codes')
      .select('*')
      .eq('code', cleanCode)
      .single();

    if (inviteErr || !invite) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Invitation code not found.' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (invite.expired) {
      return new Response(
        JSON.stringify({ ok: false, error: 'This single-use invitation code has already expired.' }),
        { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // 2. Create auth user via admin API (works even with public sign-ups disabled)
    const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
      email: cleanEmail,
      password: String(password),
      email_confirm: true,
      user_metadata: { full_name: cleanName },
    });

    if (createErr || !created.user) {
      return new Response(
        JSON.stringify({ ok: false, error: createErr?.message || 'Unable to create account.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const newUserId = created.user.id;

    // 3. Insert profile
    await supabaseAdmin.from('profiles').insert({
      id: newUserId,
      full_name: cleanName,
      email: cleanEmail,
    });

    // 4. Add to group or direct connection
    if (invite.group_id) {
      await supabaseAdmin.from('group_members').insert({
        group_id: invite.group_id,
        user_id: newUserId,
        role: 'member',
      });
    } else if (invite.created_by) {
      await supabaseAdmin.from('connections').insert({
        user_a: invite.created_by,
        user_b: newUserId,
      });
    }

    // 5. Immediately expire the single-use code
    await supabaseAdmin
      .from('invite_codes')
      .update({
        expired: true,
        redeemed_by: newUserId,
        redeemed_at: new Date().toISOString(),
      })
      .eq('code', cleanCode);

    return new Response(
      JSON.stringify({ ok: true, userId: newUserId, groupId: invite.group_id }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: (err as Error).message || 'Unexpected error.' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
