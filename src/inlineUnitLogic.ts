/** 数字と単位、日付、時刻を途中で折らないための区切り。 */
export function inlineUnitParts(text: string): { text: string; keep: boolean }[] {
  const pattern = /(?:約|¥)?\d[\d,]*(?:[-〜]\d[\d,]*)?(?:年\d{1,2}月\d{1,2}日|年\d{1,2}月|月\d{1,2}日|年|月|日|巻|冊|話|号|円|:\d{2})?(?:（[^）]+）)?(?:巻)?/g;
  const parts: { text: string; keep: boolean }[] = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const at = match.index;
    if (at > last) parts.push({ text: text.slice(last, at), keep: false });
    parts.push({ text: match[0], keep: true });
    last = at + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), keep: false });
  return parts;
}
