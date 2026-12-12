const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const STORE = { state: "knockoutgpt-state-v2", history: "knockoutgpt-chat-v1", memories: "knockoutgpt-memories-v1", code: "knockoutgpt-code-v1", memoryCollapsed: "knockoutgpt-memory-collapsed" };

const defaultCode = `pet.addAction("Підбадьорити", () => {
  pet.change({ mood: 12, energy: -3 });
  pet.emote("happy");
  pet.say("О, це спрацювало! Я знову в строю.");
});`;
const defaults = { name: "Зразок", dna: "EA68-9FC9", prompt: "", emotion: "neutral", speech: "Я прокинувся. Розкажи мені про себе!", stats: { food: 64, energy: 58, mood: 60, stability: 74 }, quests: {} };
function readStore(key, fallback) { try { const value = localStorage.getItem(key); return value ? JSON.parse(value) : fallback; } catch (_) { return fallback; } }
const oldState = readStore("zrazok-demo", {});
const state = { ...defaults, ...oldState, ...readStore(STORE.state, {}) };
state.stats = { ...defaults.stats, ...(state.stats || {}) };
state.quests = state.quests || {};
let chatHistory = readStore(STORE.history, []);
let memories = readStore(STORE.memories, []);
let actions = [];
let isThinking = false;

const statInfo = {
  food: ["Ситість", "food"],
  energy: ["Енергія", "energy"],
  mood: ["Настрій", "heart"],
  stability: ["Стабільність", "shield"]
};
const emotionNames = { neutral: "спокій", happy: "радість", sad: "сум", angry: "злість", sleepy: "сон", shock: "шок", love: "закоханість", bored: "нудьга", smug: "самовдоволення", think: "роздуми", glitch: "глюк" };
const baseActions = [
  { label: "Погодувати", icon: "food", fn: () => { change({ food: 12, mood: 3 }); emote("happy"); say("Дякую! Це було дуже смачно."); } },
  { label: "Пограти", icon: "spark", fn: () => { change({ energy: -7, mood: 10, stability: 4 }); emote("happy"); say("Ще раз! Ще раз!"); } },
  { label: "Спати", icon: "moon", fn: () => { change({ energy: 14, food: -3 }); emote("sleepy"); say("Заряджаю внутрішні пікселі…"); } }
];
actions = [...baseActions];

function persistState() { try { localStorage.setItem(STORE.state, JSON.stringify(state)); } catch (_) {} }
function persistHistory() { try { localStorage.setItem(STORE.history, JSON.stringify(chatHistory.slice(-80))); } catch (_) {} }
function persistMemories() { try { localStorage.setItem(STORE.memories, JSON.stringify(memories.slice(0, 12))); } catch (_) {} }
function icon(name, className = "icon") { return `<svg class="${className}" aria-hidden="true"><use href="#i-${name}"/></svg>`; }
function escapeHtml(value) { return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char])); }

function renderSidebar() {
  $("#sideDna").textContent = state.dna;
  $("#creature").setAttribute("class", `creature emotion-${emotionNames[state.emotion] ? state.emotion : "neutral"}`);
  $("#speechBubble").textContent = state.speech;
  $("#moodLabel").textContent = emotionNames[state.emotion] || "спокій";
  $("#petStatus").textContent = state.name === "Зразок" ? "Твій зразок поруч" : `Твій ${state.name} поруч`;
  $("#chatTitleName").textContent = state.name;
  const eyeL = $("#petEyeL");
  const eyeR = $("#petEyeR");
  const mouth = $("#petMouth");
  eyeL.setAttribute("ry", state.emotion === "sleepy" || state.emotion === "happy" ? "3" : state.emotion === "shock" ? "10" : "7");
  eyeR.setAttribute("ry", state.emotion === "sleepy" || state.emotion === "happy" ? "3" : state.emotion === "shock" ? "10" : "7");
  mouth.setAttribute("d", state.emotion === "happy" || state.emotion === "love" ? "M105 148q15 13 30 0" : state.emotion === "sad" ? "M108 159q12 -11 24 0" : "M108 151q12 1 24 0");
  $("#stats").innerHTML = Object.entries(state.stats).map(([key, value]) => {
    const [label, glyph] = statInfo[key];
    return `<div class="stat"><span class="stat-name"><i class="stat-icon">${icon(glyph)}</i>${label}</span><span class="stat-bar"><span style="width:${Math.max(0, Math.min(100, Number(value) || 0))}%"></span></span><b>${Math.round(Number(value) || 0)}</b></div>`;
  }).join("");
  $("#actions").innerHTML = actions.map((action, index) => `<button class="side-action" data-action="${index}"><span class="action-icon">${icon(action.icon || "spark")}</span><span>${escapeHtml(action.label)}</span></button>`).join("");
  $$('[data-action]').forEach((button) => button.addEventListener("click", () => actions[Number(button.dataset.action)]?.fn()));
  persistState();
}

