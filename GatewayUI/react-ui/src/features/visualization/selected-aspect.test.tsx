import React from "react";
import { render, screen } from "@testing-library/react";
import type { Mesh } from "three";
import SelectedPanel from "./selected-panel";

function showPore(metadata: Record<string, number>) {
  render(<SelectedPanel
    selectedDomainEntity={{ id: "0", mesh: {} as Mesh }}
    onUnselect={() => {}}
    domainCategory={1}
    domainMetadata={{ metadata: { "0": metadata } }}
  />);
}

it("shows Aspect Ratio from AspectRatio", () => {
  showPore({ aspectRatio: 2.5, charLength: 8 });
  expect(screen.getByText("Aspect Ratio:").parentElement?.textContent).toContain("2.50");
});

it("does not mislabel legacy charLength metadata", () => {
  showPore({ charLength: 8 });
  expect(screen.queryByText("Aspect Ratio:")).toBeNull();
});
