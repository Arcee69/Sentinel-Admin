/** Accepts 0803… / +234803… / 234803…, ignoring spaces, dashes and brackets. */
export const PHONE_RE = /^(?:\+?234|0)[789]\d{9}$/;

export const stripPhone = (v: string) => v.replace(/[\s()-]/g, "");

export const isNigerianPhone = (v: string) => PHONE_RE.test(stripPhone(v));

/** The API stores phones in international form, e.g. +2348031234567. */
export const toE164 = (v: string) => {
  const p = stripPhone(v);
  if (p.startsWith("+")) return p;
  if (p.startsWith("234")) return `+${p}`;
  return `+234${p.slice(1)}`;
};
