// Alexa allows one open-ended slot per utterance and no other slot beside it,
// so the day and the list name arrive mixed into one phrase. These helpers
// take that phrase apart. Dates are YYYY-MM-DD in the speaker's time zone.

export const SEARCH_DAYS = 7;

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

// How a list name is compared: case, punctuation, a leading article and the
// word "list" don't count.
export function normalizeName(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .split(/\s+/)
    .filter((word, i) => word && word !== "list" && !(i === 0 && ["a", "an", "the", "my"].includes(word)))
    .join(" ");
}

// How an item is compared when looking for one already on the list: case,
// punctuation, spacing and a leading "a", "an", "the" or "some" don't count.
export function itemKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .split(/\s+/)
    .filter(Boolean)
    .join(" ")
    .replace(/^(a|an|the|some) /, "");
}

// "packing for Friday" -> { name: "packing", date: <the coming Friday> }.
export function parseNewList(phrase: string, today: string): { name: string; date: string; dayWord: string } {
  const trimmed = phrase.trim();
  const match = /^(.*?)\s+(?:for|on)\s+(?:next\s+|this\s+)?(today|tomorrow|[a-z]+day)$/i.exec(trimmed);
  if (match) {
    const word = match[2].toLowerCase();
    const weekday = WEEKDAYS.indexOf(word);
    let offset: number | null = null;
    if (word === "today") offset = 0;
    else if (word === "tomorrow") offset = 1;
    else if (weekday >= 0) offset = (weekday - new Date(`${today}T00:00:00.000Z`).getUTCDay() + 7) % 7;
    if (offset !== null) {
      const dayWord = weekday >= 0 ? word[0].toUpperCase() + word.slice(1) : word;
      return { name: match[1], date: addDays(today, offset), dayWord };
    }
  }
  return { name: trimmed, date: today, dayWord: "today" };
}

// Every way "sunscreen to the packing list" could divide into item and list
// name, rightmost first so "ticket to Boston to packing" keeps its own "to".
export function addSplits(phrase: string): { item: string; name: string }[] {
  const words = phrase.trim().split(/\s+/);
  const splits: { item: string; name: string }[] = [];
  for (let i = words.length - 2; i > 0; i--) {
    if (["to", "on"].includes(words[i].toLowerCase())) {
      splits.push({ item: words.slice(0, i).join(" "), name: words.slice(i + 1).join(" ") });
    }
  }
  return splits;
}
