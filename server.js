import express from "express";
import dotenv from "dotenv";
import { existsSync, readFileSync } from "node:fs";
import { createHmac, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

dotenv.config();
if (process.env.NODE_ENV === "production") {
  const renderSecretFile = "/etc/secrets/klen-personal-ai";
  if (existsSync(renderSecretFile)) {
    const renderSecrets = dotenv.parse(readFileSync(renderSecretFile, "utf8"));
    for (const [key, value] of Object.entries(renderSecrets)) {
      if (key.endsWith("_API_KEY") && !process.env[key]) {
        process.env[key] = value;
      }
    }
  } else {
    console.warn(`Render Secret File not found at ${renderSecretFile}; provider keys must be set as Render environment variables.`);
  }
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const REQUEST_TIMEOUT_MS = Math.max(1000, Number(process.env.REQUEST_TIMEOUT_MS) || 25000);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IS_PRODUCTION = process.env.NODE_ENV === "production";
const SITE_PASSWORD = process.env.SITE_PASSWORD || "";
const SESSION_SECRET = process.env.SESSION_SECRET || "";
const AUTH_ENABLED = Boolean(SITE_PASSWORD && SESSION_SECRET);
const SESSION_COOKIE = "klen_session";
const SESSION_DURATION_SECONDS = 12 * 60 * 60;
const MAX_ATTACHMENTS = 4;
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_ATTACHMENT_BYTES = 6 * 1024 * 1024;
const MAX_TEXT_ATTACHMENT_BYTES = 256 * 1024;
const MAX_TOTAL_TEXT_ATTACHMENT_BYTES = 512 * 1024;

if (IS_PRODUCTION && (!SITE_PASSWORD || SITE_PASSWORD.length < 16 || SESSION_SECRET.length < 32)) {
  throw new Error("Production requires SITE_PASSWORD (16+ characters) and SESSION_SECRET (32+ characters).");
}
if (Boolean(SITE_PASSWORD) !== Boolean(SESSION_SECRET)) {
  throw new Error("Set both SITE_PASSWORD and SESSION_SECRET, or leave both unset for local development.");
}

app.disable("x-powered-by");
if (IS_PRODUCTION) app.set("trust proxy", 1);
app.use(express.json({ limit: "12mb" }));
app.use(express.static(path.join(__dirname, "public")));

function safeEqual(left, right) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function sessionSignature(expiresAt) {
  return createHmac("sha256", SESSION_SECRET).update(expiresAt).digest("base64url");
}

function createSessionToken() {
  const expiresAt = String(Math.floor(Date.now() / 1000) + SESSION_DURATION_SECONDS);
  return `${expiresAt}.${sessionSignature(expiresAt)}`;
}

function isAuthenticated(req) {
  if (!AUTH_ENABLED) return !IS_PRODUCTION;
  const cookie = req.headers.cookie?.split(";")
    .map(part => part.trim())
    .find(part => part.startsWith(`${SESSION_COOKIE}=`));
  if (!cookie) return false;

  const token = cookie.slice(SESSION_COOKIE.length + 1);
  const [expiresAt, signature] = token.split(".");
  if (!expiresAt || !signature || Number(expiresAt) <= Math.floor(Date.now() / 1000)) return false;
  return safeEqual(signature, sessionSignature(expiresAt));
}

function sessionCookie(token, maxAge) {
  const secure = IS_PRODUCTION ? " Secure;" : "";
  return `${SESSION_COOKIE}=${token}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${maxAge};${secure}`;
}

function rateLimit({ limit, windowMs }) {
  const clients = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip || "unknown";
    let client = clients.get(key);
    if (!client || client.resetAt <= now) {
      client = { count: 0, resetAt: now + windowMs };
      clients.set(key, client);
    }

    if (client.count >= limit) {
      res.set("Retry-After", String(Math.ceil((client.resetAt - now) / 1000)));
      return res.status(429).json({ error: "Too many attempts. Please wait and try again." });
    }

    client.count++;
    if (clients.size > 10000) {
      for (const [clientIp, entry] of clients) {
        if (entry.resetAt <= now) clients.delete(clientIp);
      }
    }
    return next();
  };
}

function requireAuthentication(req, res, next) {
  if (!isAuthenticated(req)) {
    return res.status(401).json({ error: "Enter the site password to continue." });
  }
  return next();
}

function validateAttachments(attachments) {
  if (attachments === undefined) return [];
  if (!Array.isArray(attachments) || attachments.length > MAX_ATTACHMENTS) {
    throw new Error(`Attach up to ${MAX_ATTACHMENTS} files.`);
  }

  const allowedTypes = new Set([
    "image/jpeg",
    "image/png",
    "image/gif",
    "image/webp",
    "application/pdf",
    "text/plain"
  ]);
  let totalBytes = 0;
  let totalTextBytes = 0;

  return attachments.map(attachment => {
    if (!attachment || typeof attachment.name !== "string" ||
        typeof attachment.mimeType !== "string" || typeof attachment.data !== "string" ||
        attachment.name.length > 180 || !allowedTypes.has(attachment.mimeType) ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(attachment.data)) {
      throw new Error("One or more attachments are invalid or unsupported.");
    }

    const bytes = Buffer.from(attachment.data, "base64");
    const maxBytes = attachment.mimeType === "text/plain" ? MAX_TEXT_ATTACHMENT_BYTES : MAX_ATTACHMENT_BYTES;
    if (!bytes.length || bytes.length > maxBytes) {
      throw new Error(`${attachment.name} is empty or exceeds the file size limit.`);
    }
    totalBytes += bytes.length;
    if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
      throw new Error("Attachments must total 6 MB or less.");
    }

    if (attachment.mimeType === "application/pdf" && bytes.subarray(0, 5).toString() !== "%PDF-") {
      throw new Error(`${attachment.name} is not a valid PDF file.`);
    }
    if (attachment.mimeType.startsWith("image/")) {
      const signatureMatches = {
        "image/jpeg": bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
        "image/png": bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")),
        "image/gif": ["GIF87a", "GIF89a"].includes(bytes.subarray(0, 6).toString()),
        "image/webp": bytes.subarray(0, 4).toString() === "RIFF" &&
          bytes.subarray(8, 12).toString() === "WEBP"
      }[attachment.mimeType];
      if (!signatureMatches) throw new Error(`${attachment.name} is not a valid ${attachment.mimeType} image.`);
    }
    if (attachment.mimeType === "text/plain") {
      totalTextBytes += bytes.length;
      if (totalTextBytes > MAX_TOTAL_TEXT_ATTACHMENT_BYTES) {
        throw new Error("Text attachments must total 512 KB or less.");
      }
      try {
        attachment.text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        throw new Error(`${attachment.name} must be a UTF-8 text file.`);
      }
    }
    return { ...attachment, bytes };
  });
}

