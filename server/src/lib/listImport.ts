// The text file behind "Import list":
//
//   List name (becomes the task description)
//   ---
//   First item
//   Second item
export type ParsedList =
  | { ok: true; name: string; items: string[] }
  // `error` is shown to the user as is.
  | { ok: false; error: string };

export function parseListFile(text: string): ParsedList {
  // Drops the byte order mark some Windows editors add, and takes any line ending.
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/).map((line) => line.trim());

  // Blank lines are skipped, a line of only dashes is the divider, and the last
  // line above it is the name.
  let isOk = true;
  let items: string[] = [];
  let dividerFound: boolean = false;
  let listName = 'New List';
  let errMessage: string = "";

  if(lines.every((line) => line === "")) {
    isOk = false;
    errMessage = "Empty file detected. Nothing imported."
  }
  
  if(isOk) {
    for (const line of lines) {
      if (line.length > 0) {
        if (isAllChar(line, "-")) {
          dividerFound = true;
        } else {
          if (!dividerFound) {
            listName = line;
          } else {
            items.push(line);
          }
        }
      }
    }
  }

  if(! dividerFound) {
    isOk = false;
    errMessage = "No list items found (missing --- divider?). Nothing imported."
  }

  if(isOk) {
    return { ok: true, name: listName, items: items};
  } else {
    return { ok: false, error: errMessage };
  }
    

}

const isAllChar = (str: string, char: string): boolean => {
  if (str.length === 0) return false; // Optional: decide how to handle empty strings
  return [...str].every((c) => c === char);
};
