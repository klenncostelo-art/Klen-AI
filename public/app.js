const KLEN_MARK_SVG = '<img src="/klen-mark.svg" alt="" class="assistant-logo">';
const $ = selector => document.querySelector(selector);
const STORAGE_KEY = "klen-personal-ai:chats:v1";
const MAX_ATTACHMENTS = 4;
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_ATTACHMENT_BYTES = 6 * 1024 * 1024;
const MAX_TEXT_FILE_BYTES = 256 * 1024;
const MAX_TOTAL_TEXT_FILE_BYTES = 512 * 1024;

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const finePointer = window.matchMedia("(pointer: fine)");
const icon = name => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;

const elements = {
  sidebar: $("#sidebar"),
  overlay: $("#mobileOverlay"),
  main: $("#main"),
  topbar: $("#topbar"),
  welcome: $("#welcome"),
  conversation: $("#conversation"),
  chatList: $("#chatList"),
  form: $("#chatForm"),
  composerSlot: $("#composerSlot"),
  composerBox: $("#composerBox"),
  message: $("#message"),
  send: $("#send"),
  stop: $("#stopGeneration"),
  attachmentPreview: $("#attachmentPreview"),
  attachFiles: $("#attachFiles"),
  openCamera: $("#openCamera"),
  voice: $("#voiceInput"),
  fileInput: $("#fileInput"),
  cameraInput: $("#cameraInput"),
  providerChoice: $("#providerChoice"),
  providerList: $("#providerList"),
  modelPicker: $("#modelPicker"),
  modelButton: $("#modelButton"),
  modelMenu: $("#modelMenu"),
  modelLabel: $("#modelLabel"),
  notice: $("#notice"),
  editNotice: $("#editNotice"),
  settings: $("#settingsDialog"),
  jump: $("#jumpLatest"),
  greeting: $("#greeting"),
  heroTitle: $("#heroTitle"),
  heroStatus: $("#heroStatus"),
  core: $("#core"),
  coreNodes: $("#coreNodes"),
  coreCenter: $("#coreCenter"),
  coreLabel: $("#coreLabel"),
  coreTip: $("#coreTip"),
  modeRail: $("#modeRail"),
  suggestList: $("#suggestList"),
  suggestShuffle: $("#suggestShuffle"),
  recentBlock: $("#recentBlock"),
  recentList: $("#recentList"),
  aiStatusText: $("#aiStatusText"),
  ambientSpot: $("#ambientSpot")
};

let chats = loadChats();
let activeChatId = null;
let providers = [];
let providersState = "loading"; // loading | ready | error
let selectedAttachments = [];
let isSending = false;
let generationController = null;
let pendingEditIndex = null;
let lastError = null;           // { chatId, kind: "error" | "stopped", title, detail }
let errorFlashTimer = 0;
let activeMode = "think";
let suggestOffset = 0;
const sessionPreviews = new WeakMap(); // message object -> image data URLs, kept in memory only

/* ------------------------------------------------------------------ */
/* Prompt starters. These are prompt templates, not backend features.  */
/* ------------------------------------------------------------------ */
const MODES = [
  {
    id: "think", label: "Think", icon: "bulb", blurb: "Turn a rough idea into a plan.",
    prompts: [
      "Help me think through an idea I'm working on.",
      "Poke holes in my plan and tell me what I'm missing: ",
      "Give me three different ways to approach this problem: ",
      "Help me decide between two options. Ask me what matters first.",
      "Break a big goal into a realistic weekly plan."
    ]
  },
  {
    id: "learn", label: "Learn", icon: "book", blurb: "Make a hard topic feel simple.",
    prompts: [
      "Explain a complicated topic in a simple, clear way.",
      "Teach me the basics of something new, then quiz me.",
      "What's the difference between these two things, and when should I use each? ",
      "Explain this like I'm a complete beginner: ",
      "Build me a two-week study plan for learning something new."
    ]
  },
  {
    id: "write", label: "Write", icon: "pen", blurb: "Find the right words.",
    prompts: [
      "Help me write a polished message. Ask me what it's about first.",
      "Rewrite this so it's clearer and shorter: ",
      "Draft a friendly follow-up email about: ",
      "Help me find a stronger opening line for: ",
      "Turn these rough notes into a clean summary: "
    ]
  },
  {
    id: "code", label: "Code", icon: "code", blurb: "Debug, explain, and build.",
    prompts: [
      "Review this code and point out bugs and improvements:\n\n",
      "Explain what this code does, step by step:\n\n",
      "Help me debug an error. I'll paste the message and the code.",
      "Write a small script that ",
      "Suggest a clean structure for a project that "
    ]
  }
];

