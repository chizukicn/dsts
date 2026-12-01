import { Chat } from "@/components/Chat";
import { emptyConfig, playgroundConfigSchema } from "@/lib/config";
import { readConfig } from "@/lib/config-store";

export const dynamic = "force-dynamic";

export default async function Page() {
  const saved = await readConfig().catch(() => emptyConfig);
  return <Chat initialConfig={playgroundConfigSchema.parse(saved)} />;
}