const loginRateLimit = rateLimit({ limit: 5, windowMs: 15 * 60 * 1000 });
const chatRateLimit = rateLimit({ limit: 10, windowMs: 60 * 1000 });

app.get("/api/health", (_req, res) => res.json({ ok: true }));

app.get("/api/auth", (req, res) => {
  res.json({ required: AUTH_ENABLED, authenticated: isAuthenticated(req) });
});

app.post("/api/login", loginRateLimit, (req, res) => {
  if (!AUTH_ENABLED) return res.json({ authenticated: true });
  const password = req.body?.password;
  if (typeof password !== "string" || password.length > 256 || !safeEqual(password, SITE_PASSWORD)) {
    return res.status(401).json({ error: "That password didn't match." });
  }

  res.set("Set-Cookie", sessionCookie(createSessionToken(), SESSION_DURATION_SECONDS));
  return res.json({ authenticated: true });
});

app.post("/api/logout", (_req, res) => {
  res.set("Set-Cookie", sessionCookie("", 0));
  return res.json({ authenticated: false });
});

async function requestJson(url, options, provider, signal) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const abortRequest = () => controller.abort();
  signal.addEventListener("abort", abortRequest, { once: true });

  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error(`${provider} returned an unreadable response (HTTP ${response.status}).`);
    }

    if (!response.ok) {
      const message = data.error?.message || data.message;
      throw new Error(typeof message === "string" ? message : `${provider} request failed (HTTP ${response.status}).`);
    }
    return data;
  } catch (error) {
    if (controller.signal.aborted && !signal.aborted) {
      throw new Error(`${provider} timed out after ${REQUEST_TIMEOUT_MS / 1000} seconds.`);
    }
    if (signal.aborted) throw new Error("Request cancelled.");
    throw error;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", abortRequest);
  }
}