const NODE_SHORT = { gemini: "Ge", groq: "Gq", openrouter: "Or", xai: "xAI", deepseek: "Ds", mistral: "Mi", openai: "OA", anthropic: "An", cohere: "Co" };

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */
function formatStamp(timestamp) {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  const time = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return time;
  const sameYear = date.getFullYear() === today.getFullYear();
  const day = date.toLocaleDateString([], sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
  return `${day}, ${time}`;
}

function formatRelative(timestamp) {
  const seconds = Math.max(0, (Date.now() - timestamp) / 1000);
  if (seconds < 60) return "Just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  const days = Math.floor(seconds / 86400);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(timestamp).toLocaleDateString([], { month: "short", day: "numeric" });
}

function groupLabel(timestamp) {
  const startOfToday = new Date().setHours(0, 0, 0, 0);
  const day = 86400000;
  if (timestamp >= startOfToday) return "Today";
  if (timestamp >= startOfToday - day) return "Yesterday";
  if (timestamp >= startOfToday - 7 * day) return "Previous 7 days";
  return "Older";
}

function plainText(markdown, max = 110) {
  const text = markdown
    .replace(/```[\s\S]*?```/g, " code ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/gm, "")
    .replace(/[*_~|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/* ------------------------------------------------------------------ */
/* Syntax highlighting (small, dependency-free, language aware)        */
/* ------------------------------------------------------------------ */
const CODE_KEYWORDS = new Set((
  "abstract as async await break case catch class const continue def default del delete do elif else enum except export extends " +
  "false final finally fn for from func function if impl implements import in instanceof interface is lambda let loop match mod " +
  "new nil none null of override package pass private protected pub public raise readonly return self static struct super switch " +
  "this throw trait true try type typeof undefined unsafe use var void where while with yield and or not None True False print"
).split(" "));
const HASH_COMMENT_LANGUAGES = new Set(["python", "py", "bash", "sh", "shell", "zsh", "yaml", "yml", "ruby", "rb", "toml", "r", "perl", "dockerfile", "makefile", "ini", "conf", "powershell", "ps1"]);

function highlightCode(source, language = "") {
  const hashComments = HASH_COMMENT_LANGUAGES.has(language.toLowerCase());
  const comment = hashComments
    ? "#[^\\n]*"
    : "\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/|(?<=^|\\n)[ \\t]*#(?:!|\\s)[^\\n]*";
  const pattern = new RegExp(
    `(${comment}|"(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*'|\`(?:\\\\.|[^\`\\\\])*\`|\\b\\d+(?:\\.\\d+)?\\b|[A-Za-z_$][\\w$]*)`,
    "g"
  );
  let output = "";
  let cursor = 0;
  for (const match of source.matchAll(pattern)) {
    output += escapeHtml(source.slice(cursor, match.index));
    const token = match[0];
    const end = match.index + token.length;
    let tokenClass = "";
    if (/^\s*(?:\/\/|\/\*|#)/.test(token)) tokenClass = "token-comment";
    else if (/^["'`]/.test(token)) tokenClass = "token-string";
    else if (/^\d/.test(token)) tokenClass = "token-number";
    else if (CODE_KEYWORDS.has(token)) tokenClass = "token-keyword";
    else if (source[end] === "(") tokenClass = "token-function";
    else if (/^[A-Z][a-z]/.test(token)) tokenClass = "token-type";
    output += tokenClass ? `<span class="${tokenClass}">${escapeHtml(token)}</span>` : escapeHtml(token);
    cursor = end;
  }
  return output + escapeHtml(source.slice(cursor));
}

function renderCodeBlock(code, language) {
  const label = language || "code";
  return `<div class="code-block"><div class="code-toolbar"><span class="code-language">${escapeHtml(label)}</span><button class="code-copy" type="button" aria-label="Copy code">${icon("copy")}<span>Copy code</span></button></div><pre><code>${highlightCode(code, language || "")}</code></pre></div>`;
}
function loadChats() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(saved) ? saved.filter(chat =>
      chat && typeof chat.id === "string" && typeof chat.title === "string" &&
      Array.isArray(chat.messages)
    ).map(chat => ({
      ...chat,
      messages: chat.messages.filter(message =>
        message && ["user", "assistant"].includes(message.role) &&
        typeof message.content === "string"
      )
    })) : [];
  } catch {
    return [];
  }
}

function saveChats() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(chats));
  } catch {
    showNotice("This browser couldn't save your chat history. You can continue chatting.");
  }
}


function escapeHtml(value) {
  return value.replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function safeLink(destination) {
  const value = destination.trim();
  if (value.startsWith("#")) return value;
  try {
    const url = new URL(value, window.location.origin);
    return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}


function renderInlineMarkdown(source) {
  const fragments = [];
  const preserve = html => {
    const index = fragments.push(html) - 1;
    return `\u0000${index}\u0000`;
  };
  let text = source
    .replace(/`([^`\n]+)`/g, (_match, code) => preserve(`<code>${escapeHtml(code)}</code>`))
    .replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_match, label, destination, title) => {
      const href = safeLink(destination);
      if (!href) return escapeHtml(label);
      const titleAttribute = title ? ` title="${escapeHtml(title)}"` : "";
      const external = /^https?:/i.test(href) ? ' target="_blank" rel="noopener noreferrer"' : "";
      return preserve(`<a href="${escapeHtml(href)}"${titleAttribute}${external}>${escapeHtml(label)}</a>`);
    });

  text = escapeHtml(text)
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*|(?<![\w])__(?=\S)(.+?)(?<=\S)__(?![\w])/g, (_match, a, b) => `<strong>${a || b}</strong>`)
    .replace(/\*(?=\S)(.+?)(?<=\S)\*|(?<![\w])_(?=\S)(.+?)(?<=\S)_(?![\w])/g, (_match, a, b) => `<em>${a || b}</em>`)
    .replace(/~~(.+?)~~/g, "<del>$1</del>")
    .replace(/\\\((.+?)\\\)/g, '<span class="math-inline">$1</span>');
  return text.replace(/\u0000(\d+)\u0000/g, (_match, index) => fragments[Number(index)] || "");
}


function splitTableRow(row) {
  return row.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map(cell => cell.replace(/\\\|/g, "|").trim());
}

function isMarkdownBlock(lines, index) {
  const line = lines[index];
  return /^\s*(```|#{1,6}\s|>\s?|[-*_]\s*[-*_]\s*[-*_])/.test(line) ||
    /^\s*(?:[-+*]|\d+[.)])\s+/.test(line) ||
    (index + 1 < lines.length && line.includes("|") && /^\s*\|?\s*:?-{3,}/.test(lines[index + 1]));
}

function renderMarkdown(source) {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const output = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index++;
      continue;
    }

    const fence = line.match(/^\s*```([\w.+-]*)\s*$/);
    if (fence) {
      const codeLines = [];
      index++;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) codeLines.push(lines[index++]);
      if (index < lines.length) index++;
      output.push(renderCodeBlock(codeLines.join("\n"), fence[1]));
      continue;
    }

    const heading = line.match(/^\s*(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      const level = heading[1].length;
      output.push(`<h${level}>${renderInlineMarkdown(heading[2])}</h${level}>`);
      index++;
      continue;
    }

    if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) {
      output.push("<hr>");
      index++;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quote = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) quote.push(lines[index++].replace(/^\s*>\s?/, ""));
      output.push(`<blockquote>${quote.map(part => `<p>${renderInlineMarkdown(part)}</p>`).join("")}</blockquote>`);
      continue;
    }

    const listMatch = line.match(/^\s*(?:([-+*])|(\d+)[.)])\s+(.+)$/);
    if (listMatch) {
      const ordered = Boolean(listMatch[2]);
      const startNumber = ordered ? Number(listMatch[2]) : 1;
      const items = [];
      while (index < lines.length) {
        const item = lines[index].match(/^\s*(?:([-+*])|(\d+)[.)])\s+(.+)$/);
        if (!item || Boolean(item[2]) !== ordered) break;
        const task = !ordered && item[3].match(/^\[( |x|X)\]\s+(.*)$/);
        if (task) {
          const done = task[1] !== " ";
          items.push(`<li class="task${done ? " done" : ""}"><span class="task-box" aria-hidden="true">${done ? "✓" : ""}</span><span>${renderInlineMarkdown(task[2])}</span></li>`);
        } else {
          items.push(`<li>${renderInlineMarkdown(item[3])}</li>`);
        }
        index++;
      }
      const tag = ordered ? "ol" : "ul";
      const startAttribute = ordered && startNumber !== 1 ? ` start="${startNumber}"` : "";
      output.push(`<${tag}${startAttribute}>${items.join("")}</${tag}>`);
      continue;
    }

    if (index + 1 < lines.length && line.includes("|") && /^\s*\|?\s*:?-{3,}/.test(lines[index + 1])) {
      const headers = splitTableRow(line);
      index += 2;
      const rows = [];
      while (index < lines.length && lines[index].includes("|") && lines[index].trim()) {
        rows.push(splitTableRow(lines[index++]));
      }
      const head = headers.map(cell => `<th>${renderInlineMarkdown(cell)}</th>`).join("");
      const body = rows.map(row => `<tr>${headers.map((_cell, cellIndex) => `<td>${renderInlineMarkdown(row[cellIndex] || "")}</td>`).join("")}</tr>`).join("");
      output.push(`<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`);
      continue;
    }

    const paragraph = [line.trim()];
    index++;
    while (index < lines.length && lines[index].trim() && !isMarkdownBlock(lines, index)) {
      paragraph.push(lines[index++].trim());
    }
    output.push(`<p>${renderInlineMarkdown(paragraph.join(" "))}</p>`);
  }
  return `<div class="markdown-body">${output.join("")}</div>`;
}


function getAttachmentType(file) {
  const extension = file.name.split(".").pop().toLowerCase();
  const knownTypes = {
    csv: "text/plain",
    gif: "image/gif",
    jpeg: "image/jpeg",
    jpg: "image/jpeg",
    json: "text/plain",
    md: "text/plain",
    pdf: "application/pdf",
    png: "image/png",
    txt: "text/plain",
    webp: "image/webp"
  };
  if (knownTypes[extension]) return knownTypes[extension];
  if (["image/jpeg", "image/png", "image/gif", "image/webp"].includes(file.type)) return file.type;
  if (["text/plain", "text/csv", "application/json", "text/markdown"].includes(file.type)) return "text/plain";
  return null;
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      if (typeof reader.result !== "string") {
        reject(new Error(`Couldn't read ${file.name}.`));
        return;
      }
      resolve(reader.result.slice(reader.result.indexOf(",") + 1));
    });
    reader.addEventListener("error", () => reject(new Error(`Couldn't read ${file.name}.`)));
    reader.readAsDataURL(file);
  });
}


async function addSelectedFiles(fileList) {
  const files = Array.from(fileList);
  let totalBytes = selectedAttachments.reduce((total, file) => total + file.size, 0);
  let totalTextBytes = selectedAttachments
    .filter(file => file.mimeType === "text/plain")
    .reduce((total, file) => total + file.size, 0);
  const additions = [];
  try {
    for (const file of files) {
      const mimeType = getAttachmentType(file);
      if (!mimeType) throw new Error(`${file.name}: choose a supported image, PDF, or text file.`);
      const maxBytes = mimeType === "text/plain" ? MAX_TEXT_FILE_BYTES : MAX_ATTACHMENT_BYTES;
      if (!file.size || file.size > maxBytes) {
        const limit = mimeType === "text/plain" ? "256 KB" : "5 MB";
        throw new Error(`${file.name}: file is empty or larger than ${limit}.`);
      }
      if (selectedAttachments.length + additions.length >= MAX_ATTACHMENTS) {
        throw new Error(`You can attach up to ${MAX_ATTACHMENTS} files.`);
      }
      totalBytes += file.size;
      if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
        throw new Error("Attachments must total 6 MB or less.");
      }
      if (mimeType === "text/plain") {
        totalTextBytes += file.size;
        if (totalTextBytes > MAX_TOTAL_TEXT_FILE_BYTES) {
          throw new Error("Text attachments must total 512 KB or less.");
        }
      }
      additions.push({
        name: file.name,
        mimeType,
        size: file.size,
        data: await readFileAsBase64(file)
      });
    }
    selectedAttachments.push(...additions);
    clearNotice();
    renderAttachments();
    renderProviders();
  } catch (error) {
    showNotice(error.message);
  }
}

/* ------------------------------------------------------------------ */
/* Attachments in the composer                                         */
/* ------------------------------------------------------------------ */
function providerSupportsList(provider, attachmentList) {
  return attachmentList.every(attachment => {
    if (attachment.mimeType === "text/plain") return true;
    if (attachment.mimeType === "application/pdf") return provider.supportsDocuments;
    return provider.supportsImages;
  });
}

