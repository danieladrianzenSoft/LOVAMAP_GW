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

it("shows Avg Internal Diam (µm) from AvgInternalDiam", () => {
  showPore({ avgInternalDiam: 2.5, avgDoorDiam: 8 });
  expect(screen.getByText("Avg Internal Diam (µm):").parentElement?.textContent).toContain("2.50");
});

it("does not mislabel legacy avgDoorDiam metadata", () => {
  showPore({ avgDoorDiam: 8 });
  expect(screen.queryByText("Avg Internal Diam (µm):")).toBeNull();
  expect(screen.queryByText("Avg Door Diam (µm):")).toBeNull();
});
