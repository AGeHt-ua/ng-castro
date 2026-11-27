// Стартові дані. УСІ ЦИФРИ — ПРИКЛАД: сім'я виправляє їх в «Адмінці» / «Каталозі»
// за власними спостереженнями на сервері. Координати точок — у відсотках від розміру мапи.

export const SEED = {
  version: 1,
  settings: {
    familyName: "CASTRO",
    mapStyle: "dark",      // стиль карти за замовчуванням: "dark" (мінікарта GTA 5) або "road" (GTAV-Maps); див. js/map.js
    mapImage: "",          // власна картинка карти замість вбудованих стилів (необов'язково)
    // Дві опорні точки «% карти ↔ ігрові X/Y». Перевірено на аеродромі Sandy Shores, маяку Paleto, LSIA, пірсі Del Perro.
    mapCalib: { ax: 13.45, ay: 3.44, aX: -4000, aY: 8000, bx: 78.2, by: 99.53, bX: 4000, bY: -4000 },
    defaultBitesPerHour: 30,
    maxLevel: 15,
  },

  baits: [
    { id: "bread", name: "Хліб", price: 2, icon: "🍞" },
    { id: "worm", name: "Черв'яки", price: 4, icon: "🪱" },
    { id: "mealworm", name: "Борошняні черв'яки", price: 5, icon: "🐛" },
    { id: "corn", name: "Кукурудза", price: 3, icon: "🌽" },
    { id: "shrimp", name: "Креветка", price: 9, icon: "🦐" },
    { id: "squidbait", name: "Шматок кальмара", price: 14, icon: "🦑" },
    { id: "lure", name: "Блешня", price: 25, icon: "🪝" },
  ],

  gear: [
    { id: "rod1", type: "rod", name: "Вудка «Старт»", level: 1, price: 150, power: 1 },
    { id: "rod2", type: "rod", name: "Вудка «Річкова»", level: 4, price: 900, power: 2 },
    { id: "rod3", type: "rod", name: "Спінінг «Шторм»", level: 8, price: 3200, power: 3 },
    { id: "rod4", type: "rod", name: "Морська «Глибина»", level: 12, price: 9500, power: 4 },
    { id: "reel1", type: "reel", name: "Котушка базова", level: 1, price: 80, power: 1 },
    { id: "reel2", type: "reel", name: "Котушка посилена", level: 5, price: 700, power: 2 },
    { id: "reel3", type: "reel", name: "Котушка морська", level: 10, price: 2600, power: 3 },
    { id: "line1", type: "line", name: "Волосінь 0,2", level: 1, price: 30, power: 1 },
    { id: "line2", type: "line", name: "Волосінь 0,35", level: 5, price: 160, power: 2 },
    { id: "line3", type: "line", name: "Шнур плетений", level: 9, price: 600, power: 3 },
    { id: "hook16", type: "hook", name: "Гачок #16", level: 1, price: 10, power: 1 },
    { id: "hook8", type: "hook", name: "Гачок #8", level: 5, price: 40, power: 2 },
    { id: "hook2", type: "hook", name: "Гачок #2", level: 10, price: 120, power: 3 },
    { id: "w15", type: "weight", name: "Грузило 15 г", level: 1, price: 8, power: 1 },
    { id: "w60", type: "weight", name: "Грузило 60 г", level: 6, price: 35, power: 2 },
    { id: "w150", type: "weight", name: "Грузило 150 г", level: 11, price: 90, power: 3 },
  ],

  fish: [
    { id: "roach", name: "Плітка", water: "fresh", level: 1, price: 80, wMin: 0.1, wMax: 0.6, dMin: 0, dMax: 4, baits: ["bread", "mealworm"], rarity: "common", icon: "🐟" },
    { id: "rudd", name: "Краснопірка", water: "fresh", level: 1, price: 80, wMin: 0.1, wMax: 0.5, dMin: 0, dMax: 3, baits: ["bread", "corn"], rarity: "common", icon: "🐟" },
    { id: "minnow", name: "Пічкур", water: "fresh", level: 1, price: 85, wMin: 0.05, wMax: 0.2, dMin: 0, dMax: 2, baits: ["mealworm", "worm"], rarity: "common", icon: "🐟" },
    { id: "perch", name: "Окунь", water: "fresh", level: 3, price: 120, wMin: 0.2, wMax: 1.5, dMin: 1, dMax: 6, baits: ["worm", "lure"], rarity: "common", icon: "🐠" },
    { id: "bream", name: "Лящ", water: "fresh", level: 4, price: 140, wMin: 0.5, wMax: 3, dMin: 2, dMax: 8, baits: ["corn", "worm"], rarity: "common", icon: "🐟" },
    { id: "trout", name: "Форель", water: "fresh", level: 6, price: 210, wMin: 0.5, wMax: 4, dMin: 1, dMax: 5, baits: ["worm", "lure"], rarity: "rare", icon: "🐠" },
    { id: "carp", name: "Короп", water: "fresh", level: 7, price: 260, wMin: 1, wMax: 12, dMin: 2, dMax: 10, baits: ["corn", "bread"], rarity: "rare", icon: "🐡" },
    { id: "pike", name: "Щука", water: "fresh", level: 9, price: 340, wMin: 1, wMax: 15, dMin: 1, dMax: 8, baits: ["lure"], rarity: "rare", icon: "🐊" },
    { id: "catfish", name: "Сом", water: "fresh", level: 13, price: 620, wMin: 5, wMax: 60, dMin: 6, dMax: 20, baits: ["squidbait", "worm"], rarity: "epic", icon: "🐋" },
    { id: "herring", name: "Оселедець", water: "salt", level: 2, price: 100, wMin: 0.1, wMax: 0.6, dMin: 2, dMax: 30, baits: ["shrimp"], rarity: "common", icon: "🐟" },
    { id: "mackerel", name: "Скумбрія", water: "salt", level: 4, price: 150, wMin: 0.2, wMax: 1.5, dMin: 5, dMax: 40, baits: ["shrimp", "lure"], rarity: "common", icon: "🐟" },
    { id: "flounder", name: "Камбала", water: "salt", level: 6, price: 200, wMin: 0.3, wMax: 3, dMin: 10, dMax: 60, baits: ["shrimp", "worm"], rarity: "common", icon: "🫓" },
    { id: "crab", name: "Краб", water: "salt", level: 5, price: 180, wMin: 0.2, wMax: 1.2, dMin: 1, dMax: 25, baits: ["squidbait"], rarity: "common", icon: "🦀" },
    { id: "cod", name: "Тріска", water: "salt", level: 9, price: 320, wMin: 1, wMax: 12, dMin: 20, dMax: 120, baits: ["squidbait", "shrimp"], rarity: "rare", icon: "🐟" },
    { id: "squid", name: "Кальмар", water: "salt", level: 11, price: 420, wMin: 0.5, wMax: 5, dMin: 30, dMax: 200, baits: ["lure"], rarity: "rare", icon: "🦑" },
    { id: "tuna", name: "Тунець", water: "salt", level: 14, price: 900, wMin: 10, wMax: 120, dMin: 50, dMax: 300, baits: ["lure", "squidbait"], rarity: "epic", icon: "🐬" },
  ],

  // Точки лову. fish: склад улову — share = частка клювань (%).
  // x/y — % карти (рахуються з ігрових gx/gy за калібруванням нижче), gx/gy — ігрові координати для довідки.
  spots: [
    { id: "vinewood", name: "Mirror Park Lake", water: "fresh", level: 1, x: 54.64, y: 72.71, r: 3, gx: 1090, gy: -650, depth: "0–20 м",
      fish: [{ id: "roach", share: 40 }, { id: "rudd", share: 34 }, { id: "minnow", share: 26 }], note: "Ліцензії не потрібні" },
    { id: "tataviam", name: "Land Act Reservoir", water: "fresh", level: 3, x: 61.39, y: 66.2, r: 4, gx: 1924, gy: 162, depth: "0–15 м",
      fish: [{ id: "perch", share: 40 }, { id: "bream", share: 35 }, { id: "roach", share: 25 }], note: "" },
    { id: "zancudo", name: "Zancudo River", water: "fresh", level: 6, x: 35.3, y: 46.28, r: 4, gx: -1300, gy: 2650, depth: "1–8 м",
      fish: [{ id: "trout", share: 45 }, { id: "perch", share: 30 }, { id: "carp", share: 25 }], note: "" },
    { id: "alamo", name: "Alamo Sea", water: "fresh", level: 9, x: 56.34, y: 35.07, r: 8, gx: 1300, gy: 4050, depth: "0–45 м",
      fish: [{ id: "carp", share: 40 }, { id: "pike", share: 40 }, { id: "catfish", share: 20 }], note: "Велика водойма, краще з човна" },
    { id: "pacific", name: "Del Perro Beach", water: "salt", level: 2, x: 29.63, y: 77.51, r: 5, gx: -2000, gy: -1250, depth: "0–90 м",
      fish: [{ id: "herring", share: 45 }, { id: "mackerel", share: 35 }, { id: "crab", share: 20 }], note: "" },
    { id: "paleto", name: "Paleto Bay", water: "salt", level: 6, x: 41.61, y: 11.61, r: 6, gx: -520, gy: 6980, depth: "5–150 м",
      fish: [{ id: "flounder", share: 40 }, { id: "cod", share: 35 }, { id: "mackerel", share: 25 }], note: "" },
    { id: "deep", name: "Відкрите море (схід)", water: "salt", level: 11, x: 80.62, y: 55.49, r: 8, gx: 4300, gy: 1500, depth: "50–450 м",
      fish: [{ id: "squid", share: 45 }, { id: "cod", share: 35 }, { id: "tuna", share: 20 }], note: "Тільки з човна" },
  ],

  tours: [],
  catches: [],
  roles: {},     // { discordId: "leader" | "elder" | "member" }
  members: {},   // { discordId: { name, avatar } } — хто заходив на сайт
};

// Тестові «члени сім'ї» для локального режиму (перемикаються у профілі).
export const DEV_USERS = [
  { id: "dev-leader", name: "Leader Castro", avatar: "" },
  { id: "dev-elder", name: "Elder Castro", avatar: "" },
  { id: "dev-member1", name: "Maks Castro", avatar: "" },
  { id: "dev-member2", name: "Oleh Castro", avatar: "" },
];
export const DEV_ROLES = { "dev-leader": "leader", "dev-elder": "elder", "dev-member1": "member", "dev-member2": "member" };