function openAiCompatible({
  name, label, model, key, url, headers = {}, extra = {}, models = [],
  supportsImages = false, supportsDocuments = false
}) {
  return {
    name,
    label,
    model,
    models,
    supportsImages,
    supportsDocuments,
    ready: () => Boolean(process.env[key]),
    async ask(messages, signal, modelOverride, attachments = []) {
      const requestModel = modelOverride || model;
      const images = attachments.filter(attachment => attachment.mimeType.startsWith("image/"));
      const requestMessages = images.length
        ? messages.map((message, index) => index === messages.length - 1
          ? {
            ...message,
            content: [
              { type: "text", text: message.content },
              ...images.map(image => ({
                type: "image_url",
                image_url: { url: `data:${image.mimeType};base64,${image.data}` }
              }))
            ]
          }
          : message)
        : messages;
      const data = await requestJson(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env[key]}`,
          "Content-Type": "application/json",
          ...headers
        },
        body: JSON.stringify({ model: requestModel, messages: requestMessages, ...extra })
      }, label, signal);
      const answer = data.choices?.[0]?.message?.content;
      if (typeof answer !== "string" || !answer.trim()) {
        throw new Error(`${label} did not return a text answer.`);
      }
      return answer.trim();
    }
  };
}

const OPENROUTER_MODELS = [
  { id: "deepseek/deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash" },
  { id: "z-ai/glm-5.3", label: "GLM-5.3" },
  { id: "thinkingmachines/inkling-2-mini", label: "Inkling 2 Mini" },
  { id: "qwen/qwen3.8-27b", label: "Qwen3.8 27B" },
  { id: "qwen/qwen3.8-flash", label: "Qwen3.8 Flash" },
  { id: "tencent/hy4-flash", label: "HY4 Flash" },
  { id: "google/gemma-4-31b-it", label: "Gemma 4 31B" }
];

const providers = [
  {
    name: "gemini",
    label: "Gemini",
    model: process.env.GEMINI_MODEL || "gemini-3.8-flash",
    supportsImages: true,
    supportsDocuments: true,
    ready: () => Boolean(process.env.GEMINI_API_KEY),
    async ask(messages, signal, _modelOverride, attachments = []) {
      const transcript = messages.map(({ role, content }) => {
        const speaker = role === "system" ? "Instructions" : role === "assistant" ? "Assistant" : "User";
        return `${speaker}: ${content}`;
      }).join("\n\n");
      const input = attachments.length
        ? [
          { type: "text", text: transcript },
          ...attachments.map(attachment => attachment.mimeType === "application/pdf"
            ? { type: "document", data: attachment.data, mime_type: attachment.mimeType }
            : { type: "image", data: attachment.data, mime_type: attachment.mimeType })
        ]
        : transcript;
      const data = await requestJson(
        "https://generativelanguage.googleapis.com/v1beta/interactions",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": process.env.GEMINI_API_KEY
          },
          body: JSON.stringify({
            model: this.model,
            input,
            store: false
          })
        },
        this.label,
        signal
      );
      const answer = data.steps
        ?.filter(step => step.type === "model_output")
        .flatMap(step => step.content || [])
        .filter(part => part.type === "text")
        .map(part => part.text || "")
        .join("")
        .trim();
      if (!answer) throw new Error("Gemini did not return a text answer.");
      return answer;
    }
  },
  openAiCompatible({
    name: "groq",
    label: "Groq",
    model: process.env.GROQ_MODEL || "openai/gpt-oss-20b",
    key: "GROQ_API_KEY",
    url: "https://api.groq.com/openai/v1/chat/completions"
  }),
  openAiCompatible({
    name: "openrouter",
    label: "OpenRouter",
    model: process.env.OPENROUTER_MODEL || "openrouter/auto",
    key: "OPENROUTER_API_KEY",
    url: "https://openrouter.ai/api/v1/chat/completions",
    models: OPENROUTER_MODELS,
    headers: {
      "HTTP-Referer": "http://localhost:3000",
      "X-Title": "K.L.E.N Personal AI"
    }
  }),
  openAiCompatible({
    name: "oneai",
    label: "Anonymous (OneAI)",
    model: process.env.ONEAIAPIKEY_MODEL || "claude-sonnet-5-5",
    key: "ONEAIAPIKEY_API_KEY",
    url: "https://api.oneaiapikey.com/v1/chat/completions"
  }),
  openAiCompatible({
    name: "xai",
    label: "xAI (Grok)",
    model: process.env.XAI_MODEL || "grok-4.7",
    key: "XAI_API_KEY",
    url: "https://api.x.ai/v1/chat/completions",
    supportsImages: true
  }),
  openAiCompatible({
    name: "deepseek",
    label: "DeepSeek",
    model: process.env.DEEPSEEK_MODEL || "deepseek-flash",
    key: "DEEPSEEK_API_KEY",
    url: "https://api.deepseek.com/chat/completions"
  }),
  openAiCompatible({
    name: "mistral",
    label: "Mistral",
    model: process.env.MISTRAL_MODEL || "mistral-small-latest",
    key: "MISTRAL_API_KEY",
    url: "https://api.mistral.ai/v1/chat/completions"
  }),
  openAiCompatible({
    name: "openai",
    label: "OpenAI",
    model: process.env.OPENAI_MODEL || "gpt-4o-mini",
    key: "OPENAI_API_KEY",
    url: "https://api.openai.com/v1/chat/completions",
    supportsImages: true
  }),
  {
    name: "anthropic",
    label: "Anthropic",
    model: process.env.ANTHROPIC_MODEL || "claude-3-5-haiku-latest",
    supportsImages: true,
    supportsDocuments: true,
    ready: () => Boolean(process.env.ANTHROPIC_API_KEY),
    async ask(messages, signal, _modelOverride, attachments = []) {
      const system = messages.find(message => message.role === "system")?.content || "";
      const requestMessages = messages
        .filter(message => message.role !== "system")
        .map((message, index, history) => {
          if (index !== history.length - 1 || !attachments.length) return message;
          return {
            ...message,
            content: [
              { type: "text", text: message.content },
              ...attachments.map(attachment => attachment.mimeType === "application/pdf"
                ? {
                  type: "document",
                  source: { type: "base64", media_type: attachment.mimeType, data: attachment.data }
                }
                : {
                  type: "image",
                  source: { type: "base64", media_type: attachment.mimeType, data: attachment.data }
                })
            ]
          };
        });
      const data = await requestJson("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "x-api-key": process.env.ANTHROPIC_API_KEY,
          "anthropic-version": "2023-06-01",
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: this.model,
          max_tokens: 2048,
          system,
          messages: requestMessages
        })
      }, this.label, signal);
      const answer = data.content
        ?.filter(part => part.type === "text")
        .map(part => part.text)
        .join("")
        .trim();
      if (!answer) throw new Error("Anthropic did not return a text answer.");
      return answer;
    }
  },
  {
    name: "cohere",
    label: "Cohere",
    model: process.env.COHERE_MODEL || "command-a-03-2025",
    ready: () => Boolean(process.env.COHERE_API_KEY),
    async ask(messages, signal, modelOverride) {
      const data = await requestJson("https://api.cohere.com/v2/chat", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.COHERE_API_KEY}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: modelOverride || this.model,
          messages,
          stream: false
        })
      }, this.label, signal);
      const answer = data.message?.content
        ?.filter(part => part.type === "text")
        .map(part => part.text || "")
        .join("")
        .trim();
      if (!answer) throw new Error("Cohere did not return a text answer.");
      return answer;
    }
  }
];

const providerByName = new Map(providers.map(provider => [provider.name, provider]));

app.get("/api/status", requireAuthentication, (_req, res) => {
  res.json({
    providers: providers.map(({ name, label, model, models, ready, supportsImages, supportsDocuments }) => ({
      name,
      label,
      model,
      models: models || [],
      ready: ready(),
      supportsImages: Boolean(supportsImages),
      supportsDocuments: Boolean(supportsDocuments)
    }))
  });
});

app.post("/api/chat", requireAuthentication, chatRateLimit, async (req, res) => {
  const body = req.body || {};
  const { message, provider: requestedProvider = "fastest", history = [] } = body;
  let attachments;
  try {
    attachments = validateAttachments(body.attachments);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
  if (message !== undefined && typeof message !== "string") {
    return res.status(400).json({ error: "Write a message before sending." });
  }
  const messageText = typeof message === "string" ? message.trim() : "";
  if (!messageText && !attachments.length) {
    return res.status(400).json({ error: "Write a message or attach a file before sending." });
  }
  if (messageText.length > 12000) {
    return res.status(400).json({ error: "Messages must be 12,000 characters or fewer." });
  }
  if (!Array.isArray(history) || history.length > 12 || history.some(item =>
    !item || !["user", "assistant"].includes(item.role) ||
    typeof item.content !== "string" || item.content.length > 12000
  )) {
    return res.status(400).json({ error: "Conversation history is invalid. Start a new chat and try again." });
  }
  if (typeof requestedProvider !== "string") {
    return res.status(400).json({ error: "Choose a supported AI provider." });
  }

  const available = providers.filter(provider => provider.ready());
  if (!available.length) {
    return res.status(503).json({
      error: "No AI provider is connected yet. Add at least one API key to your local .env file and restart the app."
    });
  }

  let targets = available;
  let requestedModel;
  if (requestedProvider.startsWith("openrouter::")) {
    requestedModel = requestedProvider.slice("openrouter::".length);
    const openrouter = providerByName.get("openrouter");
    if (!OPENROUTER_MODELS.some(model => model.id === requestedModel)) {
      return res.status(400).json({ error: "Choose a supported OpenRouter model." });
    }
    if (!openrouter.ready()) {
      return res.status(400).json({ error: `${openrouter.label} is not configured with an API key.` });
    }
    targets = [openrouter];
  } else if (requestedProvider !== "fastest") {
    const selected = providerByName.get(requestedProvider);
    if (!selected) return res.status(400).json({ error: "Choose a supported AI provider." });
    if (!selected.ready()) return res.status(400).json({ error: `${selected.label} is not configured with an API key.` });
    targets = [selected];
  }

  const mediaAttachments = attachments.filter(attachment => attachment.mimeType !== "text/plain");
  const supportsMedia = provider => mediaAttachments.every(attachment =>
    attachment.mimeType === "application/pdf" ? provider.supportsDocuments : provider.supportsImages
  );
  targets = targets.filter(supportsMedia);
  if (!targets.length) {
    return res.status(400).json({
      error: "The selected provider cannot read these files. Gemini and Anthropic support images and PDFs."
    });
  }

  const textAttachments = attachments
    .filter(attachment => attachment.mimeType === "text/plain")
    .map(attachment => `Attached text file: ${attachment.name}\n${attachment.text}`);
  const prompt = [
    messageText || "Please review the attached files.",
    ...textAttachments
  ].join("\n\n");
  const messages = [
    {
      role: "system",
      content: "You are a helpful personal AI assistant. Be clear, accurate, and honest about uncertainty."
    },
    ...history,
    { role: "user", content: prompt }
  ];
  const controllers = targets.map(() => new AbortController());
  let clientDisconnected = false;
  res.on("close", () => {
    if (res.writableEnded) return;
    clientDisconnected = true;
    controllers.forEach(controller => controller.abort());
  });
  const attempts = targets.map(async (provider, index) => {
    const startedAt = Date.now();
    try {
      const answer = await provider.ask(messages, controllers[index].signal, requestedModel, mediaAttachments);
      return {
        ok: true,
        provider: provider.name,
        label: provider.label,
        model: requestedModel || provider.model,
        answer,
        latencyMs: Date.now() - startedAt
      };
    } catch (error) {
      return {
        ok: false,
        provider: provider.name,
        label: provider.label,
        model: provider.model,
        error: error.message,
        latencyMs: Date.now() - startedAt
      };
    }
  });

  const failures = [];
  const firstSuccessful = await Promise.any(attempts.map(async attempt => {
    const result = await attempt;
    if (!result.ok) {
      failures.push(result);
      throw new Error(result.error);
    }
    return result;
  })).catch(() => null);

  if (firstSuccessful) {
    controllers.forEach(controller => controller.abort());
    if (clientDisconnected || res.destroyed) return;
    return res.json({
      answer: firstSuccessful.answer,
      provider: {
        name: firstSuccessful.provider,
        label: firstSuccessful.label,
        model: firstSuccessful.model,
        latencyMs: firstSuccessful.latencyMs
      },
      strategy: requestedProvider === "fastest" ? "fastest" : "selected"
    });
  }

  const allResults = await Promise.all(attempts);
  if (clientDisconnected || res.destroyed) return;
  const errors = allResults.length ? allResults : failures;
  return res.status(502).json({
    error: "None of the connected AI providers could answer this request.",
    providers: errors.map(({ label, error }) => ({ label, error }))
  });
});

app.use((error, _req, res, _next) => {
  if (error instanceof SyntaxError && "body" in error) {
    return res.status(400).json({ error: "The request body must be valid JSON." });
  }
  if (error.type === "entity.too.large") {
    return res.status(413).json({ error: "Attachments are too large. Keep the total file size below 6 MB." });
  }
  console.error("Request failed:", error.message);
  return res.status(500).json({ error: "The server could not complete the request." });
});

function startServer(port, retries = 0) {
  const server = app.listen(port, IS_PRODUCTION ? "0.0.0.0" : "127.0.0.1", () => {
    console.log(`K.L.E.N Personal AI is ready at http://localhost:${port}`);
  });

  server.on("error", error => {
    if (error.code === "EADDRINUSE" && !IS_PRODUCTION && retries < 20 && port < 65535) {
      console.warn(`Port ${port} is already in use; trying ${port + 1}.`);
      startServer(port + 1, retries + 1);
      return;
    }

    console.error(`Unable to start K.L.E.N Personal AI on port ${port}: ${error.message}`);
    process.exitCode = 1;
  });
}

startServer(PORT);
