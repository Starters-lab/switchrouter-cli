/**
 * Vercel AI SDK (@ai-sdk/openai-compatible) streaming example with SwitchRouter.
 */
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { streamText } from "ai";

const switchrouter = createOpenAICompatible({
  name: "switchrouter",
  baseURL: process.env.SWITCHROUTER_BASE_URL ?? "https://api.switchrouter.dev/v1",
  apiKey: process.env.SWITCHROUTER_API_KEY,
});

async function main() {
  const result = streamText({
    model: switchrouter("deepseek.v3.2"),
    prompt: "Compare prepaid kobo billing vs floating-point USD billing in 4 lines.",
  });

  for await (const chunk of result.textStream) {
    process.stdout.write(chunk);
  }
  process.stdout.write("\n");
}

void main();