function saveHistoryMessage(role, text) {
  chatHistory.push({ role, text: String(text), time: Date.now() });
  chatHistory = chatHistory.slice(-80);
  persistHistory();
}

function scrollChatToBottom() {
  const log = $("#chatLog");
  requestAnimationFrame(() => { log.scrollTop = log.scrollHeight; });
}

function renderWelcome() {
  if (chatHistory.length) return;
  $("#chatLog").innerHTML = `<div class="chat-empty"><span class="empty-icon">${icon("chat")}</span><b>Тут починається ваша історія</b><br>Напиши йому — він запам’ятає важливе.</div>`;
}

function addChatMessage(text, role, options = {}) {
  $("#chatLog .chat-empty")?.remove();
  const item = document.createElement("article");
  item.className = `chat-message ${role === "user" ? "user-message" : "pet-message"}`;
  const author = role === "user" ? "Ти" : state.name;
  const time = options.time ? new Date(options.time) : new Date();
  item.innerHTML = `<b>${escapeHtml(author)}</b><p>${escapeHtml(text)}</p><div class="message-time">${time.toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" })}</div>`;
  $("#chatLog").append(item);
  scrollChatToBottom();
  return item;
}

function renderHistory() {
  $("#chatLog").innerHTML = "";
  if (!chatHistory.length) { renderWelcome(); return; }
  chatHistory.forEach((message) => addChatMessage(message.text, message.role, { time: message.time }));
}

function renderMemories() {
  const list = $("#memoryList");
  const countText = memories.length ? `${memories.length} ${memories.length === 1 ? "спогад" : memories.length < 5 ? "спогади" : "спогадів"}` : "Поки спогадів немає";
  $("#memoryCount").textContent = countText;
  $("#homeMemoryCount").textContent = memories.length ? `${countText} про тебе` : "Поки без спогадів";
  if (!memories.length) {
    list.innerHTML = `<p class="memory-empty">Тут з’являться його спогади про тебе: важливі факти, уподобання та ваші маленькі історії.</p>`;
    return;
  }
  list.innerHTML = memories.map((memory, index) => `<div class="memory-chip"><span>${escapeHtml(memory)}</span><button type="button" data-forget="${index}" aria-label="Забути цей спогад">${icon("close")}</button></div>`).join("") + `<button id="clearMemories" class="memory-clear" type="button">Забути все</button>`;
  $$('[data-forget]').forEach((button) => button.addEventListener("click", () => {
    memories.splice(Number(button.dataset.forget), 1);
    persistMemories();
    renderMemories();
  }));
  $("#clearMemories")?.addEventListener("click", clearMemories);
}

function clearMemories() {
  memories = [];
  persistMemories();
  renderMemories();
}

function setTyping(active) {
  $("#typingMessage")?.remove();
  $("#sendButton").disabled = active;
  $("#sendButton").classList.toggle("is-thinking", active);
  $("#sendButton span").textContent = active ? "Думаю…" : "Надіслати";
  $("#chatInput").disabled = active;
  if (!active) return;
  const item = document.createElement("article");
  item.id = "typingMessage";
  item.className = "chat-message pet-message typing-message";
  item.innerHTML = `<b>${escapeHtml(state.name)}</b><p>Думаю<span class="typing-dots">…</span></p>`;
  $("#chatLog").append(item);
  scrollChatToBottom();
}

function normalizeReply(value) {
  let text = value;
  for (let attempt = 0; attempt < 3 && typeof text === "string" && text.trim().startsWith("{"); attempt += 1) {
    try { const nested = JSON.parse(text); text = nested.reply || nested.text || text; } catch (_) { break; }
  }
  return String(text || "").trim();
}

