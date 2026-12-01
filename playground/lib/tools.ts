import { defineTool } from "@dsts/core";
import { getLocale, getTranslations } from "next-intl/server";
import { z } from "zod";

let memoryValue: string | null = null;

export const writeMemory = defineTool("writeMemory", {
  description: "Write text to the playground's temporary memory slot, replacing the previous value.",
  parameters: z.strictObject({ value: z.string() })
}, ({ value }) => {
  memoryValue = value;
  return { value };
});

export const readMemory = defineTool("readMemory", {
  description: "Read the playground's temporary memory slot. Returns null if nothing has been written.",
  parameters: z.strictObject({})
}, () => ({ value: memoryValue }));

const weatherCatalog = [
  { id: "beijing", names: ["beijing", "北京"], tempC: 12, condition: "clear", humidity: 35 },
  { id: "shanghai", names: ["shanghai", "上海"], tempC: 18, condition: "cloudy", humidity: 62 },
  { id: "tokyo", names: ["tokyo", "东京"], tempC: 16, condition: "rain", humidity: 78 },
  { id: "newYork", names: ["new york", "纽约"], tempC: 9, condition: "windy", humidity: 48 },
  { id: "london", names: ["london", "伦敦"], tempC: 11, condition: "foggy", humidity: 84 },
  { id: "singapore", names: ["singapore", "新加坡"], tempC: 31, condition: "thunderstorms", humidity: 80 }
] as const;

function mockLatency(minMs: number, maxMs: number): Promise<void> {
  const ms = minMs + Math.floor(Math.random() * (maxMs - minMs + 1));
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export const getCurrentTime = defineTool("getCurrentTime", {
  description: "Get the current date and time. Optionally pass an IANA timezone such as Asia/Shanghai.",
  parameters: z.strictObject({
    timezone: z.string().trim().min(1).optional()
  })
}, async ({ timezone }) => {
  await mockLatency(150, 750);
  const now = new Date();
  const zone = timezone ?? "UTC";
  const locale = await getLocale();
  try {
    return {
      iso: now.toISOString(),
      timezone: zone,
      display: new Intl.DateTimeFormat(locale, {
        timeZone: zone,
        dateStyle: "full",
        timeStyle: "medium"
      }).format(now),
      mock: true
    };
  } catch {
    const t = await getTranslations("Demo");
    return {
      iso: now.toISOString(),
      timezone: "UTC",
      display: now.toISOString(),
      error: t("unsupportedTimezone", { zone }),
      mock: true
    };
  }
});

export const getWeather = defineTool("getWeather", {
  description: "Get mock weather for a city. Examples: Beijing, Shanghai, Tokyo, New York, London, Singapore.",
  parameters: z.strictObject({
    city: z.string().trim().min(1)
  })
}, async ({ city }) => {
  await mockLatency(500, 1500);
  const t = await getTranslations("Demo");
  const normalizedCity = city.trim().toLowerCase();
  const hit = weatherCatalog.find(({ names }: { names: readonly string[] }) => names.includes(normalizedCity));
  if (hit) {
    return {
      city: t(`cities.${hit.id}`),
      tempC: hit.tempC,
      condition: t(`conditions.${hit.condition}`),
      humidity: hit.humidity,
      mock: true
    };
  }
  return {
    city,
    tempC: 22,
    condition: t("conditions.partlyCloudy"),
    humidity: 55,
    note: t("unknownCity"),
    mock: true
  };
});
