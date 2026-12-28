import { fireEvent, render, screen } from "@testing-library/react";

import { forgetLists, Providers } from "@thudakkam/shared/components";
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
  beforeEach(() => forgetLists());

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
    expect(screen.getByRole("radiogroup", { name: "Gender" })).toBeInvalid();
    expect(screen.getByText("Please choose one.")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Name shown/)).toBeValid();
  });

  it("asks for the job, but not from someone who isn't working", () => {
    const onSubmit = vi.fn();
    render(
      <Providers locale="en">
        <WizardFieldsForm fields={["employer_type", "occupation"]} required={["employer_type", "occupation"]} profile={{ id: "p1", profile_code: "TH-TEST", completeness_pct: 0, age: null, status: "draft", version: 1 }} busy={false} onSubmit={onSubmit} submitLabel="Save and continue" />
      </Providers>,
    );
    const next = screen.getByRole("button", { name: "Save and continue" });
    fireEvent.click(screen.getByRole("radio", { name: "Private sector" }));
    fireEvent.click(next);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText("Please fill this in.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Not working" }));
    fireEvent.click(next);
    expect(onSubmit).toHaveBeenCalledWith({ employer_type: "not_working" });
  });

  it("lets people past a list with nothing to choose, but not past one with choices", async () => {
    const communities: Record<string, { id: string; name: string }[]> = { r1: [{ id: "c1", name: "Nair" }], r2: [] };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const religion = new URL(url, "http://x").searchParams.get("religion");
      const data = religion ? communities[religion] : [{ id: "r1", name: "Hindu" }, { id: "r2", name: "Jain" }];
      return new Response(JSON.stringify({ success: true, data }), { headers: { "content-type": "application/json" } });
    }));
    const onSubmit = vi.fn();
    render(
      <Providers locale="en">
        <WizardFieldsForm fields={["religion", "community"]} required={["religion", "community"]} profile={{ id: "p1", profile_code: "TH-TEST", completeness_pct: 0, age: null, status: "draft", version: 1 }} busy={false} onSubmit={onSubmit} submitLabel="Save and continue" />
      </Providers>,
    );
    const next = screen.getByRole("button", { name: "Save and continue" });
    await screen.findByRole("option", { name: "Hindu" });
    fireEvent.change(screen.getByLabelText(/^Religion/), { target: { value: "r1" } });
    await screen.findByRole("option", { name: "Nair" });
    fireEvent.click(next);
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/^Religion/), { target: { value: "r2" } });
    // An empty list is no longer asked for.
    await screen.findByLabelText(/^Community \/ caste.*optional/i);
    fireEvent.click(next);
    expect(onSubmit).toHaveBeenCalledWith({ religion: "r2" });
    vi.unstubAllGlobals();
  });

  it("fetches a list once, and lets people try again when it fails", async () => {
    let fail = true;
    const fetchList = vi.fn(async () =>
      fail
        ? new Response(JSON.stringify({ success: false, message: "Slow down", error: { code: "rate_limited" } }), { status: 429, headers: { "content-type": "application/json" } })
        : new Response(JSON.stringify({ success: true, data: [{ id: "l1", name: "Malayalam" }] }), { headers: { "content-type": "application/json" } }),
    );
    vi.stubGlobal("fetch", fetchList);
    const form = (key: string) => (
      <Providers locale="en">
        <WizardFieldsForm key={key} fields={["mother_tongue"]} profile={{ id: "p1", profile_code: "TH-TEST", completeness_pct: 0, age: null, status: "draft", version: 1 }} busy={false} onSubmit={vi.fn()} submitLabel="Save and continue" />
      </Providers>
    );
    const { rerender } = render(form("a"));
    const again = await screen.findByText("This list didn't load. Try again");
    fail = false;
    fireEvent.click(again);
    await screen.findByRole("option", { name: "Malayalam" });
    const calls = fetchList.mock.calls.length;
    rerender(form("b"));
    await screen.findByRole("option", { name: "Malayalam" });
    expect(fetchList).toHaveBeenCalledTimes(calls);
    vi.unstubAllGlobals();
  });

  it("clears an optional answer when it is tapped again", () => {
    const onSubmit = vi.fn();
    render(
      <Providers locale="en">
        <WizardFieldsForm fields={["dosham"]} profile={{ id: "p1", profile_code: "TH-TEST", completeness_pct: 0, age: null, status: "draft", version: 1, dosham: "no" }} busy={false} onSubmit={onSubmit} submitLabel="Save and continue" />
      </Providers>,
    );
    fireEvent.click(screen.getByRole("radio", { name: "No" }));
    expect(screen.getByRole("radio", { name: "No" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(onSubmit).toHaveBeenCalledWith({ dosham: "" });
  });

  it("offers starting text for a blank field and keeps what someone already wrote", () => {
    const onSubmit = vi.fn();
    const form = (about: string) => (
      <Providers locale="en">
        <WizardFieldsForm key={about} fields={["about"]} suggested={{ about: "I live in Alappuzha." }} profile={{ id: "p1", profile_code: "TH-TEST", completeness_pct: 0, age: null, status: "draft", version: 1, about }} busy={false} onSubmit={onSubmit} submitLabel="Save and continue" />
      </Providers>
    );
    const { rerender } = render(form(""));
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(onSubmit).toHaveBeenLastCalledWith({ about: "I live in Alappuzha." });
    rerender(form("My own words."));
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(onSubmit).toHaveBeenLastCalledWith({});
  });

  it("clears the caste when the religion is changed on an earlier page", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, data: [{ id: "r1", name: "Hindu" }, { id: "r2", name: "Christian" }] }), { headers: { "content-type": "application/json" } })));
    const onSubmit = vi.fn();
    render(
      <Providers locale="en">
        <WizardFieldsForm fields={["religion"]} profile={{ id: "p1", profile_code: "TH-TEST", completeness_pct: 0, age: null, status: "draft", version: 1, religion: { id: "r1", name: "Hindu" }, community: { id: "c1", name: "Nair" } }} busy={false} onSubmit={onSubmit} submitLabel="Save and continue" />
      </Providers>,
    );
    await screen.findByRole("option", { name: "Christian" });
    fireEvent.change(screen.getByLabelText(/^Religion/), { target: { value: "r2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(onSubmit).toHaveBeenCalledWith({ religion: "r2", community: null });
    vi.unstubAllGlobals();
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