function providerSupportsAttachments(provider) {
  return providerSupportsList(provider, selectedAttachments);
}

function attachmentIconLabel(attachment) {
  return attachment.mimeType === "application/pdf" ? "PDF" : "TXT";
}

function renderAttachments() {
  elements.attachmentPreview.replaceChildren();
  elements.attachmentPreview.hidden = selectedAttachments.length === 0;
  selectedAttachments.forEach((attachment, index) => {
    const item = document.createElement("div");
    item.className = "attachment-item";
    if (attachment.mimeType.startsWith("image/")) {
      const image = document.createElement("img");
      image.src = `data:${attachment.mimeType};base64,${attachment.data}`;
      image.alt = "";
      item.append(image);
    } else {
      const fileIcon = document.createElement("span");
      fileIcon.className = "attachment-icon";
      fileIcon.textContent = attachmentIconLabel(attachment);
      item.append(fileIcon);
    }

    const name = document.createElement("span");
    name.className = "attachment-name";
    name.textContent = attachment.name;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "attachment-remove";
    remove.textContent = "×";
    remove.setAttribute("aria-label", `Remove ${attachment.name}`);
    remove.disabled = isSending;
    remove.addEventListener("click", () => {
      selectedAttachments.splice(index, 1);
      renderAttachments();
      renderProviders();
    });
    item.append(name, remove);
    elements.attachmentPreview.append(item);
  });
  updateComposerState();
}

/* ------------------------------------------------------------------ */
/* Composer state helpers                                              */
/* ------------------------------------------------------------------ */
function updateComposerState() {
  const hasInput = Boolean(elements.message.value.trim()) || selectedAttachments.length > 0;
  elements.composerBox.classList.toggle("has-input", hasInput);
}

function autosize() {
  if (!elements.message.value) {
    elements.message.style.height = "";
    return;
  }
  elements.message.style.height = "auto";
  elements.message.style.height = `${Math.min(elements.message.scrollHeight, 240)}px`;
}

function setComposerText(value, { focus = false, caretAtEnd = false } = {}) {
  elements.message.value = value;
  autosize();
  updateComposerState();
  updateViewportLayout();
  if (focus) {
    elements.message.focus({ preventScroll: true });
    if (caretAtEnd) elements.message.setSelectionRange(value.length, value.length);
  }
}

function pulseComposer() {
  elements.composerBox.classList.remove("pulse");
  void elements.composerBox.offsetWidth;
  elements.composerBox.classList.add("pulse");
}

/* ------------------------------------------------------------------ */
/* Lobby <-> chat mode (one composer form moves between the two)       */
/* ------------------------------------------------------------------ */
function isLobby() {
  return document.body.classList.contains("is-lobby");
}

function makeLobbyGhost() {
  const rect = elements.welcome.getBoundingClientRect();
  const ghost = elements.welcome.cloneNode(true);
  ghost.querySelectorAll("[id]").forEach(node => node.removeAttribute("id"));
  ghost.removeAttribute("id");
  ghost.querySelector(".composer-slot")?.replaceChildren();
  ghost.classList.add("welcome-ghost");
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  Object.assign(ghost.style, {
    left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`, overflow: "hidden"
  });
  document.body.append(ghost);
  ghost.animate(
    [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-20px) scale(.985)" }],
    { duration: 380, easing: "cubic-bezier(.4,0,.8,.4)", fill: "forwards" }
  ).finished.then(() => ghost.remove(), () => ghost.remove());
}

function setLobby(lobby) {
  if (isLobby() === lobby) {
    elements.welcome.hidden = !lobby;
    return;
  }
  const animate = !reducedMotion.matches;
  const hadFocus = document.activeElement === elements.message;
  const before = animate ? elements.form.getBoundingClientRect() : null;
  if (animate && !lobby) makeLobbyGhost();

  document.body.classList.toggle("is-lobby", lobby);
  (lobby ? elements.composerSlot : elements.main).append(elements.form);
  elements.welcome.hidden = !lobby;
  if (hadFocus) elements.message.focus({ preventScroll: true });
  syncPlaceholder();
  updateViewportLayout();

  if (before) {
    const after = elements.form.getBoundingClientRect();
    const dx = before.left - after.left;
    const dy = before.top - after.top;
    if (Math.abs(dx) + Math.abs(dy) > 2) {
      elements.form.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0, 0)" }],
        { duration: 620, easing: "cubic-bezier(.2,.9,.2,1)" }
      );
    }
  }
  if (lobby) {
    window.scrollTo({ top: 0, behavior: "auto" });
    renderRecents();
  }
  updateJump();
}

/* ------------------------------------------------------------------ */
/* Chats                                                               */
/* ------------------------------------------------------------------ */
function createChat() {
  cancelEdit();
  stopDictation();
  lastError = null;
  const chat = { id: crypto.randomUUID(), title: "New chat", messages: [], updatedAt: Date.now() };
  chats.unshift(chat);
  activeChatId = chat.id;
  saveChats();
  renderChats();
  renderConversation();
  closeMobileSidebar();
  elements.message.focus({ preventScroll: true });
}

function getActiveChat() {
  return chats.find(chat => chat.id === activeChatId) || null;
}

function openChat(id) {
  cancelEdit();
  stopDictation();
  lastError = null;
  activeChatId = id;
  renderChats();
  renderConversation({ swap: true });
  closeMobileSidebar();
}

function renderChats() {
  const query = $("#searchChats").value.trim().toLowerCase();
  elements.chatList.replaceChildren();
  const visibleChats = chats
    .filter(chat => !query || chat.title.toLowerCase().includes(query))
    .sort((a, b) => b.updatedAt - a.updatedAt);

  if (!visibleChats.length) {
    const empty = document.createElement("p");
    empty.className = "chat-list-empty";
    empty.textContent = query ? "No matching chats" : "Your conversations will show up here";
    elements.chatList.append(empty);
    if (isLobby()) renderRecents();
    return;
  }

  let currentGroup = "";
  for (const chat of visibleChats) {
    const group = groupLabel(chat.updatedAt);
    if (group !== currentGroup) {
      currentGroup = group;
      const label = document.createElement("p");
      label.className = "chat-group-label";
      label.textContent = group;
      elements.chatList.append(label);
    }
    const row = document.createElement("div");
    row.className = `chat-row${chat.id === activeChatId ? " active" : ""}`;
    const open = document.createElement("button");
    open.className = "chat-open";
    open.type = "button";
    open.textContent = chat.title;
    open.title = chat.title;
    open.addEventListener("click", () => openChat(chat.id));
    const remove = document.createElement("button");
    remove.className = "chat-delete";
    remove.type = "button";
    remove.textContent = "×";
    remove.title = "Delete conversation";
    remove.setAttribute("aria-label", `Delete ${chat.title}`);
    remove.addEventListener("click", () => {
      if (activeChatId === chat.id) cancelEdit();
      chats = chats.filter(item => item.id !== chat.id);
      if (activeChatId === chat.id) activeChatId = null;
      saveChats();
      renderChats();
      renderConversation();
    });
    row.append(open, remove);
    elements.chatList.append(row);
  }
  if (isLobby()) renderRecents();
}

/* ------------------------------------------------------------------ */
/* Messages                                                            */
/* ------------------------------------------------------------------ */
function makeActionButton(label, iconName, handler) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "message-action";
  button.innerHTML = `${icon(iconName)}<span>${label}</span>`;
  button.setAttribute("aria-label", label);
  button.addEventListener("click", handler);
  return button;
}

function flashDone(button, doneLabel, originalLabel, originalIcon) {
  const label = button.querySelector("span");
  button.classList.add("done");
  button.querySelector("svg use").setAttribute("href", "#i-check");
  label.textContent = doneLabel;
  window.setTimeout(() => {
    button.classList.remove("done");
    button.querySelector("svg use").setAttribute("href", `#i-${originalIcon}`);
    label.textContent = originalLabel;
  }, 1500);
}

function appendAttachmentPreviews(container, attachmentNames, previews) {
  if (!attachmentNames.length) return;
  const files = document.createElement("div");
  files.className = "message-attachments";
  attachmentNames.forEach((name, index) => {
    const preview = previews?.[index];
    if (preview) {
      const thumb = document.createElement("span");
      thumb.className = "file-thumb";
      thumb.title = name;
      const image = document.createElement("img");
      image.src = preview;
      image.alt = name;
      thumb.append(image);
      files.append(thumb);
    } else {
      const chip = document.createElement("span");
      chip.className = "file-chip";
      chip.innerHTML = icon("file");
      const label = document.createElement("span");
      label.textContent = name;
      chip.append(label);
      files.append(chip);
    }
  });
  container.append(files);
}

