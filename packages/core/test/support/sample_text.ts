/**
 * Plausible English and Russian text of an exact length, for capacity tests of template
 * slots (03-template.md, "Требования к качеству"). Deterministic.
 */
const CORPUS = {
  en:
    "Revenue grew faster than planned thanks to new enterprise customers and lower churn in every region. " +
    "The team shipped the mobile app, cut onboarding time in half and opened two offices abroad. " +
    "Next quarter we focus on retention, pricing experiments and a simpler setup for small companies. " +
    "Support response time dropped to four hours while satisfaction scores reached a record high.",
  ru:
    "Выручка выросла быстрее плана благодаря новым корпоративным клиентам и снижению оттока во всех регионах. " +
    "Команда выпустила мобильное приложение, вдвое сократила время подключения и открыла два офиса за рубежом. " +
    "В следующем квартале мы сосредоточимся на удержании, экспериментах с ценами и простом запуске для малого бизнеса. " +
    "Время ответа поддержки снизилось до четырёх часов, а оценки удовлетворённости достигли рекорда.",
} as const;

export type Language = keyof typeof CORPUS;

/** Text of exactly `length` characters (no leading or trailing space), starting at word `offset`. */
export function sampleText(length: number, language: Language, offset = 0): string {
  const words = CORPUS[language].split(" ");
  let out = "";
  let i = offset;
  while (out.length < length) {
    out += (out === "" ? "" : " ") + (words[i % words.length] as string);
    i += 1;
  }
  out = out.slice(0, length);
  // A trailing space would not count as text; replace it with a letter.
  return out.endsWith(" ") ? `${out.slice(0, -1)}a` : out;
}

/** `count` list items of `length` characters each. */
export function sampleItems(count: number, length: number, language: Language): string[] {
  return Array.from({ length: count }, (_, i) => sampleText(length, language, i * 3));
}
