/**
 * Client-side Admin Config Guard
 *
 * SECURITY: Admin phone numbers, emails, UIDs, and OTP secrets must NEVER be
 * bundled into the client binary (APK/IPA/JS). Admin identity and privilege
 * checks must come exclusively from verified server-side Supabase Auth JWT
 * claims (`app_metadata.role === "admin"`) or RLS-protected server tables.
 */

export const matchAdminPhone = () => null;

export const isAdminPhone = () => false;

export const isAdminOtpMatch = () => false;

export const isAdminEmail = () => false;

export const getAdminConfig = () => ({
  phones: [],
  emails: [],
  primaryEmail: "",
  uid: "",
  name: "Admin",
});
