/**
 * Request-body validation with the same field errors as Django REST framework, so clients that
 * show `error.details[field][0]` keep working. Each rule returns the cleaned value or throws.
 */
import { ValidationError, type FieldErrors } from "./errors.js";

type Rule<T> = (value: unknown, present: boolean) => T;

class FieldProblem extends Error {}
const fail = (message: string): never => {
  throw new FieldProblem(message);
};

const REQUIRED = "This field is required.";

export function string(opts: { max?: number; min?: number; required?: boolean; allowBlank?: boolean; trim?: boolean } = {}): Rule<string> {
  const { max, min, required = true, allowBlank = false, trim = true } = opts;
  return (value, present) => {
    if (!present || value === null) return required ? fail(REQUIRED) : "";
    if (typeof value !== "string" && typeof value !== "number") return fail("Not a valid string.");
    const text = trim ? String(value).trim() : String(value);
    if (!text && !allowBlank) return required ? fail("This field may not be blank.") : "";
    if (max !== undefined && text.length > max) fail(`Ensure this field has no more than ${max} characters.`);
    if (min !== undefined && text.length < min && text.length > 0) fail(`Ensure this field has at least ${min} characters.`);
    return text;
  };
}

export function email(opts: { required?: boolean } = {}): Rule<string> {
  const base = string({ max: 254, required: opts.required });
  return (value, present) => {
    const text = base(value, present);
    if (text && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) fail("Enter a valid email address.");
    return text;
  };
}

export function choice<const T extends string>(choices: readonly T[], opts: { required?: boolean; default?: NoInfer<T> } = {}): Rule<T> {
  return (value, present) => {
    if (!present || value === null || value === "") {
      if (opts.default !== undefined) return opts.default;
      return opts.required === false ? (undefined as unknown as T) : fail(REQUIRED);
    }
    if (typeof value !== "string" || !choices.includes(value as T)) fail(`"${String(value)}" is not a valid choice.`);
    return value as T;
  };
}

export function boolean(opts: { required?: boolean; default?: boolean } = {}): Rule<boolean> {
  const truthy = new Set([true, "true", "True", "1", 1, "yes", "on"]);
  const falsy = new Set([false, "false", "False", "0", 0, "no", "off"]);
  return (value, present) => {
    if (!present || value === null) {
      if (opts.default !== undefined) return opts.default;
      return opts.required === false ? false : fail(REQUIRED);
    }
    if (truthy.has(value as never)) return true;
    if (falsy.has(value as never)) return false;
    return fail("Must be a valid boolean.");
  };
}

/** Exactly `length` digits, as the OTP fields require. */
export function digits(length: number, opts: { required?: boolean } = {}): Rule<string> {
  return (value, present) => {
    const text = string({ max: length, min: length, required: opts.required })(value, present);
    return text;
  };
}

export type Shape = Record<string, Rule<unknown>>;
export type Infer<S extends Shape> = { [K in keyof S]: ReturnType<S[K]> };

/** Validate an object body. Collects every field error, like DRF, then throws once. */
export function parse<S extends Shape>(shape: S, body: unknown): Infer<S> {
  if (body !== undefined && body !== null && (typeof body !== "object" || Array.isArray(body))) {
    throw new ValidationError({ non_field_errors: ["Invalid data. Expected a dictionary, but got list."] });
  }
  const input = (body ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const errors: FieldErrors = {};
  for (const [name, rule] of Object.entries(shape)) {
    try {
      out[name] = rule(input[name], Object.prototype.hasOwnProperty.call(input, name));
    } catch (error) {
      if (error instanceof FieldProblem) errors[name] = [error.message];
      else throw error;
    }
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return out as Infer<S>;
}
