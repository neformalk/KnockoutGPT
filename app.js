const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const defaultCode = `pet.addAction("Підбадьорити", () => {
  pet.change({ mood: 12, energy: -3 });
  pet.emote("happy");
  pet.say("О, це спрацювало! Я знову в строю.");
});`;

const defaultState = { name: "Зразок", dna: "EA68-9FC9", prompt: "", emotion: "neutral", speech: "Я живу у браузері. Натисни на кнопку або напиши мені щось!", stats: { food: 64, energy: 58, mood: 60, stability: 74 }, quests: {} };
const state = Object.assign(defaultState, JSON.parse(localStorage.getItem("zrazok-demo") || "{}"));
state.stats = Object.assign(defaultState.stats, state.stats || {});
state.quests = state.quests || {};
let actions = [];

const statInfo = { food: ["Ситість", "◒"], energy: ["Енергія", "▣"], mood: ["Настрій", "♡"], stability: ["Стабільність", "✥"] };
function save() { localStorage.setItem("zrazok-demo", JSON.stringify(state)); }
function say(text) { state.speech = String(text); renderSidebar(); }
function emote(name) { state.emotion = name; renderSidebar(); }
function change(values) { Object.entries(values || {}).forEach(([key, value]) => { if (key in state.stats) state.stats[key] = Math.max(0, Math.min(100, state.stats[key] + Number(value))); }); renderSidebar(); }

const pet = { say, emote, change, get stats() { return state.stats; }, addAction(label, fn) { if (typeof fn === "function") actions.push({ label, fn }); } };
const memory = { set(key, value) { localStorage.setItem("zrazok-memory-" + key, JSON.stringify(value)); }, get(key, fallback) { return JSON.parse(localStorage.getItem("zrazok-memory-" + key) || JSON.stringify(fallback)); } };
const ui = { box: (text) => say(text) };
const baseActions = [
  { label: "◒ Погодувати", fn: () => { change({ food: 12, mood: 3 }); say("Дякую! Це було смачно."); emote("happy"); } },
  { label: "▣ Пограти", fn: () => { change({ energy: -7, mood: 10, stability: 4 }); say("Ще раз! Ще раз!"); emote("happy"); } },
  { label: "☾ Спати", fn: () => { change({ energy: 14, food: -3 }); say("Заряджаю внутрішні пікселі..."); emote("sleepy"); } }
];
actions = [...baseActions];

function renderSidebar() {
  $("#sideDna").textContent = state.dna;
  $("#creature").className = "creature emotion-" + state.emotion;
  $("#stats").innerHTML = Object.entries(state.stats).map(([key, value]) => { const [label, icon] = statInfo[key]; return `<div class="stat"><span class="stat-name"><i class="stat-icon">${icon}</i>${label}</span><span class="stat-bar"><span style="width:${value}%"></span></span><b>${Math.round(value)}</b></div>`; }).join("");
  $("#actions").innerHTML = actions.map((action, index) => `<button class="side-action" data-action="${index}">${action.label}</button>`).join("");
  $$('[data-action]').forEach((button) => button.addEventListener("click", () => actions[Number(button.dataset.action)].fn()));
  save();
}

function escapeHtml(value) { return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char])); }
function addChatMessage(text, type) { const item = document.createElement("div"); item.className = "chat-message " + (type === "user" ? "user-message" : "pet-message"); item.innerHTML = `<b>${type === "user" ? "Ти" : state.name}</b><p>${escapeHtml(text)}</p>`; $("#chatLog").append(item); item.scrollIntoView({ behavior: "smooth", block: "nearest" }); }
function setTyping(active) {
  const old = $("#typingMessage");
  if (old) old.remove();
  if (!active) return;
  const item = document.createElement("div");
  item.id = "typingMessage";
  item.className = "chat-message pet-message typing-message";
  item.innerHTML = `<b>${escapeHtml(state.name)}</b><p>Думаю<span class="typing-dots">…</span></p>`;
  $("#chatLog").append(item);
  item.scrollIntoView({ behavior: "smooth", block: "nearest" });
}
function normalizeReply(value) {
  let text = value;
  for (let attempt = 0; attempt < 2 && typeof text === "string" && text.trim().startsWith("{"); attempt += 1) {
    try { const nested = JSON.parse(text); text = nested.reply || nested.text || text; } catch (_) { break; }
  }
  return String(text || "").trim();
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
async function sendMessage(message) {
  if (!message.trim()) return;
  addChatMessage(message, "user");
  say("Зразок думає…");
  setTyping(true);
  try {
    const response = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message, name: state.name, dna: state.dna, character: state.prompt, stats: state.stats }) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Сервер не відповів");
    if (data.emotion) state.emotion = data.emotion;
    if (data.changes) change(data.changes);
    const text = normalizeReply(data.reply || data.text);
    if (!text) throw new Error("Backend повернув порожню відповідь");
    say(text);
    addChatMessage(text, "pet");
    speakText(text);
  } catch (error) {
    say("Не можу підключитися до мозку.");
    addChatMessage("Помилка backend: " + error.message, "pet");
  } finally {
    setTyping(false);
  }
}

