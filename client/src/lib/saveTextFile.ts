// The File System Access API, which TypeScript's DOM types don't include.
type SaveFilePicker = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<{
  createWritable: () => Promise<{ write: (data: string) => Promise<void>; close: () => Promise<void> }>;
}>;

// Saves text as a file. Where the browser has a "Save as" dialog (Chrome,
// Edge), the user picks the name and folder there. Elsewhere (Safari, Firefox,
// phones) a page can't open one, so it's a normal download under
// `suggestedName`, and the browser's own settings decide where it goes.
export async function saveTextFile(suggestedName: string, text: string): Promise<void> {
  const picker = (window as { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker;
  if (picker) {
    try {
      const handle = await picker.call(window, {
        suggestedName,
        types: [{ description: "Text file", accept: { "text/plain": [".txt"] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(text);
      await writable.close();
    } catch (err) {
      // Closing the dialog isn't a failure.
      if ((err as { name?: string }).name !== "AbortError") throw err;
    }
    return;
  }
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = suggestedName;
  link.click();
  URL.revokeObjectURL(url);
}
