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

// ------------------------------------------------------------------ rules for partial updates (PATCH)

const NOT_NULL = "This field may not be null.";

/** A text field that may be blank but not null (DRF CharField with allow_blank). */
export function text(max: number): Rule<string> {
  return (value) => {
    if (value === null) return fail(NOT_NULL);
    if (typeof value !== "string" && typeof value !== "number") return fail("Not a valid string.");
    const out = String(value).trim();
    if (out.length > max) fail(`Ensure this field has no more than ${max} characters.`);
    return out;
  };
}

/** A choice that may be blank ("" means not set). */
export function blankChoice<const T extends string>(choices: readonly T[]): Rule<T | ""> {
  return (value) => {
    if (value === null) return fail(NOT_NULL);
    if (value === "") return "";
    if (typeof value !== "string" || !choices.includes(value as T)) fail(`"${String(value)}" is not a valid choice.`);
    return value as T;
  };
}

export function integer(opts: { min?: number; max?: number; nullable?: boolean } = {}): Rule<number | null> {
  return (value) => {
    if (value === null || value === "") return opts.nullable ? null : fail(NOT_NULL);
    const n = typeof value === "number" ? value : typeof value === "string" && /^\s*-?\d+\s*$/.test(value) ? Number(value) : NaN;
    if (!Number.isInteger(n)) return fail("A valid integer is required.");
    if (opts.min !== undefined && n < opts.min) fail(`Ensure this value is greater than or equal to ${opts.min}.`);
    if (opts.max !== undefined && n > opts.max) fail(`Ensure this value is less than or equal to ${opts.max}.`);
    return n;
  };
}

/** A calendar date as YYYY-MM-DD (returned unchanged), or null. */
export function date(opts: { nullable?: boolean } = {}): Rule<string | null> {
  return (value) => {
    if (value === null || value === "") return opts.nullable ? null : fail(NOT_NULL);
    const wrong = "Date has wrong format. Use one of these formats instead: YYYY-MM-DD.";
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return fail(wrong);
    const parsed = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) return fail(wrong);
    return value;
  };
}

const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID_RE.test(value);

const doesNotExist = (value: unknown) => `Invalid pk "${String(value)}" - object does not exist.`;

/** A related row id; existence is checked afterwards against the database (see `checkRefs`). */
export function pk(opts: { nullable?: boolean } = {}): Rule<string | null> {
  return (value) => {
    if (value === null || value === "") return opts.nullable ? null : fail(NOT_NULL);
    if (!isUuid(value)) return fail(doesNotExist(value));
    return value.toLowerCase();
  };
}

export function pkList(): Rule<string[]> {
  return (value) => {
    if (!Array.isArray(value)) return fail(`Expected a list of items but got type "${typeName(value)}".`);
    for (const item of value) if (!isUuid(item)) fail(doesNotExist(item));
    return [...new Set(value.map((v: string) => v.toLowerCase()))];
  };
}

export function choiceList<const T extends string>(choices: readonly T[], opts: { maxItems?: number } = {}): Rule<T[]> {
  return (value) => {
    if (!Array.isArray(value)) return fail(`Expected a list of items but got type "${typeName(value)}".`);
    if (opts.maxItems !== undefined && value.length > opts.maxItems) fail(`Ensure this field has no more than ${opts.maxItems} elements.`);
    for (const item of value) if (typeof item !== "string" || !choices.includes(item as T)) fail(`"${String(item)}" is not a valid choice.`);
    return value as T[];
  };
}

export function stringList(opts: { maxLength?: number; maxItems?: number } = {}): Rule<string[]> {
  return (value) => {
    if (!Array.isArray(value)) return fail(`Expected a list of items but got type "${typeName(value)}".`);
    if (opts.maxItems !== undefined && value.length > opts.maxItems) fail(`Ensure this field has no more than ${opts.maxItems} elements.`);
    return value.map((item) => {
      if (typeof item !== "string" && typeof item !== "number") return fail("Not a valid string.");
      const out = String(item).trim();
      if (opts.maxLength !== undefined && out.length > opts.maxLength) fail(`Ensure this field has no more than ${opts.maxLength} characters.`);
      return out;
    });
  };
}

export function boolDict(): Rule<Record<string, boolean>> {
  return (value) => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return fail(`Expected a dictionary of items but got type "${typeName(value)}".`);
    const out: Record<string, boolean> = {};
    for (const [key, item] of Object.entries(value)) out[key] = boolean()(item, true);
    return out;
  };
}

function typeName(value: unknown): string {
  if (value === null) return "NoneType";
  if (Array.isArray(value)) return "list";
  if (typeof value === "string") return "str";
  if (typeof value === "number") return Number.isInteger(value) ? "int" : "float";
  if (typeof value === "boolean") return "bool";
  return "dict";
}

/** Like `parsePartial`, but returns the field errors instead of throwing, so callers can add their own. */
export function collectPartial<S extends Shape>(shape: S, body: unknown): { values: Partial<Infer<S>>; errors: FieldErrors } {
  try {
    return { values: parsePartial(shape, body), errors: {} };
  } catch (error) {
    if (!(error instanceof ValidationError) || "non_field_errors" in error.fields) throw error;
    const valid = Object.fromEntries(Object.entries((body ?? {}) as Record<string, unknown>).filter(([k]) => !(k in error.fields)));
    return { values: parsePartial(shape, valid), errors: { ...error.fields } };
  }
}

/** Validate only the fields present in the body (a PATCH). Unknown fields are ignored, as in DRF. */
export function parsePartial<S extends Shape>(shape: S, body: unknown): Partial<Infer<S>> {
  if (body !== undefined && body !== null && (typeof body !== "object" || Array.isArray(body))) {
    throw new ValidationError({ non_field_errors: ["Invalid data. Expected a dictionary, but got list."] });
  }
  const input = (body ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const errors: FieldErrors = {};
  for (const [name, rule] of Object.entries(shape)) {
    if (!Object.prototype.hasOwnProperty.call(input, name)) continue;
    try {
      out[name] = rule(input[name], true);
    } catch (error) {
      if (error instanceof FieldProblem) errors[name] = [error.message];
      else throw error;
    }
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return out as Partial<Infer<S>>;
}

/** Turn a rule failure into a field message, for checks done after parsing. */
export function fieldError(field: string, message: string): ValidationError {
  return new ValidationError({ [field]: [message] });
}

export const DOES_NOT_EXIST = doesNotExist;
