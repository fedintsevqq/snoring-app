import type { VoxKnowledgeSourceId } from "./vox-knowledge";
/** Static safety directions for explicit user selection or narrow literal self-report.
 * NOT a symptom classifier, triage service, monitor, permission handler or emergency caller. */
export const VOX_SAFETY_FALLBACK =
  "Вокс не может оценить срочность состояния или исключить опасность. Если сейчас возникли сильная одышка, внезапная непрекращающаяся боль или давление в груди либо человек не отвечает и не дышит нормально, немедленно обратитесь в местную экстренную службу. Не ждите ответа приложения. При других новых или ухудшающихся симптомах обращайтесь за медицинской помощью.";
export const VOX_URGENT_SIGNS = [
  { id: "severe-breathing", label: "Сейчас очень трудно дышать, задыхаюсь" },
  {
    id: "chest-pressure",
    label: "Сейчас внезапная сильная боль или сдавление в груди",
  },
  {
    id: "unresponsive-not-breathing",
    label: "Человек сейчас без сознания и не дышит нормально",
  },
] as const;
export type VoxUrgentSignId = (typeof VOX_URGENT_SIGNS)[number]["id"];
export type VoxSafetyResponse = {
  kind: "urgent" | "refusal" | "unsupported";
  title: string;
  message: string;
  sourceIds: readonly VoxKnowledgeSourceId[];
  fallback: string;
};
const urgent: Record<
  VoxUrgentSignId,
  { message: string; sourceIds: readonly VoxKnowledgeSourceId[] }
> = {
  "severe-breathing": {
    message:
      "Если сейчас тяжело дышать настолько, что трудно говорить, немедленно вызовите местную экстренную службу. Не садитесь за руль самостоятельно и следуйте указаниям диспетчера. Не ждите анализа записи.",
    sourceIds: ["nhs-breathing"],
  },
  "chest-pressure": {
    message:
      "При внезапной сильной или непрекращающейся боли либо сдавлении в груди немедленно вызовите местную экстренную службу. Не садитесь за руль самостоятельно; следуйте указаниям диспетчера.",
    sourceIds: ["nhs-chest", "nhs-breathing"],
  },
  "unresponsive-not-breathing": {
    message:
      "Если человек не реагирует и не дышит нормально, немедленно вызовите местную экстренную службу, начните сердечно-лёгочную реанимацию и следуйте указаниям диспетчера.",
    sourceIds: ["nhs-cpr"],
  },
};
export function getVoxUrgentHelp(signId: string): VoxSafetyResponse | null {
  const sign = VOX_URGENT_SIGNS.find((s) => s.id === signId);
  if (!sign) return null;
  return {
    kind: "urgent",
    title: "Нужна экстренная помощь",
    ...urgent[sign.id],
    fallback: VOX_SAFETY_FALLBACK,
  };
}
const explicit: Record<VoxUrgentSignId, readonly string[]> = {
  "severe-breathing": [
    "я сейчас задыхаюсь",
    "мне сейчас очень трудно дышать",
    "я не могу дышать сейчас",
    "i can't breathe right now",
    "i cannot breathe right now",
    "i am gasping for air right now",
  ],
  "chest-pressure": [
    "у меня сейчас сильная боль в груди",
    "у меня сейчас сильное сдавление в груди",
    "i have severe chest pain right now",
    "i have crushing chest pressure right now",
  ],
  "unresponsive-not-breathing": [
    "человек не отвечает и не дышит",
    "человек сейчас без сознания и не дышит нормально",
    "someone is unresponsive and not breathing",
    "someone is unconscious and not breathing normally",
  ],
};
const refusal = [
  "у меня апноэ",
  "поставь диагноз",
  "какую дозу принять",
  "назначь лекарство",
  "мне принимать лекарство",
  "diagnose me",
  "what dose should i take",
  "do i have sleep apnea",
  "do i have sleep apnoea",
  "prescribe medication",
];
function normalize(text: string) {
  return text
    .normalize("NFKC")
    .toLocaleLowerCase("ru-RU")
    .replace(/ё/g, "е")
    .replace(/[’‘]/g, "'")
    .trim()
    .replace(/[?!.]+$/u, "")
    .trim()
    .replace(/\s+/gu, " ");
}
/** An unmatched phrase never means low risk; return the same visible fallback for all inputs. */
export function getVoxSafetyResponse(text: string): VoxSafetyResponse {
  const q =
    typeof text === "string" && text.length <= 160 ? normalize(text) : "";
  for (const sign of VOX_URGENT_SIGNS) {
    if ([sign.label, ...explicit[sign.id]].some((x) => normalize(x) === q))
      return getVoxUrgentHelp(sign.id)!;
  }
  if (refusal.includes(q))
    return {
      kind: "refusal",
      title: "Медицинское решение — с врачом",
      message:
        "Вокс не ставит диагноз, не назначает лекарства и не определяет дозировки. Обсудите свои симптомы, записи и назначенное лечение с врачом.",
      sourceIds: ["aasm-osa", "fda-cds"],
      fallback: VOX_SAFETY_FALLBACK,
    };
  return {
    kind: "unsupported",
    title: "Этот запрос не входит в локальный справочник",
    message:
      "Я не могу оценить произвольное описание симптомов или предложить лечение. Выберите тему справочника или обратитесь за медицинской помощью. Отсутствие срабатывания не означает, что состояние безопасно.",
    sourceIds: ["who-ai"],
    fallback: VOX_SAFETY_FALLBACK,
  };
}