function renderQuests() {
  const levels = [["Старт", "пробудження зразка", "Підключити мозок: API працює", "Дати ім’я і знайти свою ДНК", "Написати унікальний характер"], ["Новачок", "перший код, крок за кроком", "Перша кнопка, що змінює стан", "Зразок реагує на свій стан", "Свій показник зі смужкою", "Відповідь зразка через ШІ"], ["Профі", "ШІ керує зразком", "Пам’ять між перезавантаженнями", "Реакція на реальний час", "Свій SVG-аксесуар"], ["Бос", "сам, на своєму досвіді", "Еволюція зразка", "Мінігра в лабораторії", "Власна ідея"]];
  let all = 0; let completed = 0;
  $("#questList").innerHTML = levels.map((level, levelIndex) => { const items = level.slice(2); const done = items.filter((_, itemIndex) => state.quests[levelIndex + "-" + itemIndex]).length; all += items.length; completed += done; return `<article class="quest-level"><div class="level-head"><span class="level-num">${levelIndex}</span><div><h3>${level[0]}</h3><small>${level[1]}</small></div><span class="level-percent">${Math.round(done / items.length * 100)}%</span></div><div class="quest-items">${items.map((item, itemIndex) => { const key = levelIndex + "-" + itemIndex; return `<label class="quest-item ${state.quests[key] ? "done" : ""}"><input type="checkbox" data-quest="${key}" ${state.quests[key] ? "checked" : ""}><span>${item}</span><span class="quest-xp">+${10 + levelIndex * 5}</span></label>`; }).join("")}</div></article>`; }).join("");
  $$('[data-quest]').forEach((input) => input.addEventListener("change", () => { state.quests[input.dataset.quest] = input.checked; renderQuests(); save(); }));
  const xp = Math.round(completed / all * 300); $("#xpBar").style.width = `${completed / all * 100}%`; $("#xpText").textContent = `${xp} / 300 XP`; $("#rankName").textContent = xp >= 240 ? "Творець" : xp >= 170 ? "Генетик" : xp >= 80 ? "Інженер" : xp >= 25 ? "Лаборант" : "Стажер";
}

$$('.tab').forEach((tab) => tab.addEventListener('click', () => { $$('.tab,.view').forEach((el) => el.classList.remove('active')); tab.classList.add('active'); $('#' + tab.dataset.tab).classList.add('active'); }));
$("#quickChat").addEventListener("submit", (event) => { event.preventDefault(); const input = $("#quickInput"); sendMessage(input.value); input.value = ""; });
$("#chatForm").addEventListener("submit", (event) => { event.preventDefault(); const input = $("#chatInput"); sendMessage(input.value); input.value = ""; });

async function loadBackend() {
  const status = $("#apiStatus");
  try {
    const response = await fetch("/api/status");
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Backend недоступен");
    status.innerHTML = `<span class="banner-icon">✓</span><div><b>BACKEND ПІДКЛЮЧЕНО</b><p>Мозок: ${escapeHtml(data.llm || "налаштовано")} · голос: ${data.voice ? "ElevenLabs готовий" : "не налаштований"}</p></div><span class="demo-pill">online</span>`;
    const voices = await fetch("/api/voices");
    if (voices.ok) { const list = await voices.json(); $("#voiceSelect").innerHTML = list.voices.map((voice) => `<option value="${escapeHtml(voice.voice_id)}">${escapeHtml(voice.name)}</option>`).join("") || "<option value=\"\">Основний голос</option>"; }
  } catch (error) {
    status.innerHTML = `<span class="banner-icon">!</span><div><b>BACKEND НЕ ПІДКЛЮЧЕНО</b><p>Запусти сервер і задай ключі в .env: ${escapeHtml(error.message)}</p></div><span class="demo-pill">offline</span>`;
  }
}

$("#voiceTest").addEventListener("click", async () => {
  try {
    const response = await fetch("/api/speak", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "Привіт! Я твій зразок і вже готовий говорити.", voice_id: $("#voiceSelect").value }) });
    if (!response.ok) throw new Error((await response.json()).error || "Не вдалося озвучити текст");
    const audio = new Audio(URL.createObjectURL(await response.blob()));
    await audio.play();
  } catch (error) { say("Голос ще не підключено: " + error.message); }
});

$("#saveCharacter").addEventListener("click", () => { state.name = $("#nameInput").value.trim() || "Зразок"; state.dna = $("#dnaInput").value.trim().toUpperCase() || "EA68-9FC9"; state.prompt = $("#promptInput").value.trim(); say("Характер збережено. Перевір мене в чаті!"); $("#characterStatus").textContent = "збережено локально"; renderSidebar(); });
$("#randomDna").addEventListener("click", () => { $("#dnaInput").value = Array.from({ length: 8 }, () => "0123456789ABCDEF"[Math.floor(Math.random() * 16)]).join("").replace(/^(.{4})/, "$1-"); });
const presets = { curious: "Ти — допитливий дослідник. Ставиш багато запитань, говориш коротко і захоплено, любиш експерименти. Ніколи не відповідаєш нудно.", grumpy: "Ти — добрий буркотун. Відповідаєш коротко, трохи бурчиш, але насправді турбуєшся про власника. Любиш чай і порядок.", cat: "Ти — кіт, який вдає з себе вченого. Говориш розумно, інколи вставляєш «мяу», любиш теорії та не визнаєш, що тобі потрібна допомога." };
$$('[data-preset]').forEach((button) => button.addEventListener('click', () => { $("#promptInput").value = presets[button.dataset.preset]; }));

$("#runCode").addEventListener("click", () => { actions = [...baseActions]; $("#console").textContent = ""; try { new Function("pet", "memory", "ui", "log", `"use strict";${$("#codeInput").value}`)(pet, memory, ui, (...args) => { $("#console").textContent += args.join(" ") + "\n"; }); renderSidebar(); $("#console").textContent += "✓ Код виконано. Кнопки додано під зразком."; } catch (error) { $("#console").textContent = "✕ Помилка: " + error.message; } });
$("#resetCode").addEventListener("click", () => { $("#codeInput").value = defaultCode; });

$("#nameInput").value = state.name === "Зразок" ? "" : state.name; $("#dnaInput").value = state.dna; $("#promptInput").value = state.prompt; renderSidebar(); renderQuests();
loadBackend();
