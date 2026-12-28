import { fireEvent, render, screen } from "@testing-library/react";

import { Providers } from "@thudakkam/shared/components";
import { WizardFieldsForm } from "@thudakkam/shared/profile";

/* Synthetic data only. The career section has no reference lists, so no fetch is needed. */

function renderForm(onSubmit: (changes: Record<string, unknown>) => void, locale: "en" | "ml" = "en") {
  return render(
    <Providers locale={locale}>
      <WizardFieldsForm
        fields={["occupation", "field_of_study", "employer_type"]}
        profile={{ id: "p1", profile_code: "TH-TEST", completeness_pct: 40, age: 28, status: "draft", version: 2, occupation: "Teacher", field_of_study: "" }}
        busy={false}
        onSubmit={onSubmit}
        submitLabel="Save and continue"
      />
    </Providers>,
  );
}

describe("WizardFieldsForm", () => {
  it("submits an empty change set when nothing was edited, so the step can just advance", () => {
    const onSubmit = vi.fn();
    renderForm(onSubmit);
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(onSubmit).toHaveBeenCalledWith({});
  });

  it("submits only the fields that changed", () => {
    const onSubmit = vi.fn();
    renderForm(onSubmit);
    fireEvent.change(screen.getByDisplayValue("Teacher"), { target: { value: "Engineer" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(onSubmit).toHaveBeenCalledWith({ occupation: "Engineer" });
  });

  it("says which required details are missing before moving on", () => {
    const onSubmit = vi.fn();
    render(
      <Providers locale="en">
        <WizardFieldsForm fields={["display_name", "gender"]} profile={{ id: "p1", profile_code: "TH-TEST", completeness_pct: 0, age: null, status: "draft", version: 1, display_name: "Anu", gender: "" }} busy={false} onSubmit={onSubmit} submitLabel="Save and continue" />
      </Providers>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Please fill in: Gender.");
  });

  it("offers heights in feet and inches and keeps an unusual saved height", () => {
    const onSubmit = vi.fn();
    render(
      <Providers locale="en">
        <WizardFieldsForm fields={["height_cm"]} profile={{ id: "p1", profile_code: "TH-TEST", completeness_pct: 0, age: null, status: "draft", version: 1, height_cm: 171 }} busy={false} onSubmit={onSubmit} submitLabel="Save and continue" />
      </Providers>,
    );
    const select = screen.getByLabelText(/^Height/);
    expect(select).toHaveValue("171");
    fireEvent.change(select, { target: { value: "165" } });
    expect(select).toHaveDisplayValue("5 ft 5 in (165 cm)");
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(onSubmit).toHaveBeenCalledWith({ height_cm: 165 });
  });
});
