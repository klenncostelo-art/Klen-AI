# Klen Personal AI

A private, local web app that sends a question to your configured AI providers in parallel and shows the first successful answer. You can also choose one provider directly.

## Run locally

1. Install Node.js 18 or newer.
2. Copy `.env.example` to `.env`.
3. Add at least one API key to `.env`. Keys stay on the local server and are never sent to the browser.
4. Run `npm install` once, then `npm start`.
5. Open <http://localhost:3000>.

You can configure Gemini, Groq, OpenRouter, xAI (Grok), DeepSeek, Mistral, OpenAI, Anthropic (Claude), and Cohere. Gemini uses the Interactions API; Cohere uses its v2 Chat API, and the other providers use OpenAI-compatible chat completions. Set the corresponding `*_API_KEY` in `.env`; model names can be overridden with the matching `*_MODEL` variable. Provider API usage may be billed by those services. In fastest mode, requests are sent to every configured provider; the app returns the first successful response and cancels outstanding requests where possible. A provider may still bill for a request it has already received.

Provider names and model choices do not guarantee any particular moderation behavior. Follow the provider's terms and use its service responsibly.

The chat composer supports up to four image, PDF, or plain-text attachments (6 MB total; text files up to 512 KB total). Images and PDFs are sent to compatible providers only: Gemini and Anthropic support both, while OpenAI and xAI support images. Text files are included as text with your prompt. Files are sent only with that message; chat history stores attachment names but not file contents. On mobile, **Camera** opens the device camera when the browser supports capture; camera access requires HTTPS or localhost.

When OpenRouter is configured with `OPENROUTER_API_KEY`, its model menu also offers DeepSeek V4.1 Flash, GLM-5.3, Inkling 2 Mini, Qwen3.8 27B, Qwen3.8 Flash, HY4 Flash, and Gemma 4 31B. Selecting one sends the prompt only to that model through OpenRouter. Availability, model behavior, and pricing are determined by OpenRouter and its model providers; the names do not guarantee any particular moderation behavior. The default OpenRouter model can still be set with `OPENROUTER_MODEL`.

Conversation history is stored in your browser's local storage. Prompts and relevant recent messages are sent to the selected provider(s) to generate answers.

## Install the app

The app is installable from a supported browser when served over HTTPS (Render provides HTTPS) or from `localhost`. Tap **Install app** for device-specific instructions; Chrome and Edge can launch the native install prompt directly. On iPhone or iPad, open the site in Safari and follow the guide to choose **Share → Add to Home Screen**. The app shell can open offline after it has loaded once; sending messages still requires an internet connection. Conversations remain in the browser's local storage and are not synced.

## Android APK

Download the latest APK from [GitHub Releases](https://github.com/klenncostelo-art/Klen-AI/releases/latest/download/klen-personal-ai.apk). If Android blocks the download, allow your browser to install unknown apps, then open the downloaded APK and confirm installation. The Android app opens the hosted Klen service, so an internet connection is required to chat. APK releases are signed debug builds for sideloading, not Play Store packages. They are built by the Android workflow when an `apk-v*` tag is published.

## Deploy to Render

1. Push this project to a private GitHub repository. `.env` is ignored and must never be committed.
2. In Render, choose **New → Blueprint**, connect the repository, and apply `render.yaml`.
3. Add provider API keys as environment variables, or attach a Render Secret File named `klen-personal-ai` to this service with dotenv-style `KEY=value` lines. In production, the server imports only entries ending in `_API_KEY` from that file. If the file is absent, the server logs a warning and falls back to environment variables.
4. Deploy and open the Render URL. The site and AI endpoints are public; chat requests are limited to 10 per IP per minute.

Because the AI endpoints are public, visitors can use the configured provider API keys and may incur charges on your provider accounts. The in-memory chat rate limit is per IP and resets when the service restarts.
