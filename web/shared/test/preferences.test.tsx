import { fireEvent, render, screen, within } from "@testing-library/react";

import { Providers } from "@thudakkam/shared/components";
import { type Preferences, PreferencesList } from "@thudakkam/shared/profile";

/* Synthetic data only. The rows used here have no reference lists, so no fetch is needed. */

const PREFS: Preferences = {
  seeking_genders: ["man"], age_min: 27, age_max: 34, height_min_cm: null, height_max_cm: null, marital_statuses: [],
  religions: [], mother_tongues: [], communities: [], sub_communities: [], countries: [], nakshatras: [], rashis: [], states: [],
  diets: ["veg"], smoking: [], drinking: [], education_levels: [], employer_types: [], annual_incomes: [], physical_statuses: [], doshams: [],
  must_have: ["diets"], include_unspecified: {}, about_partner: "", version: 3,
};

beforeAll(() => {
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});

function open(row: string, onSubmit = vi.fn(), prefs = PREFS) {
  render(
    <Providers locale="en">
      <PreferencesList prefs={prefs} busy={false} onSubmit={onSubmit} />
    </Providers>,
  );
  if (row) fireEvent.click(screen.getByRole("button", { name: `Edit ${row}` }));
  return onSubmit;
}

describe("PreferencesList", () => {
  it("shows each choice in words, Any for blanks, and which ones are a must", () => {
    open("");
    expect(screen.getByText("27 to 34 years")).toBeInTheDocument();
    expect(screen.getByText("Man")).toBeInTheDocument();
    expect(within(screen.getByText("Vegetarian")).getByText("Must")).toBeInTheDocument();
    expect(screen.getAllByText("Any").length).toBeGreaterThan(5);
  });

  it("saves only the row that was edited", () => {
    const onSubmit = open("Smoking");
    fireEvent.click(screen.getByLabelText("No"));
    fireEvent.click(screen.getByLabelText("This is a must"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSubmit).toHaveBeenCalledWith({ smoking: ["no"], must_have: ["diets", "smoking"] });
  });

  it("drops the must when a row goes back to Any", () => {
    const onSubmit = open("Food habits");
    fireEvent.click(screen.getByLabelText("Any"));
    expect(screen.queryByLabelText("This is a must")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSubmit).toHaveBeenCalledWith({ diets: [], must_have: [] });
  });

  it("does not save an age range that is the wrong way round", () => {
    open("Age");
    fireEvent.change(screen.getByLabelText("Minimum age"), { target: { value: "40" } });
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });
});
