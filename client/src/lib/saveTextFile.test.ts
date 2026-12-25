import { saveTextFile } from "./saveTextFile";

const win = window as { showSaveFilePicker?: unknown };

afterEach(() => {
  delete win.showSaveFilePicker;
});

it("writes to the file chosen in the Save dialog", async () => {
  const writable = { write: jest.fn(), close: jest.fn() };
  const picker = jest.fn().mockResolvedValue({ createWritable: async () => writable });
  win.showSaveFilePicker = picker;

  await saveTextFile("ListTemplate.txt", "hello");

  expect(picker).toHaveBeenCalledWith(expect.objectContaining({ suggestedName: "ListTemplate.txt" }));
  expect(writable.write).toHaveBeenCalledWith("hello");
  expect(writable.close).toHaveBeenCalled();
});

it("does nothing when the dialog is cancelled", async () => {
  win.showSaveFilePicker = jest.fn().mockRejectedValue({ name: "AbortError" });
  await expect(saveTextFile("ListTemplate.txt", "hello")).resolves.toBeUndefined();
});

it("passes other failures on", async () => {
  win.showSaveFilePicker = jest.fn().mockRejectedValue(new Error("disk full"));
  await expect(saveTextFile("ListTemplate.txt", "hello")).rejects.toThrow("disk full");
});
