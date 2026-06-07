# Barbot Adoption Plan

This repo uses Barbot as account, entitlement, usage, and OpenAI-compatible gateway control plane.

Required env:

- BARBOT_URL or BARBOT_BASE_URL
- BARBOT_API_KEY
- BARBOT_PRODUCT or BARBOT_PRODUCT_CODE
- BARBOT_GATEWAY_PRODUCT
- BARBOT_GATEWAY_BASE_URL
- BARBOT_AUTH_URL
- BARBOT_OPENAI_BASE_URL
- BARBOT_OPENAI_MODELS

Verification:

1. Build packages/agent.
2. Build packages/coding-agent.
3. Build packages/web-ui.
4. Run barbot-adopt verify with profile pi-agent.
5. In Pi terminal, run /login barbot-harvey and select a Barbot/Harvey model.
6. Run the web-ui example BFF chat smoke test with an Authorization token.