function appendMessage(role, content, metadata, attachmentNames = [], options = {}) {
  const row = document.createElement("article");
  row.className = `message ${role === "user" ? "message-user" : "message-assistant"}${options.animate ? " is-new" : ""}`;
  if (role === "assistant") {
    const avatar = document.createElement("div");
    avatar.className = "assistant-avatar";
    avatar.innerHTML = KLEN_MARK_SVG;
    row.append(avatar);
  }

  const body = document.createElement("div");
  body.className = "message-body";
  const contentGroup = document.createElement("div");
  contentGroup.className = "message-content";
  if (role === "assistant") {
    const label = document.createElement("div");
    label.className = "message-label";
    label.textContent = "Klen";
    contentGroup.append(label);
  } else {
    appendAttachmentPreviews(contentGroup, attachmentNames, options.previews);
  }

  const text = document.createElement("div");
  text.className = "message-text";
  if (role === "assistant") text.innerHTML = renderMarkdown(content);
  else text.textContent = content;
  contentGroup.append(text);

  if (role === "assistant") appendAttachmentPreviews(contentGroup, attachmentNames, null);

  if (metadata) {
    const source = document.createElement("div");
    source.className = `answer-source${options.justDone ? " just-done" : ""}`;
    source.innerHTML = `<span class="source-check" aria-hidden="true">${icon("check")}</span>`;
    const providerText = document.createElement("span");
    providerText.textContent = `${metadata.label} · ${metadata.model}`;
    source.append(providerText);
    if (metadata.latencyMs) {
      const speed = document.createElement("span");
      speed.className = "answer-speed";
      speed.textContent = `${(metadata.latencyMs / 1000).toFixed(1)}s`;
      source.append(speed);
    }
    contentGroup.append(source);
  }

  const actions = document.createElement("div");
  actions.className = "message-actions";
  if (role === "assistant") {
    const copy = makeActionButton("Copy response", "copy", async () => {
      try {
        await navigator.clipboard.writeText(content);
        flashDone(copy, "Copied", "Copy response", "copy");
      } catch {
        showNotice("Couldn't copy the response. Check your browser clipboard permissions.");
      }
    });
    actions.append(copy);
    if (options.canRegenerate) {
      actions.append(makeActionButton("Regenerate", "refresh", () => regenerateAnswer(options.messageIndex)));
    }
  } else if (options.canEdit) {
    actions.append(makeActionButton("Edit and resend", "pencil", () => beginEdit(options.messageIndex)));
  }
  if (options.at) {
    const time = document.createElement("time");
    time.className = "message-time";
    time.dateTime = new Date(options.at).toISOString();
    time.title = new Date(options.at).toLocaleString();
    time.textContent = formatStamp(options.at);
    if (role === "user") actions.prepend(time);
    else actions.append(time);
  }

  for (const button of text.querySelectorAll(".code-copy")) {
    button.addEventListener("click", async () => {
      const code = button.closest(".code-block")?.querySelector("pre code")?.textContent || "";
      try {
        await navigator.clipboard.writeText(code);
        const label = button.querySelector("span");
        label.textContent = "Copied";
        button.classList.add("copied");
        window.setTimeout(() => {
          label.textContent = "Copy code";
          button.classList.remove("copied");
        }, 1500);
      } catch {
        showNotice("Couldn't copy the code. Check your browser clipboard permissions.");
      }
    });
  }
  if (actions.childElementCount) contentGroup.append(actions);
  body.append(contentGroup);
  row.append(body);
  elements.conversation.append(row);
  return row;
}

/* The waiting state only reports what is genuinely happening. */
function describeTargets(attachments) {
  const choice = elements.providerChoice.value;
  const ready = providers.filter(provider => provider.ready);
  if (choice.startsWith("openrouter::")) {
    const option = Array.from(elements.providerChoice.options).find(item => item.value === choice);
    return [option?.textContent || "OpenRouter"];
  }
  if (choice !== "fastest") {
    return [providers.find(provider => provider.name === choice)?.label || choice];
  }
  const capable = ready.filter(provider => providerSupportsList(provider, attachments));
  return (capable.length ? capable : ready).map(provider => provider.label);
}

function createLoadingMessage(targetNames) {
  const row = document.createElement("article");
  row.className = "message message-assistant message-loading is-new";
  const avatar = document.createElement("div");
  avatar.className = "assistant-avatar";
  avatar.innerHTML = KLEN_MARK_SVG;
  const body = document.createElement("div");
  body.className = "message-body";
  const group = document.createElement("div");
  group.className = "message-content";
  const label = document.createElement("div");
  label.className = "message-label";
  label.textContent = "Klen";

  const wait = document.createElement("div");
  wait.className = "wait";
  const line = document.createElement("div");
  line.className = "wait-line";
  const orb = document.createElement("span");
  orb.className = "wait-orb";
  const summary = document.createElement("span");
  summary.className = "wait-text";
  summary.textContent = targetNames.length > 1
    ? `Asking ${targetNames.length} providers. The first answer wins.`
    : `Waiting for ${targetNames[0] || "your provider"}`;
  const clock = document.createElement("span");
  clock.className = "wait-time";
  clock.textContent = "0s";
  line.append(orb, summary, clock);
  wait.append(line);

  if (targetNames.length) {
    const track = document.createElement("div");
    track.className = "wait-track";
    targetNames.slice(0, 8).forEach((name, index) => {
      const chip = document.createElement("span");
      chip.className = "wait-chip";
      chip.style.setProperty("--i", String(index));
      chip.innerHTML = "<i></i>";
      chip.append(document.createTextNode(name));
      track.append(chip);
    });
    wait.append(track);
  }
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "wait-cancel";
  cancel.textContent = "Stop";
  cancel.addEventListener("click", () => generationController?.abort());
  wait.append(cancel);

  group.append(label, wait);
  body.append(group);
  row.append(avatar, body);

  const startedAt = performance.now();
  const timer = window.setInterval(() => {
    const seconds = Math.floor((performance.now() - startedAt) / 1000);
    clock.textContent = `${seconds}s`;
    if (seconds === 20 && !wait.querySelector(".wait-hint")) {
      const hint = document.createElement("span");
      hint.className = "wait-hint wait-time";
      hint.textContent = "Still working. Larger models and documents can take a while.";
      wait.insertBefore(hint, cancel);
    }
  }, 500);
  row.stopWaiting = () => window.clearInterval(timer);
  elements.conversation.append(row);
  return row;
}

function appendStatusRow({ title, detail, info = false, actionLabel, actionIcon = "refresh", onAction }) {
  const row = document.createElement("div");
  row.className = `status-row${info ? " is-info" : ""}`;
  row.setAttribute("role", info ? "status" : "alert");
  row.innerHTML = icon(info ? "stop" : "alert");
  const copy = document.createElement("div");
  copy.className = "status-copy";
  const strong = document.createElement("strong");
  strong.textContent = title;
  const span = document.createElement("span");
  span.textContent = detail;
  copy.append(strong, span);
  row.append(copy);
  if (onAction) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "status-action";
    button.innerHTML = `${icon(actionIcon)}<span>${actionLabel}</span>`;
    button.addEventListener("click", onAction);
    row.append(button);
  }
  elements.conversation.append(row);
  return row;
}

function renderConversation({ animateFrom = Infinity, swap = false, justDoneIndex = -1 } = {}) {
  const chat = getActiveChat();
  elements.conversation.replaceChildren();
  const hasMessages = Boolean(chat?.messages.length);
  setLobby(!hasMessages);
  $("#currentTitle").textContent = chat?.title || "New chat";
  if (swap && hasMessages) {
    elements.conversation.classList.remove("swap");
    void elements.conversation.offsetWidth;
    elements.conversation.classList.add("swap");
  }
  if (!chat) return;

  const lastIndex = chat.messages.length - 1;
  const lastUserIndex = chat.messages.map(message => message.role).lastIndexOf("user");
  for (const [index, message] of chat.messages.entries()) {
    appendMessage(message.role, message.content, message.provider, message.attachments, {
      messageIndex: index,
      at: message.at,
      animate: index >= animateFrom,
      justDone: index === justDoneIndex,
      previews: sessionPreviews.get(message),
      canEdit: message.role === "user" && !(message.attachments?.length),
      canRegenerate: index === lastIndex && message.role === "assistant" &&
        lastUserIndex === index - 1 && !(chat.messages[lastUserIndex]?.attachments?.length)
    });
  }

  const last = chat.messages[lastIndex];
  if (last?.role === "user" && !isSending) {
    const failure = lastError && lastError.chatId === chat.id ? lastError : null;
    const filesGone = Boolean(last.attachments?.length) && !attachmentsStillSelected(last);
    appendStatusRow({
      info: failure?.kind === "stopped",
      title: failure?.title || "No answer yet",
      detail: failure?.detail || "This message didn't get a reply. You can try it again.",
      actionLabel: filesGone ? "Edit and resend" : "Retry",
      actionIcon: filesGone ? "pencil" : "refresh",
      onAction: retryLast
    });
  }
  scrollToLatest();
}