function addMemories(updates) {
  if (!Array.isArray(updates)) return;
  updates.forEach((item) => {
    const value = String(item || "").replace(/\s+/g, " ").trim().slice(0, 150);
    if (!value || memories.some((saved) => saved.toLocaleLowerCase() === value.toLocaleLowerCase())) return;
    memories.unshift(value);
  });
  memories = memories.slice(0, 12);
  persistMemories();
  renderMemories();
}

async function speakText(text) {
  const voiceId = $("#voiceSelect")?.value;
  if (!voiceId) return;
  try {
    const response = await fetch("/api/speak", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, voice_id: voiceId }) });
    if (!response.ok) return;
    const audio = new Audio(URL.createObjectURL(await response.blob()));
    await audio.play();
  } catch (_) {}
}

async function sendMessage(rawMessage) {
  const message = String(rawMessage || "").trim();
  if (!message || isThinking) return;
  isThinking = true;
  $("#chatError").hidden = true;
  saveHistoryMessage("user", message);
  addChatMessage(message, "user");
  say("Слухаю тебе…");
  setTyping(true);
  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message,
        history: chatHistory.slice(-16).map(({ role, text }) => ({ role, text })),
        memories,
        name: state.name,
        dna: state.dna,
        character: state.prompt,
        stats: state.stats
      })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Сервер не відповів");
    const text = normalizeReply(data.reply || data.text);
    if (!text) throw new Error("Модель повернула порожню відповідь");
    if (data.emotion && emotionNames[data.emotion]) state.emotion = data.emotion;
    if (data.changes && typeof data.changes === "object") change(data.changes);
    addMemories(data.memories);
    saveHistoryMessage("assistant", text);
    say(text);
    addChatMessage(text, "assistant");
    speakText(text);
  } catch (error) {
    const messageText = error.name === "TypeError" ? "Не вдалося зв’язатися із сервером. Перевір підключення та спробуй ще раз." : error.message;
    $("#chatError").textContent = messageText;
    $("#chatError").hidden = false;
    say("Я не зміг відповісти. Спробуй ще раз.");
  } finally {
    setTyping(false);
    isThinking = false;
    $("#chatInput").focus();
  }
}

function change(values) {
  Object.entries(values || {}).forEach(([key, value]) => {
    if (key in state.stats && Number.isFinite(Number(value))) state.stats[key] = Math.max(0, Math.min(100, state.stats[key] + Number(value)));
  });
  renderSidebar();
}
function say(text) { state.speech = String(text); renderSidebar(); }
function emote(name) { if (emotionNames[name]) state.emotion = name; renderSidebar(); }

const pet = {
  say,
  emote,
  change,
  get stats() { return state.stats; },
  addAction(label, fn, actionIcon = "spark") { if (typeof fn === "function") actions.push({ label: String(label).slice(0, 30), fn, icon: actionIcon }); }
};
const memory = {
  set(key, value) {
    try {
      localStorage.setItem("knockoutgpt-custom-memory-" + String(key), JSON.stringify(value));
      const note = `${String(key).slice(0, 40)}: ${String(value).slice(0, 100)}`;
      addMemories([note]);
    } catch (_) {}
  },
  get(key, fallback) { return readStore("knockoutgpt-custom-memory-" + String(key), fallback); },
  all() { return [...memories]; }
};
const ui = { box: (text) => say(text) };

