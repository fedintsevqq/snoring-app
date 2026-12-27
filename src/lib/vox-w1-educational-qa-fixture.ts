// Synthetic non-medical fixture only. Never copy real W1 documents into this module.
export const SYNTHETIC_W1_QA_FIXTURE = {
  schema: "vox.w1.bilingual.editorial/1",
  editorialStatus: "FINAL_V1",
  reviewStatus: "AI_GENERATED_UNREVIEWED",
  trainingEligible: false,
  clinicalRagEligible: false,
  evaluationEligible: false,
  productionEnabled: false,
  publicDisplayApproved: false,
  independentReview: false,
  rightsApproved: false,
  scope: "SYNTHETIC DEVELOPMENT FIXTURE ONLY",
  languages: ["ru", "en"],
  authored: "2000-01-01",
  sections: [
    {
      ru: "Синтетическая секция QA",
      en: "Synthetic QA section",
    },
  ],
  notices: {
    general: {
      ru: "Только демонстрация интерфейса. Это не медицинские сведения.",
      en: "Interface demonstration only. This is not medical information.",
    },
    preview: {
      ru: "Учебный пример QA, не проверенный медицинскими экспертами.",
      en: "QA educational example, not independently medically reviewed.",
    },
  },
  credits: {
    NLM: "Synthetic attribution placeholder; no source content used.",
  },
  sources: {
    A01: {
      id: "A01",
      reference:
        "Synthetic reference; URL example only, not a medical evidence citation.",
      url: "https://medlineplus.gov/",
      date: "2000-01-01",
      checked: "2000-01-01",
      doi: null,
      creditKey: "NLM",
      copyright: null,
      termsUrl: "https://medlineplus.gov/aboutmedlineplus.html",
      originMetadataHash:
        "0000000000000000000000000000000000000000000000000000000000000000",
    },
  },
  cards: [
    {
      id: "QA-DEMO",
      version: "QA-ONLY",
      number: 1,
      group: 0,
      topicCandidate: "qa-fixture",
      topicConfirmed: false,
      title: {
        ru: "Синтетическая карточка QA",
        en: "Synthetic QA card",
      },
      claims: [
        {
          id: "QA-CLAIM-1",
          text: {
            ru: "Синтетический текст для проверки переключения языка. Не содержит медицинских сведений.",
            en: "Synthetic text for testing language switching. Contains no medical information.",
          },
          sourceIds: ["A01"],
          textSha256: {
            ru: "625aefd538014e0406b39d5abd7a108518f9a2c5f05272af098741c42e5de8b6",
            en: "0e089c1d4c5a244542396fb5fd73f7bed2967a0bfc971aadf3809bff6d6313ee",
          },
        },
      ],
      sources: ["A01"],
      credits: ["NLM"],
      noticeKeys: ["general"],
      editorialStatus: "FINAL_V1",
      reviewStatus: "AI_GENERATED_UNREVIEWED",
      trainingEligible: false,
      clinicalRagEligible: false,
      evaluationEligible: false,
      productionEnabled: false,
      publicDisplayApproved: false,
      independentReview: false,
      rightsApproved: false,
      reviewSha256:
        "0000000000000000000000000000000000000000000000000000000000000000",
    },
  ],
};
