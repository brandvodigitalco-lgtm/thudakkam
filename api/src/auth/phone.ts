import { parsePhoneNumberWithError } from "libphonenumber-js/max";

import { AppError } from "../core/errors.js";
import { getSetting } from "../core/settings.js";

/** E.164 mobile number in an allowed region, or a stable error (same rules as the Django backend). */
export async function normalizePhone(raw: string, enforceRegions = true): Promise<string> {
  const regions = await getSetting("auth.allowed_phone_regions");
  const defaultRegion = (regions[0] ?? "IN") as Parameters<typeof parsePhoneNumberWithError>[1];
  let number;
  try {
    number = parsePhoneNumberWithError((raw ?? "").trim(), defaultRegion);
  } catch {
    throw new AppError("Enter a valid mobile number.", "phone_invalid");
  }
  if (!number.isValid()) throw new AppError("Enter a valid mobile number.", "phone_invalid");
  if (enforceRegions && (!number.country || !regions.includes(number.country))) {
    throw new AppError("Mobile numbers from this country are not supported yet.", "phone_region_not_supported");
  }
  const type = number.getType();
  if (type !== "MOBILE" && type !== "FIXED_LINE_OR_MOBILE") throw new AppError("Enter a valid mobile number.", "phone_invalid");
  return number.number;
}

export async function tryNormalizePhone(raw: string): Promise<string | null> {
  try {
    return await normalizePhone(raw);
  } catch {
    return null;
  }
}
