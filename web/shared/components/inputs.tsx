"use client";

import { forwardRef, type InputHTMLAttributes, useState } from "react";

import { useI18n } from "./i18n-context";
import { Input, cx } from "./primitives";

/** Indian mobile number with a fixed +91 prefix at launch (D-1). Value excludes the prefix. */
export const PhoneInput = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, "type">>(
  function PhoneInput({ className, ...rest }, ref) {
    const { t } = useI18n();
    return (
      <div className="flex">
        <span
          className="inline-flex min-h-touch items-center rounded-l-xl border border-r-0 border-line bg-bg px-3 font-medium text-muted"
          aria-label={t("auth.countryCode")}
        >
          +91
        </span>
        <input
          ref={ref}
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          maxLength={12}
          className={cx(
            "block min-h-touch w-full rounded-r-xl border border-line bg-surface px-3 py-2 text-base tracking-wide text-fg aria-[invalid=true]:border-danger",
            className,
          )}
          {...rest}
        />
      </div>
    );
  },
);

/** Password field with a Show/Hide button, so one box is enough (no "type it again"). */
export const PasswordInput = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, "type">>(
  function PasswordInput({ className, ...rest }, ref) {
    const { t } = useI18n();
    const [visible, setVisible] = useState(false);
    return (
      <div className="relative">
        <Input ref={ref} type={visible ? "text" : "password"} autoCapitalize="none" spellCheck={false} className={cx("pr-20", className)} {...rest} />
        <button
          type="button"
          aria-pressed={visible}
          aria-label={t(visible ? "auth.hidePassword" : "auth.showPassword") + " " + t("auth.passwordLabel").toLowerCase()}
          onClick={() => setVisible((v) => !v)}
          className="absolute inset-y-0 right-0 min-w-touch rounded-r-xl px-4 text-sm font-semibold text-link"
        >
          {t(visible ? "auth.hidePassword" : "auth.showPassword")}
        </button>
      </div>
    );
  },
);

/** One accessible field for 6-digit codes (works with SMS autofill and screen readers). */
export const OTPInput = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, "type">>(
  function OTPInput({ className, onChange, ...rest }, ref) {
    return (
      <input
        ref={ref}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        onChange={(e) => {
          e.target.value = e.target.value.replace(/\D/g, "").slice(0, 6);
          onChange?.(e);
        }}
        className={cx(
          "block min-h-touch w-full rounded-xl border border-line bg-surface px-3 py-2 text-center font-mono text-2xl tracking-[0.5em] text-fg aria-[invalid=true]:border-danger",
          className,
        )}
        {...rest}
      />
    );
  },
);

export function toE164India(nationalDigits: string): string {
  const digits = nationalDigits.replace(/\D/g, "").replace(/^0+/, "");
  return digits.startsWith("91") && digits.length === 12 ? `+${digits}` : `+91${digits}`;
}

export function maskPhone(e164: string): string {
  return e164.length > 6 ? `${e164.slice(0, 3)} ${"•".repeat(e164.length - 5)}${e164.slice(-2)}` : e164;
}
