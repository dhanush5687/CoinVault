import {
  ADMIN_PHONES,
  ADMIN_OTP,
  ADMIN_EMAILS,
  ADMIN_UID,
  ADMIN_NAME,
} from "@env";

const parseList = (raw) =>
  String(raw || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

const adminPhones = parseList(ADMIN_PHONES)
  .map((phone) => phone.replace(/\D/g, ""))
  .filter((phone) => phone.length >= 10);

const adminEmails = parseList(ADMIN_EMAILS).map((email) => email.toLowerCase());
const adminOtp = String(ADMIN_OTP || "").trim();
const adminUid = String(ADMIN_UID || "").trim();
const adminName = String(ADMIN_NAME || "Admin").trim() || "Admin";

/**
 * Returns the configured admin phone number matching the given input, or null.
 */
export const matchAdminPhone = (phone) => {
  const cleanPhone = String(phone || "").replace(/\D/g, "");
  if (cleanPhone.length < 10 || adminPhones.length === 0) {
    return null;
  }
  return (
    adminPhones.find((num) => {
      const last10 = num.slice(-10);
      return (
        cleanPhone === num ||
        cleanPhone === last10 ||
        cleanPhone === `91${last10}`
      );
    }) || null
  );
};

/**
 * Checks whether the phone number matches a configured admin phone in .env.
 */
export const isAdminPhone = (phone) => Boolean(matchAdminPhone(phone));

/**
 * Validates the phone and OTP combination against the configured .env admin credentials.
 */
export const isAdminOtpMatch = (phone, otp) => {
  if (!adminOtp || !otp) {
    return false;
  }
  return isAdminPhone(phone) && String(otp).trim() === adminOtp;
};

/**
 * Checks whether the email matches a configured admin email in .env.
 */
export const isAdminEmail = (email) => {
  const normalized = String(email || "").trim().toLowerCase();
  return Boolean(normalized) && adminEmails.includes(normalized);
};

/**
 * Returns normalized admin configuration loaded from .env.
 */
export const getAdminConfig = () => ({
  phones: adminPhones,
  emails: adminEmails,
  primaryEmail: adminEmails[0] || "",
  uid: adminUid,
  name: adminName,
});