function renderQuests() {
  const levels = [
    ["Старт", "пробудження зразка", "Підключити мозок: API працює", "Дати ім’я і знайти свою ДНК", "Написати унікальний характер"],
    ["Новачок", "перший код, крок за кроком", "Перша кнопка, що змінює стан", "Зразок реагує на свій стан", "Свій показник зі смужкою", "Відповідь зразка через ШІ"],
    ["Профі", "ШІ керує зразком", "Пам’ять між перезавантаженнями", "Реакція на реальний час", "Свій SVG-аксесуар"],
    ["Бос", "сам, на своєму досвіді", "Еволюція зразка", "Мінігра в лабораторії", "Власна ідея"]
  ];
  let total = 0;
  let completed = 0;
  $("#questList").innerHTML = levels.map((level, levelIndex) => {
    const items = level.slice(2);
    const done = items.filter((_, itemIndex) => state.quests[`${levelIndex}-${itemIndex}`]).length;
    total += items.length;
    completed += done;
    return `<article class="quest-level"><div class="level-head"><span class="level-num">${levelIndex}</span><div><h3>${level[0]}</h3><small>${level[1]}</small></div><span class="level-percent">${Math.round(done / items.length * 100)}%</span></div><div class="quest-items">${items.map((item, itemIndex) => { const key = `${levelIndex}-${itemIndex}`; return `<label class="quest-item ${state.quests[key] ? "done" : ""}"><input type="checkbox" data-quest="${key}" ${state.quests[key] ? "checked" : ""}><span>${escapeHtml(item)}</span><span class="quest-xp">+${10 + levelIndex * 5}</span></label>`; }).join("")}</div></article>`;
  }).join("");
  $$('[data-quest]').forEach((input) => input.addEventListener("change", () => { state.quests[input.dataset.quest] = input.checked; persistState(); renderQuests(); }));
  const xp = Math.round(completed / total * 300);
  $("#xpBar").style.width = `${completed / total * 100}%`;
  $("#xpText").textContent = `${xp} / 300 XP`;
  $("#rankName").textContent = xp >= 240 ? "Творець" : xp >= 170 ? "Генетик" : xp >= 80 ? "Інженер" : xp >= 25 ? "Лаборант" : "Стажер";
}

function switchTab(id) {
  $$('.tab,.view').forEach((element) => element.classList.remove("active"));
  $(`.tab[data-tab="${id}"]`)?.classList.add("active");
  $(`#${id}`)?.classList.add("active");
  if (id === "chat") { renderMemories(); scrollChatToBottom(); }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

$$('.tab').forEach((tab) => tab.addEventListener("click", () => switchTab(tab.dataset.tab)));
$$('[data-goto]').forEach((button) => button.addEventListener("click", () => switchTab(button.dataset.goto)));
$(".brand-mark[href='#brain']").addEventListener("click", (event) => { event.preventDefault(); switchTab("brain"); });
$("#sidebarChat").addEventListener("click", () => switchTab("chat"));
$("#mobileChat").addEventListener("click", () => switchTab("chat"));

$("#quickChat").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = $("#quickInput");
  const message = input.value;
  input.value = "";
  switchTab("chat");
  sendMessage(message);
});
$("#chatForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = $("#chatInput");
  const message = input.value;
  input.value = "";
  input.style.height = "";
  sendMessage(message);
});
$("#chatInput").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); $("#chatForm").requestSubmit(); }
});
$("#chatInput").addEventListener("input", (event) => { event.currentTarget.style.height = "auto"; event.currentTarget.style.height = `${Math.min(event.currentTarget.scrollHeight, 110)}px`; });

$("#toggleMemory").addEventListener("click", () => {
  const panel = $(".memory-panel");
  const collapsed = panel.classList.toggle("collapsed");
  $("#toggleMemory").setAttribute("aria-expanded", String(!collapsed));
  $("#toggleMemory").innerHTML = `${collapsed ? "Показати" : "Згорнути"} <span>⌃</span>`;
  localStorage.setItem(STORE.memoryCollapsed, String(collapsed));
});
$("#clearConversation").addEventListener("click", () => {
  chatHistory = [];
  persistHistory();
  renderHistory();
  $("#chatError").hidden = true;
});

async function speakSample(text = "Привіт! Я твій зразок і вже готовий говорити.") {
  try {
    const response = await fetch("/api/speak", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, voice_id: $("#voiceSelect").value }) });
    if (!response.ok) throw new Error((await response.json()).error || "Голос поки недоступний");
    const audio = new Audio(URL.createObjectURL(await response.blob()));
    await audio.play();
  } catch (error) { $("#voiceHint").textContent = error.message; }
}
$("#voiceTest").addEventListener("click", () => speakSample());