function scrollToLatest() {
  window.requestAnimationFrame(() => {
    if (isLobby()) return;
    window.scrollTo({ top: document.body.scrollHeight, behavior: reducedMotion.matches ? "auto" : "smooth" });
  });
}

function updateViewportLayout() {
  const viewport = window.visualViewport;
  const height = viewport?.height || window.innerHeight;
  document.documentElement.style.setProperty("--viewport-height", `${height}px`);
  document.documentElement.style.setProperty("--viewport-offset-top", `${viewport?.offsetTop || 0}px`);
  document.documentElement.style.setProperty("--composer-height", `${elements.form.offsetHeight}px`);
}

function updateJump() {
  const distance = document.documentElement.scrollHeight - (window.scrollY + window.innerHeight);
  elements.jump.hidden = isLobby() || distance < 420;
}

/* ------------------------------------------------------------------ */
/* Notices                                                             */
/* ------------------------------------------------------------------ */
function showNotice(message, action) {
  elements.notice.replaceChildren();
  const text = document.createElement("span");
  text.textContent = message;
  elements.notice.append(text);
  if (action) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "notice-action";
    button.textContent = action.label;
    button.addEventListener("click", action.run);
    elements.notice.append(button);
  }
  elements.notice.hidden = false;
}

function clearNotice() {
  elements.notice.hidden = true;
  elements.notice.replaceChildren();
}
/* ------------------------------------------------------------------ */
/* AI status (drives the status chip, the Core, and the composer glow) */
/* ------------------------------------------------------------------ */
function readyProviders() {
  return providers.filter(provider => provider.ready);
}

function baseAiState() {
  if (providersState === "error") return "offline";
  if (providersState === "ready" && !readyProviders().length) return "offline";
  return "idle";
}

function statusText(state) {
  if (state === "busy") return "Waiting for an answer";
  if (state === "error") return "Last request failed";
  if (providersState === "loading") return "Checking providers";
  if (providersState === "error") return "Server unavailable";
  const count = readyProviders().length;
  if (!count) return "No providers connected";
  return `${count} provider${count === 1 ? "" : "s"} ready`;
}

function updateAiState() {
  const state = isSending ? "busy" : (errorFlashTimer ? "error" : baseAiState());
  document.body.dataset.ai = state;
  elements.core.dataset.state = state;
  elements.aiStatusText.textContent = statusText(state);
}

function flashErrorState() {
  window.clearTimeout(errorFlashTimer);
  errorFlashTimer = window.setTimeout(() => {
    errorFlashTimer = 0;
    updateAiState();
  }, 5000);
  updateAiState();
}

/* ------------------------------------------------------------------ */
/* Hero copy                                                           */
/* ------------------------------------------------------------------ */
function splitHeroWords() {
  const words = elements.heroTitle.textContent.trim().split(/\s+/);
  elements.heroTitle.setAttribute("aria-label", words.join(" "));
  elements.heroTitle.replaceChildren(...words.flatMap((word, index) => {
    const span = document.createElement("span");
    span.className = "w";
    span.setAttribute("aria-hidden", "true");
    span.style.setProperty("--w", String(index));
    span.textContent = word;
    return index < words.length - 1 ? [span, document.createTextNode(" ")] : [span];
  }));
}

function selectedOptionLabel() {
  return elements.providerChoice.selectedOptions[0]?.textContent || "Fastest available";
}

function renderHeroText() {
  elements.greeting.textContent = "🎁 Happy Holidays";

  const choice = elements.providerChoice.value;
  const ready = readyProviders();
  let html;
  if (providersState === "loading") html = "Checking which providers are connected…";
  else if (providersState === "error") html = "<b>Can't reach the Klen server.</b> Make sure it's running, then refresh providers.";
  else if (!ready.length) html = "<b>No provider is connected yet.</b> Add an API key to your <code>.env</code> file, restart the server, then refresh providers.";
  else if (choice !== "fastest") html = `<b>Asking ${escapeHtml(selectedOptionLabel())} only.</b> Switch back to Fastest any time to race every connected provider.`;
  else if (ready.length === 1) html = `<b>${escapeHtml(ready[0].label)} is ready.</b> Connect another provider and Fastest mode will race them for you.`;
  else html = `<b>${ready.length} providers ready.</b> Fastest mode asks all of them and shows whichever answers first.`;
  elements.heroStatus.innerHTML = html;
}

/* ------------------------------------------------------------------ */
/* Providers                                                           */
/* ------------------------------------------------------------------ */
async function refreshProviders() {
  const refreshButton = $("#refreshProviders");
  refreshButton.classList.add("spinning");
  try {
    const response = await fetch("/api/status");
    if (!response.ok) throw new Error("Unable to read provider status.");
    const data = await response.json();
    providers = data.providers;
    providersState = "ready";
    renderProviders();
  } catch {
    providersState = "error";
    elements.providerList.innerHTML = '<p class="muted small">Could not reach the local server.</p>';
    syncProviderUi();
  } finally {
    refreshButton.classList.remove("spinning");
  }
}

function chooseProvider(value) {
  const option = Array.from(elements.providerChoice.options).find(item => item.value === value && !item.disabled);
  if (!option) return false;
  elements.providerChoice.value = value;
  elements.providerChoice.dispatchEvent(new Event("change"));
  return true;
}

function renderProviders() {
  const previousProvider = elements.providerChoice.value;
  elements.providerList.replaceChildren();
  const connected = providers.filter(provider => provider.ready);

  elements.providerChoice.replaceChildren();
  const automatic = document.createElement("option");
  automatic.value = "fastest";
  automatic.textContent = "Fastest available";
  automatic.disabled = !connected.some(providerSupportsAttachments);
  elements.providerChoice.append(automatic);

  for (const provider of providers) {
    const item = document.createElement(provider.ready ? "button" : "div");
    item.className = "provider-item";
    item.dataset.provider = provider.name;
    if (provider.ready) {
      item.type = "button";
      item.title = `Use ${provider.label} only`;
      item.addEventListener("click", () => {
        if (!chooseProvider(provider.name)) showNotice(`${provider.label} can't read the files you attached. Remove them or pick another provider.`);
      });
    }
    const dot = document.createElement("span");
    dot.className = `provider-dot${provider.ready ? " online" : ""}`;
    const info = document.createElement("span");
    info.className = "provider-info";
    const name = document.createElement("strong");
    name.textContent = provider.label;
    const model = document.createElement("small");
    model.textContent = provider.model;
    const state = document.createElement("span");
    state.className = `provider-state${provider.ready ? " online" : ""}`;
    state.textContent = provider.ready ? "Ready" : "Add key";
    info.append(name, model);
    item.append(dot, info, state);
    elements.providerList.append(item);

    if (provider.ready) {
      const option = document.createElement("option");
      option.value = provider.name;
      option.textContent = provider.label;
      option.disabled = !providerSupportsAttachments(provider);
      elements.providerChoice.append(option);
    }

    if (provider.models?.length) {
      const group = document.createElement("optgroup");
      group.label = `${provider.label} models`;
      group.dataset.provider = provider.name;
      for (const modelOption of provider.models) {
        const option = document.createElement("option");
        option.value = `openrouter::${modelOption.id}`;
        option.textContent = modelOption.label;
        option.disabled = !provider.ready || !providerSupportsAttachments(provider);
        group.append(option);
      }
      elements.providerChoice.append(group);
    }
  }

  const matchingOption = Array.from(elements.providerChoice.options)
    .find(option => option.value === previousProvider && !option.disabled);
  elements.providerChoice.value = matchingOption ? previousProvider : "fastest";
  syncProviderUi();

  if (selectedAttachments.length && automatic.disabled) {
    showNotice("Connect Gemini or Anthropic to read images and PDFs. Text files work with any connected provider.");
  }
}

/* Everything that mirrors provider state or the current selection */
function syncProviderUi() {
  syncBrand();
  elements.modelLabel.textContent = selectedOptionLabel().replace("Fastest available", "Fastest");
  const choice = elements.providerChoice.value;
  elements.providerList.querySelectorAll(".provider-item").forEach(item => {
    const selected = choice === item.dataset.provider || (choice.startsWith("openrouter::") && item.dataset.provider === "openrouter");
    item.classList.toggle("selected", selected);
  });
  renderModelMenu();
  renderCore();
  renderHeroText();
  updateAiState();
}

