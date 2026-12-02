const KLEN_MARK_SVG = '<svg class="klen-mark" viewBox="0 0 240 240" aria-hidden="true" focusable="false"><path class="k-line k-a" pathLength="1" d="M30 150 C22 128 56 112 96 98 C140 82 190 50 202 72 C212 92 168 108 140 96 C112 84 96 40 126 34 C156 28 176 74 184 118 C190 150 214 168 196 192 C178 214 128 200 100 176 C78 156 96 128 120 140"/><path class="k-line k-b" pathLength="1" d="M100 112 H150 V162 H110 V130 H136 V148"/><circle class="k-dot" cx="214" cy="40" r="9"/></svg>';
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
  signOut: $("#signOut")
};

let chats = loadChats();
let activeChatId = null;
let providers = [];
let selectedAttachments = [];
let isSending = false;
let authRequired = false;
let authenticated = false;

function loadChats() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(saved) ? saved.filter(chat =>
      chat && typeof chat.id === "string" && typeof chat.title === "string" &&
      Array.isArray(chat.messages)
    ) : [];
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

function appendMessage(role, content, metadata, attachmentNames = []) {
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
  if (role === "assistant") {
    const label = document.createElement("div");
    label.className = "message-label";
    label.textContent = "Klen";
    body.append(label);
  }
  const text = document.createElement("div");
  text.className = "message-text";
  text.textContent = content;
  body.append(text);

  if (attachmentNames.length) {
    const files = document.createElement("div");
    files.className = "message-attachments";
    for (const name of attachmentNames) {
      const file = document.createElement("span");
      file.textContent = name;
      files.append(file);
    }
    body.append(files);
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
    body.append(source);
  }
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

  for (const message of chat.messages) {
    appendMessage(message.role, message.content, message.provider, message.attachments);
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
  if (!chat.messages.length) {
    chat.title = (content || attachments[0].name).replace(/\s+/g, " ").slice(0, 42);
  }
  const history = chat.messages.slice(-12).map(({ role, content: text }) => ({ role, content: text }));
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
  const loading = appendMessage("assistant", "Finding the quickest connected AI…");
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
      })
    });
    const data = await response.json();
    loading.remove();
    if (!response.ok) {
      const details = data.providers?.map(item => `${item.label}: ${item.error}`).join(" · ");
      showNotice(details ? `${data.error} ${details}` : data.error || "The AI request failed.");
      return;
    }

    const assistantMessage = {
      role: "assistant",
      content: data.answer,
      provider: data.provider
    };
    chat.messages.push(assistantMessage);
    chat.updatedAt = Date.now();
    saveChats();
    appendMessage("assistant", assistantMessage.content, assistantMessage.provider);
    selectedAttachments = [];
    renderAttachments();
    renderProviders();
    renderChats();
    scrollToLatest();
  } catch {
    loading.remove();
    showNotice("Couldn't connect to Klen. Check that the local server is running.");
  } finally {
    isSending = false;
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
  $(".brand").setAttribute("aria-label", active ? "Anonymous home" : "Klen home");
  $("#welcomeOverline").textContent = active ? "ANONYMOUS INTELLIGENCE" : "KLEN INTELLIGENCE";
  document.title = active ? "Anonymous — Klen" : "Klen — Personal AI";
  document.querySelector('meta[name="theme-color"]').content = active ? "#000000" : "#090b10";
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
});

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
});

$("#newChat").addEventListener("click", createChat);
$("#searchChats").addEventListener("input", renderChats);
$("#refreshProviders").addEventListener("click", refreshProviders);
$("#menuToggle").addEventListener("click", openMobileSidebar);
elements.overlay.addEventListener("click", closeMobileSidebar);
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
