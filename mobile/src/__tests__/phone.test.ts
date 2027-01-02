import { normaliseIdentifier, toIndianE164 } from "../lib/phone";

describe("toIndianE164", () => {
  it.each([
    ["9876543210", "+919876543210"],
    ["98765 43210", "+919876543210"],
    ["+91 98765-43210", "+919876543210"],
    ["919876543210", "+919876543210"],
    ["09876543210", "+919876543210"],
  ])("accepts %s", (input, expected) => {
    expect(toIndianE164(input)).toBe(expected);
  });

  it.each(["12345", "5876543210", "+971501234567", "abc", ""])("rejects %s", (input) => {
    expect(toIndianE164(input)).toBeNull();
  });
});

describe("normaliseIdentifier", () => {
  it("keeps emails and formats phone numbers", () => {
    expect(normaliseIdentifier(" anu@example.com ")).toBe("anu@example.com");
    expect(normaliseIdentifier("98765 43210")).toBe("+919876543210");
    expect(normaliseIdentifier("someone")).toBe("someone");
  });
});
