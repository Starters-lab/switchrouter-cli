"""
Native Anthropic Messages SDK (/v1/messages) routed through SwitchRouter.
Works identically with Claude Code and production Python apps.

Run: SWITCHROUTER_API_KEY=sk_sr_... python examples/anthropic-sdk.py
"""
import os
import anthropic

client = anthropic.Anthropic(
    base_url=os.getenv("SWITCHROUTER_ANTHROPIC_URL", "https://api.switchrouter.dev"),
    api_key=os.environ["SWITCHROUTER_API_KEY"],
)

message = client.messages.create(
    model="switchrouter/auto",
    max_tokens=512,
    messages=[
        {"role": "user", "content": "Write a tiny FastAPI healthcheck endpoint."}
    ],
)

print(message.content[0].text)
