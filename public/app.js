const form = document.getElementById("generator-form");
const keyInput = document.getElementById("api-key");
const promptInput = document.getElementById("prompt");
const modelSelect = document.getElementById("model");
const resultModel = document.getElementById("result-model");
const generateBtn = document.getElementById("generate-btn");
const statusPill = document.getElementById("status-pill");
const statusText = document.getElementById("status-text");
const emptyState = document.getElementById("empty-state");
const loadingState = document.getElementById("loading-state");
const errorState = document.getElementById("error-state");
const resultImage = document.getElementById("result-image");
const errorMessage = document.getElementById("error-message");
const costValue = document.getElementById("cost-value");
const jobValue = document.getElementById("job-value");
const downloadBtn = document.getElementById("download-btn");
const historyList = document.getElementById("history-list");
const historyCount = document.getElementById("history-count");
const promptCount = document.getElementById("prompt-count");

let historyItems = [];
let currentJob = null;

document.getElementById("toggle-key").addEventListener("click", () => {
  const visible = keyInput.type === "text";
  keyInput.type = visible ? "password" : "text";
  document.getElementById("toggle-key").textContent = visible ? "ПОКАЗАТЬ" : "СКРЫТЬ";
});

promptInput.addEventListener("input", () => {
  promptCount.textContent = `${promptInput.value.length} / 12000`;
});

function setStatus(status, label) {
  statusPill.className = `status-pill ${status}`;
  statusText.textContent = label;
}
function showState(state) {
  emptyState.classList.toggle("hidden", state !== "empty");
  loadingState.classList.toggle("hidden", state !== "loading");
  errorState.classList.toggle("hidden", state !== "error");
  resultImage.classList.toggle("hidden", state !== "image");
}
function formatRub(value) {
  if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return "—";
  return `${Number(value).toLocaleString("ru-RU", { maximumFractionDigits: 4 })} ₽`;
}
function safeImageUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !["plusvibeapi.ru", "www.plusvibeapi.ru", "gw.plusvibeapi.ru"].includes(url.hostname)) return null;
    return url.href;
  } catch { return null; }
}
async function requestJson(url, key, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "x-plusvibe-key": key,
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Ошибка сервера: HTTP ${response.status}`);
  return data;
}
function setBusy(busy) {
  generateBtn.disabled = busy;
  generateBtn.querySelector("span:first-child").textContent = busy ? "Генерация выполняется…" : "Сгенерировать изображение";
}
function showError(message) {
  showState("error");
  setStatus("error", "Ошибка");
  errorMessage.textContent = message;
  downloadBtn.classList.add("disabled");
}
function addHistory(item) {
  historyItems.unshift(item);
  historyItems = historyItems.slice(0, 9);
  renderHistory();
}
function renderHistory() {
  historyCount.textContent = historyItems.length;
  if (!historyItems.length) {
    historyList.innerHTML = '<div class="history-empty">В этой сессии пока нет генераций.</div>';
    return;
  }
  historyList.replaceChildren();
  historyItems.forEach((item) => {
    const card = document.createElement("article");
    card.className = "history-card";
    const img = document.createElement("img");
    img.src = item.url;
    img.alt = "Результат генерации";
    const prompt = document.createElement("div");
    prompt.className = "history-prompt";
    prompt.textContent = item.prompt;
    const meta = document.createElement("small");
    meta.textContent = `${item.time} · ${formatRub(item.costRub)}`;
    card.append(img, prompt, meta);
    card.addEventListener("click", () => {
      resultImage.src = item.url;
      resultModel.textContent = item.model || "gpt-image-2-5";
      showState("image");
      setStatus("success", "Готово");
      costValue.textContent = formatRub(item.costRub);
      jobValue.textContent = item.jobId || "—";
      setDownload(item.url);
      window.scrollTo({ top: document.querySelector(".result-panel").offsetTop - 20, behavior: "smooth" });
    });
    historyList.append(card);
  });
}
function setDownload(url) {
  let downloadUrl = url;
  try {
    const parsed = new URL(url);
    if (parsed.pathname.includes("/api/media/file/")) parsed.searchParams.set("download", "1");
    downloadUrl = parsed.href;
  } catch {}
  downloadBtn.href = downloadUrl;
  downloadBtn.classList.remove("disabled");
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const key = keyInput.value.trim();
  const prompt = promptInput.value.trim();
  if (!key || !prompt) return;
  currentJob = null;
  setBusy(true);
  setStatus("processing", "Отправка");
  showState("loading");
  document.getElementById("loading-title").textContent = "Создаём задачу";
  document.getElementById("loading-description").textContent = "Отправляем запрос в PlusVibe API…";
  costValue.textContent = "—";
  jobValue.textContent = "—";
  downloadBtn.classList.add("disabled");

  try {
    const created = await requestJson("/api/generate", key, {
      method: "POST",
      body: JSON.stringify({ prompt, model: modelSelect.value })
    });
    currentJob = created.jobId;
    resultModel.textContent = modelSelect.value;
    jobValue.textContent = created.jobId;
    if (created.costRub !== null) costValue.textContent = formatRub(created.costRub);
    setStatus("processing", "Обработка");
    document.getElementById("loading-title").textContent = "Изображение генерируется";
    document.getElementById("loading-description").textContent = "Ожидаем завершения задачи. Обычно это занимает некоторое время.";

    const startedAt = Date.now();
    let finalData = null;
    while (Date.now() - startedAt < 5 * 60 * 1000) {
      await new Promise(resolve => setTimeout(resolve, 3000));
      const data = await requestJson(`/api/jobs/${encodeURIComponent(created.jobId)}`, key);
      if (data.costRub !== null) costValue.textContent = formatRub(data.costRub);
      if (data.status === "success") { finalData = data; break; }
      if (["fail", "failed", "error", "cancelled"].includes(String(data.status).toLowerCase())) {
        throw new Error(data.failMsg || `Задача завершилась со статусом: ${data.status}`);
      }
      document.getElementById("loading-description").textContent =
        `Статус: ${data.status || "обработка"}. Проверяем снова…`;
    }
    if (!finalData) throw new Error("Превышено время ожидания (5 минут). Проверьте задачу позже в личном кабинете PlusVibe.");

    const imageUrl = (finalData.resultUrls || []).map(safeImageUrl).find(Boolean);
    if (!imageUrl) throw new Error("Задача завершилась, но API не вернул допустимую ссылку на изображение.");

    resultImage.onload = () => {
      showState("image");
      setStatus("success", "Готово");
      setDownload(imageUrl);
      addHistory({
        url: imageUrl, prompt, model: modelSelect.value, jobId: created.jobId,
        costRub: finalData.costRub ?? created.costRub,
        time: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })
      });
    };
    resultImage.onerror = () => showError("Изображение создано, но браузер не смог его загрузить. Откройте ссылку результата напрямую.");
    resultImage.src = imageUrl;
    if (finalData.costRub !== null) costValue.textContent = formatRub(finalData.costRub);
  } catch (err) {
    showError(err.message || "Неизвестная ошибка.");
  } finally {
    setBusy(false);
  }
});

document.getElementById("clear-history").addEventListener("click", () => {
  historyItems = [];
  renderHistory();
});