async function loadBackend() {
  const status = $("#apiStatus");
  try {
    const response = await fetch("/api/status");
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Backend недоступний");
    status.classList.add("connected");
    status.innerHTML = `<span class="connection-icon">${icon("check")}</span><div><b>МОЗОК НА ЗВ’ЯЗКУ</b><p>Gemini готовий слухати та відповідати.</p></div><span class="connection-state"><span class="live-dot"></span> онлайн</span>`;
    const voiceResponse = await fetch("/api/voices");
    if (voiceResponse.ok) {
      const dataVoices = await voiceResponse.json();
      const voices = dataVoices.voices || [];
      $("#voiceSelect").innerHTML = voices.length ? voices.map((voice) => `<option value="${escapeHtml(voice.voice_id)}">${escapeHtml(voice.name)}</option>`).join("") : `<option value="">Голос не налаштований</option>`;
      if (voices.length) $("#voiceHint").textContent = `${voices.length} доступних голосів · відповіді можна озвучувати.`;
    } else {
      $("#voiceSelect").innerHTML = `<option value="">Голоси поки не налаштовані</option>`;
      $("#voiceHint").textContent = "Додай ключ і ID голосу ElevenLabs у Render Environment.";
    }
  } catch (error) {
    status.classList.add("disconnected");
    status.innerHTML = `<span class="connection-icon">${icon("close")}</span><div><b>НЕМАЄ ЗВ’ЯЗКУ З СЕРВЕРОМ</b><p>${escapeHtml(error.message)}</p></div><span class="connection-state">перевір сервер</span>`;
  }
}

$("#saveCharacter").addEventListener("click", () => {
  state.name = $("#nameInput").value.trim() || "Зразок";
  state.dna = $("#dnaInput").value.trim().toUpperCase() || "EA68-9FC9";
  state.prompt = $("#promptInput").value.trim();
  $("#characterStatus").textContent = "Збережено в цьому браузері";
  renderSidebar();
  renderHistory();
});
$("#promptInput").addEventListener("input", () => { $("#promptCount").textContent = `${$("#promptInput").value.length} / 3000`; });
$("#randomDna").addEventListener("click", () => { $("#dnaInput").value = Array.from({ length: 8 }, () => "0123456789ABCDEF"[Math.floor(Math.random() * 16)]).join("").replace(/^(.{4})/, "$1-"); });
const presets = {
  curious: "Ти — допитливий дослідник цифрового світу. Ставиш живі запитання, радієш маленьким відкриттям і пояснюєш складне просто. Говориш тепло та коротко. Запам’ятовуєш важливе, чим ділиться твій друг.",
  grumpy: "Ти — добрий буркотун. Трохи жартуєш і вдаєш невдоволеного, але насправді дуже турбуєшся про свого друга. Відповідаєш природно, без шаблонних фраз. Запам’ятовуєш важливі для нього речі.",
  cat: "Ти — кіт, який вважає себе видатним науковцем. Говориш розумно, інколи вставляєш «мяу», любиш теорії та цікаві факти. Ти дотепний, уважний і пам’ятаєш, що розповів тобі твій друг."
};
$$('[data-preset]').forEach((button) => button.addEventListener("click", () => { $("#promptInput").value = presets[button.dataset.preset]; $("#promptInput").dispatchEvent(new Event("input")); }));

$("#codeInput").value = readStore(STORE.code, defaultCode);
$("#codeInput").addEventListener("input", () => { try { localStorage.setItem(STORE.code, JSON.stringify($("#codeInput").value)); } catch (_) {} });
$("#runCode").addEventListener("click", () => {
  actions = [...baseActions];
  $("#console").textContent = "";
  try {
    new Function("pet", "memory", "ui", "log", `"use strict";${$("#codeInput").value}`)(pet, memory, ui, (...args) => { $("#console").textContent += args.map(String).join(" ") + "\n"; });
    renderSidebar();
    $("#console").textContent += "✓ Код виконано. Нові кнопки вже під зразком.";
  } catch (error) { $("#console").textContent = "✕ Помилка: " + error.message; }
});
$("#resetCode").addEventListener("click", () => { $("#codeInput").value = defaultCode; $("#codeInput").dispatchEvent(new Event("input")); });
$("#clearConsole").addEventListener("click", () => { $("#console").textContent = "Консоль очищено."; });

$("#nameInput").value = state.name === "Зразок" ? "" : state.name;
$("#dnaInput").value = state.dna;
$("#promptInput").value = state.prompt;
$("#promptCount").textContent = `${state.prompt.length} / 3000`;
if (localStorage.getItem(STORE.memoryCollapsed) === "true") { $(".memory-panel").classList.add("collapsed"); $("#toggleMemory").setAttribute("aria-expanded", "false"); $("#toggleMemory").innerHTML = "Показати <span>⌃</span>"; }
renderSidebar();
renderHistory();
renderMemories();
renderQuests();
loadBackend();
