# Klen Personal AI

A private, local web app that sends a question to your configured AI providers in parallel and shows the first successful answer. You can also choose one provider directly.

## Run locally

1. Install Node.js 18 or newer.
2. Copy `.env.example` to `.env`.
3. Add at least one API key to `.env`. Keys stay on the local server and are never sent to the browser.
4. Run `npm install` once, then `npm start`.
5. Open <http://localhost:3000>.

You can configure Gemini, Groq, OpenRouter, Anonymous (OneAI), xAI (Grok), DeepSeek, Mistral, OpenAI, Anthropic (Claude), and Cohere. Gemini uses the Interactions API; Cohere uses its v2 Chat API, and the other providers use OpenAI-compatible chat completions. Set the corresponding `*_API_KEY` in `.env`; model names can be overridden with the matching `*_MODEL` variable. Anonymous (OneAI) uses `ONEAIAPIKEY_API_KEY` and defaults to `claude-sonnet-5-5`; entering `/Anonymous` as a standalone message selects it until you choose another provider. This shortcut is handled locally and is not sent as a prompt. Provider API usage may be billed by those services. In fastest mode, requests are sent to every configured provider; the app returns the first successful response and cancels outstanding requests where possible. A provider may still bill for a request it has already received.

Provider names and model choices do not guarantee any particular moderation behavior. Follow the provider's terms and use its service responsibly.

The chat composer supports up to four image, PDF, or plain-text attachments (6 MB total; text files up to 512 KB total). Images and PDFs are sent to compatible providers only: Gemini and Anthropic support both, while OpenAI and xAI support images. Text files are included as text with your prompt. Files are sent only with that message; chat history stores attachment names but not file contents. On mobile, **Camera** opens the device camera when the browser supports capture; camera access requires HTTPS or localhost.

When OpenRouter is configured with `OPENROUTER_API_KEY`, its model menu also offers DeepSeek V4.1 Flash, GLM-5.3, Inkling 2 Mini, Qwen3.8 27B, Qwen3.8 Flash, HY4 Flash, and Gemma 4 31B. Selecting one sends the prompt only to that model through OpenRouter. Availability, model behavior, and pricing are determined by OpenRouter and its model providers; the names do not guarantee any particular moderation behavior. The default OpenRouter model can still be set with `OPENROUTER_MODEL`.

Conversation history is stored in your browser's local storage. Prompts and relevant recent messages are sent to the selected provider(s) to generate answers.

## Deploy to Render

1. Push this project to a private GitHub repository. `.env` is ignored and must never be committed.
2. In Render, choose **New → Blueprint**, connect the repository, and apply `render.yaml`.
3. In the Render service's environment settings, set `SITE_PASSWORD` to a unique password of at least 16 characters. Render generates `SESSION_SECRET` from the blueprint.
4. Add provider API keys as environment variables, or attach a Render Secret File named `klen-personal-ai` to this service with dotenv-style `KEY=value` lines. In production, the server imports only entries ending in `_API_KEY` from that file; keep passwords and session secrets in Render's environment settings. If the file is absent, the server logs a warning and falls back to environment variables.
5. Deploy and open the Render URL. The app requires the site password, limits sign-in attempts to 5 per IP per 15 minutes, and limits chat requests to 20 per IP per minute.

The in-memory rate limits reset when the service restarts and are per instance. Sign-in is limited to 5 attempts per IP per 15 minutes; chats are limited to 10 requests per IP per minute. Do not remove the password or rate limits on a public deployment.
