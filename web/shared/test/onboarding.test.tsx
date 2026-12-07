import { fireEvent, render, screen } from "@testing-library/react";

import { Providers } from "@thudakkam/shared/components";
import { WizardSectionsForm } from "@thudakkam/shared/profile";

/* Synthetic data only. The career section has no reference lists, so no fetch is needed. */

function renderForm(onSubmit: (changes: Record<string, unknown>) => void, locale: "en" | "ml" = "en") {
  return render(
    <Providers locale={locale}>
      <WizardSectionsForm
        sections={["education_career"]}
        profile={{ id: "p1", profile_code: "TH-TEST", completeness_pct: 40, age: 28, status: "draft", version: 2, occupation: "Teacher", field_of_study: "" }}
        busy={false}
        onSubmit={onSubmit}
        submitLabel="Save and continue"
      />
    </Providers>,
  );
}

describe("WizardSectionsForm", () => {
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

  it("labels each section with a legend in the chosen language", () => {
    renderForm(() => {}, "ml");
    expect(document.querySelector("legend")?.textContent).toBeTruthy();
    expect(document.querySelector("legend")?.textContent).not.toMatch(/profile\.section/);
  });
});
