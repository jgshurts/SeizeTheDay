import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PlannerPageDialog } from "./PlannerPageDialog";
import { api } from "../lib/api";
import { downloadPlannerPdf } from "../lib/plannerPdf";

jest.mock("../lib/api", () => ({ api: { get: jest.fn() } }));
jest.mock("../lib/plannerPdf", () => ({ downloadPlannerPdf: jest.fn() }));

const get = api.get as jest.Mock;
const download = downloadPlannerPdf as jest.Mock;
const task = { id: "1", description: "Groceries", createdAt: "2026-12-24" };
const item = { id: "9", label: "Milk", isDone: false };

beforeEach(() => {
  localStorage.clear();
  jest.clearAllMocks();
  get.mockImplementation(async (url: string) =>
    url.endsWith("/checklist") ? [item] : url.startsWith("/tasks?") ? [task] : [],
  );
});

async function downloadPdf() {
  fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
  await waitFor(() => expect(download).toHaveBeenCalled());
  return download.mock.calls[0][0];
}

it("includes list details by default", async () => {
  render(<PlannerPageDialog initialDate="2026-12-24" onClose={() => {}} />);
  expect(screen.getByRole("checkbox", { name: "Include list details" })).toBeChecked();
  expect((await downloadPdf()).lists).toEqual([{ task, items: [item] }]);
});

it("leaves lists out when unchecked, and remembers the choice", async () => {
  const first = render(<PlannerPageDialog initialDate="2026-12-24" onClose={() => {}} />);
  fireEvent.click(screen.getByRole("checkbox", { name: "Include list details" }));
  first.unmount();

  render(<PlannerPageDialog initialDate="2026-12-24" onClose={() => {}} />);
  expect(screen.getByRole("checkbox", { name: "Include list details" })).not.toBeChecked();
  expect((await downloadPdf()).lists).toEqual([]);
  expect(get).not.toHaveBeenCalledWith("/tasks/1/checklist");
});
