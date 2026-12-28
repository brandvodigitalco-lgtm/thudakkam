"use client";

import {
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  cloneElement,
  forwardRef,
  isValidElement,
  useId,
} from "react";

export function cx(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(" ");
}

/** `inverse` is for controls placed on the navy header. */
type Variant = "primary" | "secondary" | "ghost" | "danger" | "inverse";

const variants: Record<Variant, string> = {
  primary: "bg-primary text-primary-fg shadow-md shadow-primary/20 hover:bg-primary-hover hover:shadow-lg",
  secondary: "border border-line bg-surface text-fg hover:bg-blue-50 dark:hover:bg-accent-soft",
  ghost: "text-link hover:bg-blue-50 dark:hover:bg-accent-soft",
  danger: "bg-danger text-white hover:opacity-90",
  inverse: "border border-white/30 text-header-fg hover:bg-white/10",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  loading?: boolean;
  block?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", loading = false, block = false, className, children, disabled, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(
        "inline-flex min-h-touch items-center justify-center gap-2 rounded-full px-6 py-2 text-base font-semibold transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60",
        variants[variant],
        block && "w-full",
        className,
      )}
      {...rest}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
});

export function IconButton({
  label,
  children,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx(
        "inline-flex min-h-touch min-w-touch items-center justify-center rounded-full text-fg hover:bg-blue-50 dark:hover:bg-accent-soft",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span
      role={label ? "status" : undefined}
      aria-label={label}
      className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent"
    />
  );
}

/** Label + hint + error wiring. The child input receives id/aria attributes. */
export function FormField({
  label,
  hint,
  error,
  optionalLabel,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  optionalLabel?: string;
  children: ReactNode;
}) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  const control = isValidElement<Record<string, unknown>>(children)
    ? cloneElement(children, { id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })
    : children;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block font-medium text-fg">
        {label}
        {optionalLabel && <span className="ml-1 text-sm font-normal text-muted">({optionalLabel})</span>}
      </label>
      {control}
      {hint && (
        <p id={hintId} className="text-sm text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-sm font-medium text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** A short list as buttons to tap, one answer. With `optionalLabel`, tapping the answer again clears it. */
export function ChoicePills({
  name,
  label,
  options,
  value,
  onChange,
  hint,
  error,
  optionalLabel,
}: {
  name: string;
  label: ReactNode;
  options: { value: string; label: ReactNode }[];
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
  error?: string;
  optionalLabel?: string;
}) {
  const id = useId();
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <fieldset role="radiogroup" aria-describedby={describedBy} aria-invalid={error ? true : undefined}>
      <legend className="mb-2 font-medium text-fg">
        {label}
        {optionalLabel && <span className="ml-1 text-sm font-normal text-muted">({optionalLabel})</span>}
      </legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={o.value}
            className={cx(
              "inline-flex min-h-touch cursor-pointer items-center rounded-full border px-5 font-medium has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2",
              value === o.value ? "border-primary bg-primary text-primary-fg" : error ? "border-danger bg-surface text-fg" : "border-line bg-surface text-fg",
            )}
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
              onClick={() => optionalLabel && value === o.value && onChange("")}
              className="sr-only"
            />
            {o.label}
          </label>
        ))}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="mt-2 text-sm text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="mt-2 text-sm font-medium text-danger" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}

const fieldClass =
  "block w-full min-h-touch rounded-xl border border-line bg-surface px-4 py-2.5 transition-shadow focus:border-blue-500 focus:shadow-[0_0_0_4px_rgb(var(--th-blue-100))] text-base text-fg placeholder:text-muted aria-[invalid=true]:border-danger";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...rest },
  ref,
) {
  return <input ref={ref} className={cx(fieldClass, className)} {...rest} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, children, ...rest },
  ref,
) {
  return (
    <select ref={ref} className={cx(fieldClass, "pr-8", className)} {...rest}>
      {children}
    </select>
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...rest }, ref) {
    return <textarea ref={ref} className={cx(fieldClass, "min-h-32", className)} {...rest} />;
  },
);

export function Checkbox({
  label,
  hint,
  className,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode; hint?: ReactNode }) {
  const id = useId();
  return (
    <div className={cx("flex items-start gap-3", className)}>
      <input
        id={id}
        type="checkbox"
        className="mt-1 h-5 w-5 shrink-0 rounded border-line accent-[rgb(var(--th-primary))]"
        aria-describedby={hint ? `${id}-hint` : undefined}
        {...rest}
      />
      <div>
        <label htmlFor={id} className="text-fg">
          {label}
        </label>
        {hint && (
          <p id={`${id}-hint`} className="text-sm text-muted">
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}

export function RadioCard({
  name,
  value,
  checked,
  onChange,
  label,
  hint,
}: {
  name: string;
  value: string;
  checked: boolean;
  onChange: (value: string) => void;
  label: ReactNode;
  hint?: ReactNode;
}) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className={cx(
        "flex min-h-touch cursor-pointer items-start gap-3 rounded-2xl border p-4",
        checked ? "border-primary bg-blue-50 dark:bg-accent-soft" : "border-line bg-surface",
      )}
    >
      <input
        id={id}
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={() => onChange(value)}
        className="mt-1 h-5 w-5 accent-[rgb(var(--th-primary))]"
      />
      <span>
        <span className="block font-medium">{label}</span>
        {hint && <span className="block text-sm text-muted">{hint}</span>}
      </span>
    </label>
  );
}