/* ------------------------------------------------------------------ */
/* The Core: provider nodes orbiting the orb                           */
/* ------------------------------------------------------------------ */
function renderCore() {
  const choice = elements.providerChoice.value;
  const count = providers.length;
  elements.coreNodes.replaceChildren();
  providers.forEach((provider, index) => {
    const option = Array.from(elements.providerChoice.options).find(item => item.value === provider.name);
    const blocked = provider.ready && option?.disabled;
    const node = document.createElement(provider.ready ? "button" : "span");
    node.className = `core-node ${provider.ready ? "ready" : "off"}`;
    node.style.setProperty("--a", `${(index * 360) / count}deg`);
    node.style.setProperty("--i", String(index));
    node.dataset.provider = provider.name;
    const selected = choice === provider.name || (choice.startsWith("openrouter::") && provider.name === "openrouter");
    if (selected) node.classList.add("selected");
    if (provider.ready) {
      node.type = "button";
      node.disabled = Boolean(blocked);
      node.setAttribute("aria-label", blocked ? `${provider.label} can't read your attached files` : `Use ${provider.label} only`);
      node.setAttribute("aria-pressed", String(selected));
      node.dataset.tip = blocked
        ? `${provider.label} can't read the files you attached.`
        : `${provider.label} · ${provider.model}. Click to use only this provider.`;
    } else {
      node.setAttribute("role", "img");
      node.setAttribute("aria-label", `${provider.label} is not connected`);
      node.dataset.tip = `${provider.label} isn't connected. Add an API key to enable it.`;
    }
    const face = document.createElement("span");
    face.className = "node-face";
    face.textContent = NODE_SHORT[provider.name] || provider.label.slice(0, 2);
    node.append(face);
    elements.coreNodes.append(node);
  });
  const label = choice === "fastest" ? "Fastest" : selectedOptionLabel();
  elements.coreLabel.textContent = label;
  elements.coreCenter.setAttribute("aria-label", choice === "fastest" ? "Fastest mode: ask every ready provider" : `Using ${label}. Press to switch back to Fastest.`);
  elements.coreCenter.title = choice === "fastest" ? "Fastest: asks every ready provider" : "Switch back to Fastest";
}

function showCoreTip(text) {
  elements.coreTip.textContent = text || "";
  elements.coreTip.classList.toggle("show", Boolean(text));
}

/* ------------------------------------------------------------------ */
/* Model picker                                                        */
/* ------------------------------------------------------------------ */
function renderModelMenu() {
  const menu = elements.modelMenu;
  const choice = elements.providerChoice.value;
  menu.replaceChildren();
  const head = document.createElement("p");
  head.className = "model-menu-head";
  head.id = "connectedCount";
  head.textContent = statusText("idle");
  menu.append(head);

  const addOption = (option, sublabel) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "model-option";
    button.setAttribute("role", "option");
    button.dataset.value = option.value;
    button.setAttribute("aria-selected", String(option.value === choice));
    button.disabled = option.disabled;
    const text = document.createElement("span");
    text.className = "model-option-text";
    const strong = document.createElement("strong");
    strong.textContent = option.value === "fastest" ? "Fastest" : option.textContent;
    const small = document.createElement("small");
    small.textContent = option.disabled ? "Can't read your attached files" : sublabel;
    text.append(strong, small);
    button.append(text);
    button.insertAdjacentHTML("beforeend", icon("check"));
    button.addEventListener("click", () => {
      chooseProvider(option.value);
      closeModelMenu();
      elements.message.focus({ preventScroll: true });
    });
    menu.append(button);
  };

  for (const child of elements.providerChoice.children) {
    if (child.tagName === "OPTGROUP") {
      const label = document.createElement("p");
      label.className = "model-group";
      label.textContent = child.label;
      menu.append(label);
      for (const option of child.children) addOption(option, "Sent only to this model");
    } else if (child.value === "fastest") {
      addOption(child, "Asks every ready provider, shows the first answer");
    } else {
      const provider = providers.find(item => item.name === child.value);
      addOption(child, provider?.model || "");
    }
  }
}

function isModelMenuOpen() {
  return !elements.modelMenu.hidden;
}

function openModelMenu() {
  elements.modelMenu.hidden = false;
  elements.modelButton.setAttribute("aria-expanded", "true");
  (elements.modelMenu.querySelector('.model-option[aria-selected="true"]:not(:disabled)') ||
    elements.modelMenu.querySelector(".model-option:not(:disabled)"))?.focus();
}

function closeModelMenu({ returnFocus = false } = {}) {
  if (!isModelMenuOpen()) return;
  elements.modelMenu.hidden = true;
  elements.modelButton.setAttribute("aria-expanded", "false");
  if (returnFocus) elements.modelButton.focus();
}

function moveModelFocus(direction) {
  const options = Array.from(elements.modelMenu.querySelectorAll(".model-option:not(:disabled)"));
  if (!options.length) return;
  const current = options.indexOf(document.activeElement);
  const next = direction === "start" ? 0 : direction === "end" ? options.length - 1 : (current + direction + options.length) % options.length;
  options[next].focus();
}

/* ------------------------------------------------------------------ */
/* Lobby: modes, suggestions, recents                                  */
/* ------------------------------------------------------------------ */
function renderModes() {
  elements.modeRail.replaceChildren();
  for (const mode of MODES) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "mode";
    button.dataset.mode = mode.id;
    button.setAttribute("aria-pressed", String(mode.id === activeMode));
    button.innerHTML = `<span class="mode-icon">${icon(mode.icon)}</span><span class="mode-text"><span class="mode-name">${mode.label}</span><span class="mode-blurb">${mode.blurb}</span></span>`;
    button.addEventListener("click", () => selectMode(mode.id));
    button.addEventListener("pointermove", event => {
      const box = button.getBoundingClientRect();
      button.style.setProperty("--mx", `${event.clientX - box.left}px`);
      button.style.setProperty("--my", `${event.clientY - box.top}px`);
    });
    elements.modeRail.append(button);
  }
  const quick = document.createElement("div");
  quick.className = "quick-actions";
  quick.innerHTML = `<button class="quick" id="quickFiles" type="button">${icon("clip")}<span>Add files</span></button><button class="quick" id="quickCamera" type="button">${icon("camera")}<span>Use camera</span></button>`;
  elements.modeRail.append(quick);
  quick.querySelector("#quickFiles").addEventListener("click", () => elements.fileInput.click());
  quick.querySelector("#quickCamera").addEventListener("click", () => elements.cameraInput.click());
}

function selectMode(id) {
  if (id === activeMode) return;
  activeMode = id;
  suggestOffset = 0;
  elements.modeRail.querySelectorAll(".mode").forEach(button => {
    button.setAttribute("aria-pressed", String(button.dataset.mode === id));
  });
  renderSuggestions();
  syncPlaceholder(true);
}

function renderSuggestions() {
  const mode = MODES.find(item => item.id === activeMode) || MODES[0];
  const shown = [0, 1, 2].map(offset => mode.prompts[(suggestOffset + offset) % mode.prompts.length]);
  elements.suggestList.replaceChildren(...shown.map((prompt, index) => {
    const item = document.createElement("li");
    item.style.setProperty("--n", String(index));
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.prompt = prompt;
    button.innerHTML = icon("spark");
    const label = document.createElement("span");
    label.textContent = prompt.trim();
    button.append(label);
    button.addEventListener("click", () => {
      setComposerText(prompt, { focus: true, caretAtEnd: true });
      pulseComposer();
    });
    item.append(button);
    return item;
  }));
}

function renderRecents() {
  const recent = chats
    .filter(chat => chat.messages.length)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 4);
  elements.recentBlock.hidden = recent.length === 0;
  elements.recentList.replaceChildren(...recent.map(chat => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "recent";
    const lastAnswer = [...chat.messages].reverse().find(message => message.role === "assistant");
    const title = document.createElement("span");
    title.className = "recent-title";
    title.textContent = chat.title;
    const preview = document.createElement("span");
    preview.className = "recent-preview";
    preview.textContent = lastAnswer ? plainText(lastAnswer.content) : plainText(chat.messages.at(-1).content);
    const meta = document.createElement("span");
    meta.className = "recent-meta";
    const count = chat.messages.length;
    meta.textContent = `${formatRelative(chat.updatedAt)} · ${count} message${count === 1 ? "" : "s"}`;
    button.append(title, preview, meta);
    button.addEventListener("click", () => openChat(chat.id));
    return button;
  }));
}

