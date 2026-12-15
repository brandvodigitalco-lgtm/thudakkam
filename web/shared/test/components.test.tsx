import { fireEvent, render, screen } from "@testing-library/react";

import { Button, FormField, I18nProvider, Input, OTPInput, StepIndicator } from "../components";

describe("components", () => {
  it("wires label, hint and error to the input", () => {
    render(
      <FormField label="Email" hint="We never share it" error="Required">
        <Input />
      </FormField>,
    );
    const input = screen.getByLabelText("Email");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input.getAttribute("aria-describedby")).toContain("hint");
    expect(screen.getByRole("alert")).toHaveTextContent("Required");
  });

  it("disables a loading button and marks it busy", () => {
    render(<Button loading>Save</Button>);
    const button = screen.getByRole("button", { name: "Save" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
  });

  it("OTP input keeps digits only, max six", () => {
    let value = "";
    render(
      <I18nProvider locale="en">
        <label>
          Code
          <OTPInput onChange={(e) => (value = e.target.value)} />
        </label>
      </I18nProvider>,
    );
    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "12a34567" } });
    expect(value).toBe("123456");
  });
});

describe("StepIndicator", () => {
  it("announces the current step and marks it for assistive technology", () => {
    render(
      <I18nProvider locale="ml">
        <StepIndicator steps={["One", "Two", "Three"]} current={1} />
      </I18nProvider>,
    );
    expect(screen.getByText("ഘട്ടം 2 / 3")).toBeInTheDocument();
    expect(screen.getByText("Two").closest("li")).toHaveAttribute("aria-current", "step");
    expect(screen.getByText("One").closest("li")).not.toHaveAttribute("aria-current");
  });
});
