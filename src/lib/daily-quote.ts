import type { UserProfile } from "./recordings";

const DAILY_QUOTES = [
  "Отдых — не награда за продуктивность, а важная часть заботы о себе.",
  "Небольшие спокойные привычки со временем складываются в большую поддержку.",
  "Сегодня достаточно сделать один добрый шаг навстречу отдыху.",
  "Пусть вечер будет мягким, а ожидания от себя — бережными.",
  "Ваш путь к хорошему отдыху не обязан быть похожим на чей-то ещё.",
  "Пауза тоже помогает двигаться вперёд.",
  "Начните с простого: замедлитесь и дайте себе время на отдых.",
] as const;

export function getDailyMotivationalQuote(
  dateKey: string,
  profile: Pick<UserProfile, "name" | "setupComplete">,
) {
  const identity = profile.name.trim().toLocaleLowerCase("ru-RU");
  const seed = `${dateKey}:${identity}:${profile.setupComplete ? "profile" : "guest"}`;
  let hash = 2166136261;
  for (const character of seed) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  const quote = DAILY_QUOTES[(hash >>> 0) % DAILY_QUOTES.length];
  return {
    quote,
    greeting: profile.name.trim() || "Для вас",
    personalized: profile.setupComplete,
  };
}
