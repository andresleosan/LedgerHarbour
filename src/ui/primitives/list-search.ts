const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const plain = (text: string) => fold(text).replace(/£/g, "").replace(/(\d),(?=\d{3}(?!\d))/g, "$1");

/** "1.234,50" and "£1,234.50" are the same amount for who looks for it. */
function word(text: string): string {
  const number = /^£?\d[\d.,]*$/.test(text) ? text.replace("£", "") : null;
  if (number === null) return plain(text);
  const comma = /,(\d{1,2})$/.exec(number);
  return comma ? `${number.slice(0, -comma[0].length).replace(/[.,]/g, "")}.${comma[1]}` : plain(number);
}

/** Every word typed is somewhere in the row, whatever its accents and capitals. */
export function matchesSearch(row: string, query: string): boolean {
  const text = plain(row);
  return query.trim().split(/\s+/).filter(Boolean).every((part) => text.includes(word(part)));
}
