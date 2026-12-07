import { render, screen } from "@testing-library/react";

import { Providers } from "@thudakkam/shared/components";
import { type MemberCard, ProfilePhotoCard } from "@thudakkam/shared/profile";

/* Synthetic data only. */
const base: MemberCard = {
  id: "c1",
  profile_code: "TH-1001",
  display_name: "Anu K.",
  age: 27,
  gender: "woman",
  height_cm: 160,
  marital_status: "never_married",
  city: "Kochi",
  current_country: { id: "in", name: "India" },
  education_level: "masters",
  occupation: "Architect",
  mother_tongue: null,
  about: "",
  primary_photo_id: null,
};

const renderCard = (card: MemberCard) =>
  render(
    <Providers locale="en">
      <ProfilePhotoCard card={card} href="/en/candidate/profiles/c1" />
    </Providers>,
  );

describe("ProfilePhotoCard", () => {
  it("links the name to the profile and shows a placeholder when no photo may be shown", () => {
    renderCard(base);
    expect(screen.getByRole("link", { name: /Anu K\.\s*,\s*27/ })).toHaveAttribute("href", "/en/candidate/profiles/c1");
    expect(screen.getByText("No photo to show")).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
  });

  it("never shows the verified badge unless the backend gave that reason", () => {
    renderCard(base);
    expect(screen.queryByText("ID verified")).toBeNull();
  });

  it("shows the verified badge, other reasons and the preference match from a recommendation", () => {
    renderCard({
      ...base,
      primary_photo_id: "ph1",
      reasons: ["identity_verified", "recently_active"],
      compatibility: { criteria: [], matched: 3, considered: 4 },
    });
    expect(screen.getByText("ID verified")).toBeInTheDocument();
    expect(screen.getByText("Recently active")).toBeInTheDocument();
    expect(screen.getByText("Matches 3 of 4 of your preferences")).toBeInTheDocument();
    expect(document.querySelector("img")?.getAttribute("src")).toBe("/api/backend/photos/ph1");
  });
});
