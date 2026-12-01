import { getTranslations } from "next-intl/server";
import Link from "next/link";

export default async function NotFound() {
  const t = await getTranslations("Controls");
  return (
    <main className="grid h-full place-content-center gap-3 text-center">
      <h1 className="text-xl font-semibold">{t("notFound")}</h1>
      <Link className="underline" href="/">{t("goHome")}</Link>
    </main>
  );
}
