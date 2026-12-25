import { parseListFile } from "./lib/listImport";

describe("parseListFile", () => {
  it("reads the name, then one item per line after the divider", () => {
    expect(parseListFile("Groceries\n---\nMilk\nEggs\n")).toEqual({
      ok: true,
      name: "Groceries",
      items: ["Milk", "Eggs"],
    });
  });

  it("copes with Windows line endings, a byte order mark and stray spaces", () => {
    expect(parseListFile("\uFEFF  Groceries \r\n---\r\n  Milk  \r\n")).toEqual({
      ok: true,
      name: "Groceries",
      items: ["Milk"],
    });
  });

  it("rejects an empty file", () => {
    expect(parseListFile("")).toMatchObject({ ok: false });
  });
});
