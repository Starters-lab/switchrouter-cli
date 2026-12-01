/**
 * Drop-in OpenAI SDK example routed through SwitchRouter.
 * Swap two lines (baseURL + apiKey) to unlock multi-provider failover & NGN billing.
 *
 * Run: SWITCHROUTER_API_KEY=sk_sr_... npx tsx examples/openai-sdk.ts
 */
import OpenAI from "openai";

const client = new OpenAI({
  baseURL: process.env.SWITCHROUTER_BASE_URL ?? "https://api.switchrouter.dev/v1",
  apiKey: process.env.SWITCHROUTER_API_KEY,
  defaultHeaders: {
    "X-Title": "My TypeScript App",
  },
});

async function main() {
  const response = await client.chat.completions.create({
    model: "deepseek.v3.2",
    messages: [
      { role: "system", content: "You are a concise backend engineer." },
      { role: "user", content: "Explain prompt caching economics in 3 bullets." },
    ],
  });

  console.log(response.choices[0]?.message?.content);
}

void main();
