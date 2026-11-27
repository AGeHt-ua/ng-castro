// Стартовий каталог контрактів сімʼї — перенесено з ігрового планшета NG (знімки від 27.11.2026).
// Керівництво може змінювати все на сайті. Час — у мілісекундах (Europe/Kyiv на момент знімків).

const t = (iso) => Date.parse(iso);   // "2026-11-28T11:56:00+02:00" → ms

export const CONTRACTS_SEED = {
  meta: { money: 247960, rep: 145, repLabel: "Позитивна" },

  contracts: [
    { id: "antibiotic-1", title: "Природний антибіотик I", issuer: "Humane Labs", sort: 10,
      dialog: "Лабораторії потрібна сировина для антибіотика. Зберіть сироїжки й привезіть мені особисто.",
      goals: [{ name: "Сироїжки", target: 400, unitPrice: 39 }],
      reward: { money: 14000, rep: 5, minMembers: 2, fee: 1000, xp: 50, materials: "" } },
    { id: "antibiotic-2", title: "Природний антибіотик II", issuer: "Humane Labs", sort: 11,
      dialog: "Перша партія пройшла випробування. Тепер потрібні мухомори — з них виділяємо активну речовину.",
      goals: [{ name: "Мухомори", target: 700, unitPrice: 40 }],
      reward: { money: 35000, rep: 10, minMembers: 4, fee: 3000, xp: 90, materials: "1000 медичні" } },
    { id: "antibiotic-3", title: "Природний антибіотик III", issuer: "Humane Labs", sort: 12,
      dialog: "Запускаємо серійне виробництво. Потрібна велика партія моховиків і рідкісні психоделічні гриби для каталізатора.",
      goals: [{ name: "Моховики", target: 1000, unitPrice: 42 }, { name: "Психоделічні гриби", target: 5 }],
      reward: { money: 82000, rep: 20, minMembers: 6, fee: 8000, xp: 150, materials: "2500 медичні, 1000 технічні" } },

    { id: "clean-1", title: "Чисте місто I", issuer: "Мерія", sort: 20,
      dialog: "Комунальники не встигають. Мерія платить сімʼям, які допоможуть вивезти сміття з міста.",
      goals: [{ name: "Вивезене сміття", target: 150 }],
      reward: { money: 11000, rep: 5, minMembers: 2, fee: 1000, xp: 50, materials: "" } },
    { id: "clean-2", title: "Чисте місто II", issuer: "Мерія", sort: 21,
      dialog: "Окрім сміття, на вулицях безпритульні тварини. Потрібно прибрати місто й передати тварин у притулок.",
      goals: [{ name: "Вивезене сміття", target: 400 }, { name: "Здані партії відлову", target: 6 }],
      reward: { money: 31000, rep: 10, minMembers: 4, fee: 3000, xp: 90, materials: "1000 технічні" } },

    { id: "logistics-1", title: "Логістика I", issuer: "Мерія", sort: 30,
      dialog: "Штат відкрив тендер на перевезення. Покажіть, що ваша сімʼя вміє возити вантажі вчасно.",
      goals: [{ name: "Рейси далекобійника", target: 12 }],
      reward: { money: 12000, rep: 5, minMembers: 2, fee: 1000, xp: 50, materials: "" } },
    { id: "logistics-2", title: "Логістика II", issuer: "Мерія", sort: 31,
      dialog: "Тендер ваш. Тепер на вас ще й поштові відправлення — Нова Пошта не справляється з потоком.",
      goals: [{ name: "Рейси далекобійника", target: 25 }, { name: "Оброблені посилки", target: 70 }],
      reward: { money: 34000, rep: 10, minMembers: 4, fee: 3000, xp: 90, materials: "1000 технічні" } },
    { id: "logistics-3", title: "Логістика III", issuer: "Мерія", sort: 32,
      dialog: "Мерія передає вам усю міську логістику: вантажі, пошту й пасажирські перевезення.",
      goals: [{ name: "Рейси далекобійника", target: 50 }, { name: "Оброблені посилки", target: 150 }, { name: "Поїздки таксі", target: 35 }],
      reward: { money: 85000, rep: 20, minMembers: 6, fee: 8000, xp: 150, materials: "2500 технічні, 1000 медичні" } },

    { id: "darkwater-1", title: "Темні води I", issuer: "Порт", sort: 40, job: "fish",
      dialog: "Порту потрібна свіжа риба для експорту. Наловіть і залиште собі — улов зарахую за вагою.",
      goals: [{ name: "Риба, кг", target: 100 }],
      reward: { money: 12500, rep: 5, minMembers: 2, fee: 1000, xp: 50, materials: "" } },
    { id: "darkwater-2", title: "Темні води II", issuer: "Порт", sort: 41, job: "fish",
      dialog: "Покупці задоволені. Збільшуємо поставку — потрібен улов удвічі більший.",
      goals: [{ name: "Риба, кг", target: 300 }],
      reward: { money: 34000, rep: 10, minMembers: 4, fee: 3000, xp: 90, materials: "1000 технічні" } },
    { id: "darkwater-3", title: "Темні води III", issuer: "Порт", sort: 42, job: "fish",
      dialog: "Ви — головний постачальник порту. Велика партія на експорт, без зривів.",
      goals: [{ name: "Риба, кг", target: 650 }],
      reward: { money: 75000, rep: 20, minMembers: 6, fee: 8000, xp: 150, materials: "2500 технічні, 1000 медичні" } },
  ],

  // Стан на момент знімків: коли контракт знову доступний і активний контракт.
  state: {
    "antibiotic-1": { availableAt: t("2026-11-28T11:56:00+02:00") },
    "antibiotic-2": { availableAt: t("2026-11-29T11:57:00+02:00") },
    "antibiotic-3": { availableAt: t("2026-11-30T17:09:00+02:00") },
    "clean-1": { availableAt: t("2026-11-27T21:05:00+02:00") },
    "clean-2": { availableAt: t("2026-11-29T01:30:00+02:00") },
    "logistics-1": { availableAt: t("2026-11-28T14:59:00+02:00") },
    "logistics-2": { availableAt: t("2026-11-28T04:46:00+02:00") },
    "logistics-3": { availableAt: t("2026-11-28T18:35:00+02:00") },
    "darkwater-1": { availableAt: t("2026-11-27T18:04:00+02:00") },
    "darkwater-2": { availableAt: t("2026-11-29T00:15:00+02:00") },
  },
  activeRuns: [
    { contractId: "darkwater-3", startedAt: t("2026-11-27T10:11:00+02:00"), deadline: t("2026-11-30T10:11:00+02:00"), progress: [591] },
  ],
};
