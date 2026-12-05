const KLEN_MARK_SVG = '<img src="/klen-logo-light.png" alt="" class="assistant-logo">';
const ANONYMOUS_MARK_SVG = '<svg class="anonymous-mark" viewBox="0 0 120 120" aria-hidden="true" focusable="false"><path class="mask-outline" d="M24 27Q60 10 96 27L88 73Q83 94 60 107Q37 94 32 73Z"/><path class="mask-detail" d="M34 48Q45 38 56 48Q45 55 34 48ZM64 48Q75 38 86 48Q75 55 64 48ZM60 48 56 66Q60 71 64 66M60 76Q51 72 43 78Q51 91 60 82Q69 91 77 78Q69 72 60 76ZM49 96Q60 100 71 96"/></svg>';
const $ = selector => document.querySelector(selector);
const STORAGE_KEY = "klen-personal-ai:chats:v1";
const MAX_ATTACHMENTS = 4;
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_ATTACHMENT_BYTES = 6 * 1024 * 1024;
const MAX_TEXT_FILE_BYTES = 256 * 1024;
const MAX_TOTAL_TEXT_FILE_BYTES = 512 * 1024;
const elements = {
  sidebar: $("#sidebar"),
  overlay: $("#mobileOverlay"),
  welcome: $("#welcome"),
  conversation: $("#conversation"),
  chatList: $("#chatList"),
  form: $("#chatForm"),
  message: $("#message"),
  send: $("#send"),
  stop: $("#stopGeneration"),
  attachmentPreview: $("#attachmentPreview"),
  attachFiles: $("#attachFiles"),
  openCamera: $("#openCamera"),
  fileInput: $("#fileInput"),
  cameraInput: $("#cameraInput"),
  providerChoice: $("#providerChoice"),
  providerList: $("#providerList"),
  notice: $("#notice"),
  authGate: $("#authGate"),
  authForm: $("#authForm"),
  authPassword: $("#authPassword"),
  authError: $("#authError"),
  authSubmit: $("#authSubmit"),
  signOut: $("#signOut"),
  editNotice: $("#editNotice"),
  settings: $("#settingsDialog")
};

let chats = loadChats();
let activeChatId = null;
let providers = [];
let selectedAttachments = [];
let isSending = false;
let generationController = null;
let pendingEditIndex = null;
let authRequired = false;
let authenticated = false;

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
    .replace(/\*\*(.+?)\*\*|__(.+?)__/g, (_match, a, b) => `<strong>${a || b}</strong>`)
    .replace(/\*(.+?)\*|_(.+?)_/g, (_match, a, b) => `<em>${a || b}</em>`)
    .replace(/~~(.+?)~~/g, "<del>$1</del>")
    .replace(/\\\((.+?)\\\)/g, '<span class="math-inline">$1</span>');
  return text.replace(/\u0000(\d+)\u0000/g, (_match, index) => fragments[Number(index)] || "");
}

