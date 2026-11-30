/**
 * Supabase project settings for Apex Grade Studio (public values only).
 *
 * Fill in the two values from your Supabase dashboard: Project Settings -> API Keys.
 *   url             the Project URL, for example https://abcdefghijklmnop.supabase.co
 *   publishableKey  the publishable key (starts with "sb_publishable_"; legacy projects show an "anon" JWT)
 *
 * NEVER put the service-role / secret key here, and never put SMTP or Resend credentials here.
 * Those live only in the Supabase dashboard (Authentication -> Emails -> SMTP settings) and in
 * Edge Function secrets. See SUPABASE_SETUP.md for the full walkthrough.
 *
 * Leaving these empty is supported: cloud sign-up and password recovery then show a clear
 * configuration message, while local accounts (the demo accounts and any older local accounts) keep working.
 */
window.APEX_SUPABASE_CONFIG = {
  url: 'https://gpzwbeeadxxnuanbcvav.supabase.co',
  publishableKey: 'sb_publishable_QRynZ9NvQgjU1TzFQcM3fA_AWCJ8Lwl',
  // Must match the OTP length configured in Supabase (Authentication -> Sign In / Providers -> Email -> OTP length).
  otpLength: 6
};