/* Rotating placeholder: real example prompts, only while the box is idle */
let placeholderIndex = 0;
function syncPlaceholder(advance = false) {
  if (!isLobby()) {
    elements.message.placeholder = "Ask anything...";
    return;
  }
  if (document.activeElement === elements.message || elements.message.value) return;
  const mode = MODES.find(item => item.id === activeMode) || MODES[0];
  if (advance) placeholderIndex = 0;
  const options = ["Ask anything...", ...mode.prompts.map(prompt => prompt.trim().replace(/[:]$/, "…"))];
  elements.message.placeholder = options[placeholderIndex % options.length];
  placeholderIndex++;
}

/* ------------------------------------------------------------------ */
/* Dictation (only where the browser provides speech recognition)      */
/* ------------------------------------------------------------------ */
const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null;

function stopDictation() {
  recognition?.stop();
}

function toggleDictation() {
  if (recognition) {
    recognition.stop();
    return;
  }
  const session = new SpeechRecognitionCtor();
  session.lang = navigator.language || "en-US";
  session.interimResults = true;
  session.continuous = true;
  const base = elements.message.value;
  const separator = base && !/\s$/.test(base) ? " " : "";
  session.onresult = event => {
    let transcript = "";
    for (let index = 0; index < event.results.length; index++) transcript += event.results[index][0].transcript;
    setComposerText(base + separator + transcript.trimStart());
  };
  session.onerror = event => {
    if (event.error === "no-speech" || event.error === "aborted") return;
    const denied = event.error === "not-allowed" || event.error === "service-not-allowed";
    showNotice(denied
      ? "Microphone access is blocked. Allow it in your browser's site settings to dictate."
      : "Dictation stopped unexpectedly. You can type your message instead.");
  };
  session.onend = () => {
    recognition = null;
    elements.voice.setAttribute("aria-pressed", "false");
    elements.message.focus({ preventScroll: true });
  };
  try {
    session.start();
    recognition = session;
    elements.voice.setAttribute("aria-pressed", "true");
  } catch {
    showNotice("Dictation couldn't start. You can type your message instead.");
  }
}
/* ------------------------------------------------------------------ */
/* Edit, regenerate, retry                                             */
/* ------------------------------------------------------------------ */
let originalEditContent = "";

function cancelEdit() {
  if (pendingEditIndex !== null && elements.message.value === originalEditContent) {
    setComposerText("");
  }
  pendingEditIndex = null;
  originalEditContent = "";
  elements.editNotice.hidden = true;
}

function beginEdit(messageIndex) {
  const chat = getActiveChat();
  const message = chat?.messages[messageIndex];
  if (!message || message.role !== "user" || message.attachments?.length || isSending) return;
  pendingEditIndex = messageIndex;
  originalEditContent = message.content;
  elements.editNotice.hidden = false;
  setComposerText(message.content, { focus: true, caretAtEnd: true });
}

async function regenerateAnswer(answerIndex) {
  const chat = getActiveChat();
  const userIndex = answerIndex - 1;
  const userMessage = chat?.messages[userIndex];
  if (isSending || !chat || !userMessage || userMessage.role !== "user" || userMessage.attachments?.length) return;
  const prompt = userMessage.content;
  chat.messages.splice(userIndex);
  chat.updatedAt = Date.now();
  saveChats();
  renderChats();
  renderConversation();
  await sendMessage(prompt, []);
}

function attachmentsStillSelected(message) {
  const names = message.attachments || [];
  return names.length > 0 && selectedAttachments.length === names.length &&
    selectedAttachments.every((attachment, index) => attachment.name === names[index]);
}

async function retryLast() {
  const chat = getActiveChat();
  if (!chat || isSending) return;
  const index = chat.messages.length - 1;
  const message = chat.messages[index];
  if (message?.role !== "user") return;
  const hadFiles = Boolean(message.attachments?.length);
  const files = hadFiles ? (attachmentsStillSelected(message) ? selectedAttachments.slice() : null) : [];
  chat.messages.splice(index);
  chat.updatedAt = Date.now();
  lastError = null;
  saveChats();
  renderChats();
  renderConversation();
  if (files === null) {
    // File contents are never stored, so ask for them again instead of silently dropping them.
    setComposerText(message.content, { focus: true, caretAtEnd: true });
    showNotice("Attach your files again, then send. File contents aren't kept in chat history.");
    return;
  }
  await sendMessage(message.content, files);
}

/* ------------------------------------------------------------------ */
/* Sending (same /api/chat contract as before)                         */
/* ------------------------------------------------------------------ */
async function sendMessage(rawMessage, attachments = selectedAttachments.slice()) {
  const content = rawMessage.trim();
  if (isSending || (!content && !attachments.length)) return;
  const prompt = content || "Please review the attached files.";
  clearNotice();
  lastError = null;
  stopDictation();

  let chat = getActiveChat();
  if (!chat) {
    chat = { id: crypto.randomUUID(), title: "New chat", messages: [], updatedAt: Date.now() };
    chats.unshift(chat);
    activeChatId = chat.id;
  }
  const editedIndex = pendingEditIndex;
  const historyMessages = editedIndex !== null && chat.messages[editedIndex]?.role === "user"
    ? chat.messages.slice(0, editedIndex)
    : chat.messages;
  if (editedIndex !== null && historyMessages !== chat.messages) {
    chat.messages.splice(editedIndex);
    pendingEditIndex = null;
    originalEditContent = "";
    elements.editNotice.hidden = true;
  }
  if (!historyMessages.length) {
    chat.title = (content || attachments[0].name).replace(/\s+/g, " ").slice(0, 42);
  }
  const history = historyMessages.slice(-12).map(({ role, content: text }) => ({ role, content: text }));
  const userMessage = {
    role: "user",
    content: prompt,
    attachments: attachments.map(attachment => attachment.name),
    at: Date.now()
  };
  const imagePreviews = attachments.map(attachment =>
    attachment.mimeType.startsWith("image/") ? `data:${attachment.mimeType};base64,${attachment.data}` : null);
  if (imagePreviews.some(Boolean)) sessionPreviews.set(userMessage, imagePreviews);
  chat.messages.push(userMessage);
  chat.updatedAt = Date.now();
  saveChats();
  renderChats();

  isSending = true;
  window.clearTimeout(errorFlashTimer);
  errorFlashTimer = 0;
  updateAiState();
  elements.send.disabled = true;
  elements.message.disabled = true;
  elements.attachFiles.disabled = true;
  elements.openCamera.disabled = true;
  elements.voice.disabled = true;
  elements.send.classList.add("launch");
  window.setTimeout(() => elements.send.classList.remove("launch"), 600);
  renderAttachments();
  generationController = new AbortController();
  elements.stop.hidden = false;

  renderConversation({ animateFrom: chat.messages.length - 1 });
  const loading = createLoadingMessage(describeTargets(attachments));
  scrollToLatest();

  let succeeded = false;
  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: prompt,
        history,
        provider: elements.providerChoice.value,
        attachments: attachments.map(({ name, mimeType, data }) => ({ name, mimeType, data }))
      }),
      signal: generationController.signal
    });
    const data = await response.json();
    loading.stopWaiting();
    loading.remove();
    if (!response.ok) {
      const details = data.providers?.map(item => `${item.label}: ${item.error}`).join(" · ");
      lastError = {
        chatId: chat.id, kind: "error", title: "Couldn't get an answer",
        detail: details ? `${data.error} ${details}` : data.error || "The AI request failed."
      };
      flashErrorState();
      return;
    }
    if (typeof data.answer !== "string" || !data.provider) {
      throw new Error("The server returned an incomplete answer.");
    }

    chat.messages.push({ role: "assistant", content: data.answer, provider: data.provider, at: Date.now() });
    chat.updatedAt = Date.now();
    saveChats();
    succeeded = true;
    isSending = false;
    updateAiState();
    renderConversation({ animateFrom: chat.messages.length - 1, justDoneIndex: chat.messages.length - 1 });
    selectedAttachments = [];
    renderAttachments();
    renderProviders();
    renderChats();
  } catch (error) {
    loading.stopWaiting();
    loading.remove();
    if (error.name === "AbortError") {
      lastError = { chatId: chat.id, kind: "stopped", title: "Generation stopped", detail: "You stopped this request before an answer arrived." };
    } else {
      lastError = {
        chatId: chat.id, kind: "error", title: "Couldn't get an answer",
        detail: error.message === "The server returned an incomplete answer."
          ? error.message
          : "Couldn't connect to Klen. Check that the local server is running."
      };
      flashErrorState();
    }
  } finally {
    isSending = false;
    generationController = null;
    elements.stop.hidden = true;
    elements.send.disabled = false;
    elements.message.disabled = false;
    elements.attachFiles.disabled = false;
    elements.openCamera.disabled = false;
    elements.voice.disabled = false;
    renderAttachments();
    updateAiState();
    if (!succeeded) renderConversation();
    elements.message.focus({ preventScroll: true });
  }
}