function highlightCode(source) {
  const pattern = /(\/\/[^\n]*|#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:async|await|break|case|catch|class|const|continue|def|else|elif|export|extends|false|for|from|function|if|import|in|interface|let|new|null|of|print|return|self|static|throw|true|try|undefined|var|while|with|yield)\b|\b\d+(?:\.\d+)?\b|[A-Za-z_$][\w$]*)/g;
  let output = "";
  let cursor = 0;
  for (const match of source.matchAll(pattern)) {
    output += escapeHtml(source.slice(cursor, match.index));
    const token = match[0];
    let tokenClass = "token-function";
    if (/^(?:\/\/|#)/.test(token)) tokenClass = "token-comment";
    else if (/^(?:"|'|`)/.test(token)) tokenClass = "token-string";
    else if (/^\d/.test(token)) tokenClass = "token-number";
    else if (/^(?:async|await|break|case|catch|class|const|continue|def|else|elif|export|extends|false|for|from|function|if|import|in|interface|let|new|null|of|print|return|self|static|throw|true|try|undefined|var|while|with|yield)$/.test(token)) tokenClass = "token-keyword";
    output += `<span class="${tokenClass}">${escapeHtml(token)}</span>`;
    cursor = match.index + token.length;
  }
  return output + escapeHtml(source.slice(cursor));
}

function renderCodeBlock(code, language) {
  const label = language || "code";
  return `<div class="code-block"><div class="code-toolbar"><span class="code-language">${escapeHtml(label)}</span><button class="code-copy" type="button" aria-label="Copy code">Copy code</button></div><pre><code>${highlightCode(code)}</code></pre></div>`;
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
      const items = [];
      while (index < lines.length) {
        const item = lines[index].match(/^\s*(?:([-+*])|(\d+)[.)])\s+(.+)$/);
        if (!item || Boolean(item[2]) !== ordered) break;
        items.push(`<li>${renderInlineMarkdown(item[3])}</li>`);
        index++;
      }
      const tag = ordered ? "ol" : "ul";
      output.push(`<${tag}>${items.join("")}</${tag}>`);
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

function providerSupportsAttachments(provider) {
  return selectedAttachments.every(attachment => {
    if (attachment.mimeType === "text/plain") return true;
    if (attachment.mimeType === "application/pdf") return provider.supportsDocuments;
    return provider.supportsImages;
  });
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
      const icon = document.createElement("span");
      icon.className = "attachment-icon";
      icon.textContent = attachment.mimeType === "application/pdf" ? "PDF" : "TXT";
      item.append(icon);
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

function createChat() {
  cancelEdit();
  const chat = { id: crypto.randomUUID(), title: "New chat", messages: [], updatedAt: Date.now() };
  chats.unshift(chat);
  activeChatId = chat.id;
  saveChats();
  renderChats();
  renderConversation();
  closeMobileSidebar();
  elements.message.focus();
}

function getActiveChat() {
  return chats.find(chat => chat.id === activeChatId) || null;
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
    return;
  }

  for (const chat of visibleChats) {
    const row = document.createElement("div");
    row.className = `chat-row${chat.id === activeChatId ? " active" : ""}`;
    const open = document.createElement("button");
    open.className = "chat-open";
    open.textContent = chat.title;
    open.title = chat.title;
    open.addEventListener("click", () => {
      cancelEdit();
      activeChatId = chat.id;
      renderChats();
      renderConversation();
      closeMobileSidebar();
    });
    const remove = document.createElement("button");
    remove.className = "chat-delete";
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
}

function appendMessage(role, content, metadata, attachmentNames = [], options = {}) {
  const row = document.createElement("article");
  row.className = `message ${role === "user" ? "message-user" : "message-assistant"}`;
  if (role === "assistant") {
    const avatar = document.createElement("div");
    avatar.className = "assistant-avatar";
    avatar.innerHTML = document.body.classList.contains("anonymous-mode")
      ? ANONYMOUS_MARK_SVG
      : KLEN_MARK_SVG;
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
  }
  const text = document.createElement("div");
  text.className = "message-text";
  if (options.loading) {
    const pulse = document.createElement("span");
    pulse.className = "thinking-pulse";
    text.append(pulse, document.createTextNode(content));
  } else if (role === "assistant") {
    text.innerHTML = renderMarkdown(content);
  } else {
    text.textContent = content;
  }
  contentGroup.append(text);

  if (attachmentNames.length) {
    const files = document.createElement("div");
    files.className = "message-attachments";
    for (const name of attachmentNames) {
      const file = document.createElement("span");
      file.textContent = name;
      files.append(file);
    }
    contentGroup.append(files);
  }

  if (metadata) {
    const source = document.createElement("div");
    source.className = "answer-source";
    source.innerHTML = '<span class="source-check" aria-hidden="true">✓</span>';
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

  if (!options.loading) {
    const actions = document.createElement("div");
    actions.className = "message-actions";
    if (role === "assistant") {
      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "message-action";
      copy.textContent = "Copy response";
      copy.setAttribute("aria-label", "Copy response");
      copy.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(content);
          copy.textContent = "Copied";
          window.setTimeout(() => { copy.textContent = "Copy response"; }, 1400);
        } catch {
          showNotice("Couldn't copy the response. Check your browser clipboard permissions.");
        }
      });
      actions.append(copy);
      if (options.canRegenerate) {
        const regenerate = document.createElement("button");
        regenerate.type = "button";
        regenerate.className = "message-action";
        regenerate.textContent = "Regenerate";
        regenerate.addEventListener("click", () => regenerateAnswer(options.messageIndex));
        actions.append(regenerate);
      }
    } else if (options.canEdit) {
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "message-action";
      edit.textContent = "Edit";
      edit.addEventListener("click", () => beginEdit(options.messageIndex));
      actions.append(edit);
    }

    for (const button of text.querySelectorAll(".code-copy")) {
      button.addEventListener("click", async () => {
        const code = button.closest(".code-block")?.querySelector("pre code")?.textContent || "";
        try {
          await navigator.clipboard.writeText(code);
          button.textContent = "Copied";
          button.classList.add("copied");
          window.setTimeout(() => {
            button.textContent = "Copy code";
            button.classList.remove("copied");
          }, 1400);
        } catch {
          showNotice("Couldn't copy the code. Check your browser clipboard permissions.");
        }
      });
    }
    if (actions.childElementCount) contentGroup.append(actions);
  }
  body.append(contentGroup);
  row.append(body);
  elements.conversation.append(row);
  return row;
}

function renderConversation() {
  const chat = getActiveChat();
  elements.conversation.replaceChildren();
  elements.welcome.hidden = Boolean(chat?.messages.length);
  $("#currentTitle").textContent = chat?.title || "New chat";
  if (!chat) return;

  const lastIndex = chat.messages.length - 1;
  const lastUserIndex = chat.messages.map(message => message.role).lastIndexOf("user");
  for (const [index, message] of chat.messages.entries()) {
    appendMessage(message.role, message.content, message.provider, message.attachments, {
      messageIndex: index,
      canEdit: message.role === "user" && !(message.attachments?.length),
      canRegenerate: index === lastIndex && message.role === "assistant" &&
        lastUserIndex === index - 1 && !(chat.messages[lastUserIndex]?.attachments?.length)
    });
  }
  scrollToLatest();
}

function scrollToLatest() {
  window.requestAnimationFrame(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" }));
}

function updateViewportLayout() {
  const height = window.visualViewport?.height || window.innerHeight;
  document.documentElement.style.setProperty("--viewport-height", `${height}px`);
  document.documentElement.style.setProperty("--composer-height", `${elements.form.offsetHeight}px`);
}

if ("ResizeObserver" in window) {
  new ResizeObserver(updateViewportLayout).observe(elements.form);
}
window.addEventListener("resize", updateViewportLayout);
window.visualViewport?.addEventListener("resize", updateViewportLayout);
updateViewportLayout();

function showNotice(message) {
  elements.notice.textContent = message;
  elements.notice.hidden = false;
}

function clearNotice() {
  elements.notice.hidden = true;
  elements.notice.textContent = "";
}

async function refreshProviders() {
  try {
    const response = await fetch("/api/status");
    if (!response.ok) throw new Error("Unable to read provider status.");
    const data = await response.json();
    providers = data.providers;
    renderProviders();
  } catch {
    elements.providerList.innerHTML = '<p class="muted small">Could not reach the local server.</p>';
    $("#connectedCount").textContent = "Server unavailable";
  }
}

function showAuthGate(show) {
  elements.authGate.hidden = !show;
  elements.signOut.hidden = !authRequired || !authenticated;
  if (show) elements.authPassword.focus();
}

async function initialize() {
  renderChats();
  renderConversation();

  try {
    const response = await fetch("/api/auth");
    if (!response.ok) throw new Error("Could not check site access.");
    const auth = await response.json();
    authRequired = auth.required;
    authenticated = auth.authenticated;
    if (authRequired && !authenticated) {
      showAuthGate(true);
      return;
    }
    showAuthGate(false);
    await refreshProviders();
  } catch {
    showNotice("Couldn't connect to the local server.");
  }
}

function renderProviders() {
  const previousProvider = elements.providerChoice.value;
  elements.providerList.replaceChildren();
  const connected = providers.filter(provider => provider.ready);
  $("#connectedCount").textContent = connected.length
    ? `${connected.length} provider${connected.length === 1 ? "" : "s"} ready`
    : "No providers connected";

  elements.providerChoice.replaceChildren();
  const automatic = document.createElement("option");
  automatic.value = "fastest";
  automatic.textContent = "Fastest available";
  automatic.disabled = !connected.some(providerSupportsAttachments);
  elements.providerChoice.append(automatic);

  for (const provider of providers) {
    const item = document.createElement("div");
    item.className = "provider-item";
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
    state.textContent = provider.ready ? "READY" : "ADD KEY";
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
  syncAnonymousMode();

  if (selectedAttachments.length && automatic.disabled) {
    showNotice("Connect Gemini or Anthropic to read images and PDFs. Text files work with any connected provider.");
  }
}

let originalEditContent = "";

function cancelEdit() {
  if (pendingEditIndex !== null && elements.message.value === originalEditContent) {
    elements.message.value = "";
    elements.message.style.height = "auto";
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
  elements.message.value = message.content;
  elements.message.style.height = "auto";
  elements.message.style.height = `${Math.min(elements.message.scrollHeight, 180)}px`;
  elements.editNotice.hidden = false;
  elements.message.focus();
  updateViewportLayout();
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

async function sendMessage(rawMessage, attachments = selectedAttachments.slice()) {
  const content = rawMessage.trim();
  if (isSending || (!content && !attachments.length)) return;
  const prompt = content || "Please review the attached files.";
  clearNotice();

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
  chat.messages.push({
    role: "user",
    content: prompt,
    attachments: attachments.map(attachment => attachment.name)
  });
  chat.updatedAt = Date.now();
  saveChats();
  renderChats();
  renderConversation();

  isSending = true;
  elements.send.disabled = true;
  elements.message.disabled = true;
  elements.attachFiles.disabled = true;
  elements.openCamera.disabled = true;
  renderAttachments();
  generationController = new AbortController();
  elements.stop.hidden = false;
  const loading = appendMessage("assistant", "Working through your prompt", null, [], { loading: true });
  loading.classList.add("message-loading");
  scrollToLatest();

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
    loading.remove();
    if (!response.ok) {
      const details = data.providers?.map(item => `${item.label}: ${item.error}`).join(" · ");
      showNotice(details ? `${data.error} ${details}` : data.error || "The AI request failed.");
      return;
    }
    if (typeof data.answer !== "string" || !data.provider) {
      throw new Error("The server returned an incomplete answer.");
    }

    const assistantMessage = {
      role: "assistant",
      content: data.answer,
      provider: data.provider
    };
    chat.messages.push(assistantMessage);
    chat.updatedAt = Date.now();
    saveChats();
    renderConversation();
    selectedAttachments = [];
    renderAttachments();
    renderProviders();
    renderChats();
    scrollToLatest();
  } catch (error) {
    loading.remove();
    if (error.name === "AbortError") {
      showNotice("Generation stopped.");
    } else {
      showNotice(error.message === "The server returned an incomplete answer."
        ? error.message
        : "Couldn't connect to Klen. Check that the local server is running.");
    }
  } finally {
    isSending = false;
    generationController = null;
    elements.stop.hidden = true;
    elements.send.disabled = false;
    elements.message.disabled = false;
    elements.attachFiles.disabled = false;
    elements.openCamera.disabled = false;
    renderAttachments();
    elements.message.focus();
  }
}

function openMobileSidebar() {
  elements.sidebar.classList.add("sidebar-open");
  elements.overlay.classList.add("visible");
}

function closeMobileSidebar() {
  elements.sidebar.classList.remove("sidebar-open");
  elements.overlay.classList.remove("visible");
}

function syncAnonymousMode() {
  const active = elements.providerChoice.value === "oneai";
  document.body.classList.toggle("anonymous-mode", active);
  $(".brand").setAttribute("aria-label", active ? "Anonymous home" : "klen home");
  $("#welcomeOverline").textContent = active ? "ANONYMOUS INTELLIGENCE" : "KLEN CORE · PERSONAL INTELLIGENCE";
  document.title = active ? "Anonymous — klen" : "klen — Personal AI";
  document.querySelector('meta[name="theme-color"]').content = active ? "#000000" : "#080a10";
  document.querySelectorAll(".assistant-avatar").forEach(avatar => {
    avatar.innerHTML = active ? ANONYMOUS_MARK_SVG : KLEN_MARK_SVG;
  });
}

elements.providerChoice.addEventListener("change", syncAnonymousMode);

elements.form.addEventListener("submit", event => {
  event.preventDefault();
  const value = elements.message.value;
  if (!value.trim() && !selectedAttachments.length) return;
  if (value.trim().toLowerCase() === "/anonymous" && !selectedAttachments.length) {
    const anonymousProvider = providers.find(provider => provider.name === "oneai");
    if (!anonymousProvider?.ready) {
      showNotice("Anonymous mode isn't connected. Set ONEAIAPIKEY_API_KEY on the server, then refresh providers.");
      return;
    }
    elements.providerChoice.value = "oneai";
    syncAnonymousMode();
    elements.message.value = "";
    elements.message.style.height = "auto";
    showNotice("Anonymous (OneAI) selected. It will stay selected until you choose another provider.");
    return;
  }
  elements.message.value = "";
  elements.message.style.height = "auto";
  sendMessage(value, selectedAttachments.slice());
  updateViewportLayout();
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

elements.authForm.addEventListener("submit", async event => {
  event.preventDefault();
  elements.authError.hidden = true;
  elements.authSubmit.disabled = true;
  try {
    const response = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: elements.authPassword.value })
    });
    const data = await response.json();
    if (!response.ok) {
      elements.authError.textContent = data.error || "Unable to sign in.";
      elements.authError.hidden = false;
      return;
    }
    elements.authPassword.value = "";
    authenticated = true;
    showAuthGate(false);
    clearNotice();
    await refreshProviders();
  } catch {
    elements.authError.textContent = "Couldn't reach the sign-in service.";
    elements.authError.hidden = false;
  } finally {
    elements.authSubmit.disabled = false;
  }
});

elements.signOut.addEventListener("click", async () => {
  try {
    const response = await fetch("/api/logout", { method: "POST" });
    if (!response.ok) throw new Error("Sign out failed.");
    authenticated = false;
    showAuthGate(true);
  } catch {
    showNotice("Couldn't sign out. Please try again.");
  }
});

elements.message.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    elements.form.requestSubmit();
  }
});

elements.message.addEventListener("input", () => {
  elements.message.style.height = "auto";
  elements.message.style.height = `${Math.min(elements.message.scrollHeight, 180)}px`;
  updateViewportLayout();
});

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
  event.currentTarget.title = collapsed ? "Expand sidebar" : "Collapse sidebar";
});
$("#settingsToggle").addEventListener("click", () => elements.settings.showModal());
$("#closeSettings").addEventListener("click", () => elements.settings.close());
$("#settingsDone").addEventListener("click", () => elements.settings.close());
$("#clearHistory").addEventListener("click", () => {
  if (!chats.length || !window.confirm("Delete all conversations saved in this browser? This cannot be undone.")) return;
  chats = [];
  activeChatId = null;
  cancelEdit();
  saveChats();
  renderChats();
  renderConversation();
});
$("#cancelEdit").addEventListener("click", () => {
  cancelEdit();
  elements.message.focus();
  updateViewportLayout();
});
document.querySelectorAll("[data-prompt]").forEach(button => {
  button.addEventListener("click", () => {
    elements.message.value = button.dataset.prompt;
    elements.message.focus();
  });
});
document.addEventListener("keydown", event => {
  const isApple = navigator.platform.toLowerCase().includes("mac");
  if ((isApple ? event.metaKey : event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    createChat();
  }
  if (event.key === "/" && document.activeElement !== elements.message &&
      document.activeElement !== $("#searchChats")) {
    event.preventDefault();
    $("#searchChats").focus();
  }
  if (event.key === "Escape") closeMobileSidebar();
});

initialize();