/* ------------------------------------------------------------------ */
/* Sidebar                                                             */
/* ------------------------------------------------------------------ */
function openMobileSidebar() {
  elements.sidebar.classList.add("sidebar-open");
  elements.overlay.classList.add("visible");
}

function closeMobileSidebar() {
  elements.sidebar.classList.remove("sidebar-open");
  elements.overlay.classList.remove("visible");
}

function toggleSidebar() {
  if (window.matchMedia("(max-width: 700px)").matches) {
    elements.sidebar.classList.contains("sidebar-open") ? closeMobileSidebar() : openMobileSidebar();
    return;
  }
  $("#collapseSidebar").click();
}

function syncBrand() {
  $(".brand").setAttribute("aria-label", "klen home");
  document.title = "klen — Personal AI";
  document.querySelector('meta[name="theme-color"]').content = "#06070c";
  document.querySelectorAll(".assistant-avatar").forEach(avatar => {
    avatar.innerHTML = KLEN_MARK_SVG;
  });
}

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */
elements.providerChoice.addEventListener("change", syncProviderUi);

elements.form.addEventListener("submit", event => {
  event.preventDefault();
  const value = elements.message.value;
  if (!value.trim() && !selectedAttachments.length) return;
  setComposerText("");
  sendMessage(value, selectedAttachments.slice());
});

elements.stop.addEventListener("click", () => generationController?.abort());
elements.attachFiles.addEventListener("click", () => elements.fileInput.click());
elements.openCamera.addEventListener("click", () => elements.cameraInput.click());
elements.fileInput.addEventListener("change", async () => {
  await addSelectedFiles(elements.fileInput.files);
  elements.fileInput.value = "";
});
elements.cameraInput.addEventListener("change", async () => {
  await addSelectedFiles(elements.cameraInput.files);
  elements.cameraInput.value = "";
});

elements.message.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    elements.form.requestSubmit();
  }
  if (event.key === "ArrowUp" && !elements.message.value && pendingEditIndex === null) {
    const chat = getActiveChat();
    const index = chat ? chat.messages.map(message => message.role).lastIndexOf("user") : -1;
    if (index >= 0 && !chat.messages[index].attachments?.length) {
      event.preventDefault();
      beginEdit(index);
    }
  }
});
elements.message.addEventListener("input", () => {
  autosize();
  updateComposerState();
  updateViewportLayout();
});
elements.message.addEventListener("focus", () => syncPlaceholder());
elements.message.addEventListener("blur", () => syncPlaceholder());

elements.modelButton.addEventListener("click", () => (isModelMenuOpen() ? closeModelMenu() : openModelMenu()));
elements.modelMenu.addEventListener("keydown", event => {
  if (event.key === "ArrowDown") { event.preventDefault(); moveModelFocus(1); }
  else if (event.key === "ArrowUp") { event.preventDefault(); moveModelFocus(-1); }
  else if (event.key === "Home") { event.preventDefault(); moveModelFocus("start"); }
  else if (event.key === "End") { event.preventDefault(); moveModelFocus("end"); }
  else if (event.key === "Tab") closeModelMenu();
});
document.addEventListener("pointerdown", event => {
  if (isModelMenuOpen() && !elements.modelPicker.contains(event.target)) closeModelMenu();
});

elements.coreCenter.addEventListener("click", () => {
  chooseProvider("fastest");
  elements.message.focus({ preventScroll: true });
});
elements.coreNodes.addEventListener("click", event => {
  const node = event.target.closest(".core-node.ready");
  if (!node || node.disabled) return;
  chooseProvider(node.dataset.provider);
  elements.message.focus({ preventScroll: true });
});
for (const type of ["pointerover", "focusin"]) {
  elements.core.addEventListener(type, event => {
    const node = event.target.closest(".core-node");
    showCoreTip(node ? node.dataset.tip : event.target.closest(".core-center") ? elements.coreCenter.title : "");
  });
}
for (const type of ["pointerleave", "focusout"]) {
  elements.core.addEventListener(type, () => showCoreTip(""));
}

elements.suggestShuffle.addEventListener("click", () => {
  const mode = MODES.find(item => item.id === activeMode) || MODES[0];
  suggestOffset = (suggestOffset + 3) % mode.prompts.length;
  renderSuggestions();
});

if (SpeechRecognitionCtor) {
  elements.voice.hidden = false;
  elements.voice.addEventListener("click", toggleDictation);
}

$("#newChat").addEventListener("click", createChat);
$("#searchChats").addEventListener("input", renderChats);
$("#refreshProviders").addEventListener("click", refreshProviders);
$("#menuToggle").addEventListener("click", openMobileSidebar);
elements.overlay.addEventListener("click", closeMobileSidebar);
$("#collapseSidebar").addEventListener("click", event => {
  const layout = elements.sidebar.closest(".layout");
  const collapsed = layout.classList.toggle("sidebar-collapsed");
  event.currentTarget.setAttribute("aria-expanded", String(!collapsed));
  event.currentTarget.setAttribute("aria-label", collapsed ? "Expand sidebar" : "Collapse sidebar");
  event.currentTarget.title = collapsed ? "Expand sidebar (Ctrl/⌘ B)" : "Collapse sidebar (Ctrl/⌘ B)";
});
$("#settingsToggle").addEventListener("click", () => elements.settings.showModal());
$("#closeSettings").addEventListener("click", () => elements.settings.close());
$("#settingsDone").addEventListener("click", () => elements.settings.close());
$("#clearHistory").addEventListener("click", () => {
  if (!chats.length || !window.confirm("Delete all conversations saved in this browser? This cannot be undone.")) return;
  chats = [];
  activeChatId = null;
  lastError = null;
  cancelEdit();
  saveChats();
  renderChats();
  renderConversation();
});
$("#cancelEdit").addEventListener("click", () => {
  cancelEdit();
  elements.message.focus({ preventScroll: true });
  updateViewportLayout();
});
elements.jump.addEventListener("click", () => {
  window.scrollTo({ top: document.body.scrollHeight, behavior: reducedMotion.matches ? "auto" : "smooth" });
});

document.addEventListener("keydown", event => {
  const isApple = navigator.platform.toLowerCase().includes("mac");
  const mod = isApple ? event.metaKey : event.ctrlKey;
  const key = event.key.toLowerCase();
  if (mod && key === "k") {
    event.preventDefault();
    createChat();
  } else if (mod && key === "b") {
    event.preventDefault();
    toggleSidebar();
  } else if (event.altKey && key === "m" || event.altKey && event.code === "KeyM") {
    event.preventDefault();
    isModelMenuOpen() ? closeModelMenu({ returnFocus: true }) : openModelMenu();
  }
  const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
  if (event.key === "/" && !typing && !document.querySelector("dialog[open]")) {
    event.preventDefault();
    $("#searchChats").focus();
  }
  if (event.key === "Escape") {
    if (isModelMenuOpen()) closeModelMenu({ returnFocus: true });
    else if (isSending) generationController?.abort();
    else closeMobileSidebar();
  }
});

let scrollQueued = false;
window.addEventListener("scroll", () => {
  if (scrollQueued) return;
  scrollQueued = true;
  window.requestAnimationFrame(() => {
    scrollQueued = false;
    elements.topbar.classList.toggle("scrolled", window.scrollY > 8);
    updateJump();
  });
}, { passive: true });
window.addEventListener("resize", () => { updateViewportLayout(); updateJump(); });
window.visualViewport?.addEventListener("resize", updateViewportLayout);
if ("ResizeObserver" in window) new ResizeObserver(updateViewportLayout).observe(elements.form);

/* Ambient spotlight follows the pointer (fine pointers only) */
if (finePointer.matches) {
  let pointerFrame = 0;
  let pointerX = 0;
  let pointerY = 0;
  window.addEventListener("pointermove", event => {
    pointerX = event.clientX;
    pointerY = event.clientY;
    if (pointerFrame || reducedMotion.matches) return;
    pointerFrame = window.requestAnimationFrame(() => {
      pointerFrame = 0;
      elements.ambientSpot.classList.add("on");
      elements.ambientSpot.style.transform = `translate3d(${pointerX - 310}px, ${pointerY - 310}px, 0)`;
    });
  }, { passive: true });
}

/* ------------------------------------------------------------------ */
/* Start                                                               */
/* ------------------------------------------------------------------ */
async function initialize() {
  splitHeroWords();
  renderModes();
  renderSuggestions();
  renderChats();
  renderConversation();
  renderHeroText();
  updateAiState();
  updateViewportLayout();
  window.setTimeout(() => elements.welcome.classList.add("seen"), 3500);
  window.setInterval(() => { if (isLobby() && !document.hidden) syncPlaceholder(); }, 5000);
  await refreshProviders();
}

initialize();
