require("dotenv").config();

const express = require("express");
const path = require("path");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const API_BASE = "https://plusvibeapi.ru";

app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

function getApiKey(req) {
  const key = String(req.get("x-plusvibe-key") || "").trim();
  if (!key) {
    const error = new Error("Введите API-ключ PlusVibe.");
    error.status = 400;
    throw error;
  }
  if (key.length > 500 || /[\r\n]/.test(key)) {
    const error = new Error("Некорректный формат API-ключа.");
    error.status = 400;
    throw error;
  }
  return key;
}

async function plusVibeRequest(url, options, timeoutMs = 30000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err.name === "AbortError") {
      const error = new Error("PlusVibe не ответил вовремя. Попробуйте ещё раз.");
      error.status = 504;
      throw error;
    }
    const error = new Error("Не удалось связаться с PlusVibe API: " + err.message);
    error.status = 502;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function readApiResponse(response) {
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : {}; }
  catch { data = { message: raw || "Пустой ответ API" }; }

  if (!response.ok) {
    const message = data.message || data.error?.message || data.error || data.failMsg ||
      `PlusVibe вернул HTTP ${response.status}`;
    const error = new Error(typeof message === "string" ? message : JSON.stringify(message));
    error.status = response.status;
    error.details = data;
    throw error;
  }
  return { data, headers: response.headers };
}

// Ключ передаётся только в заголовке между браузером и этим backend,
// затем проксируется к PlusVibe. Он не записывается на диск и не логируется.
app.post("/api/generate", async (req, res, next) => {
  try {
    const apiKey = getApiKey(req);
    const prompt = String(req.body?.prompt || "").trim();
    const model = String(req.body?.model || "");
    const allowedModels = ["gpt-image-2-5", "gpt-image-2:network", "z-image"];
    if (!allowedModels.includes(model)) {
      return res.status(400).json({ error: "Выберите одну из доступных моделей." });
    }
    if (!prompt) return res.status(400).json({ error: "Введите описание изображения." });
    if (prompt.length > 12000) return res.status(400).json({ error: "Промпт слишком длинный (максимум 12 000 символов)." });

    const upstream = await plusVibeRequest(`${API_BASE}/api/media/generate`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Accept": "application/json",
        "x-pv-cost": "1"
      },
      body: JSON.stringify({
        model,
        prompt,
        opts: { mode: "text-to-image" }
      })
    });

    const { data, headers } = await readApiResponse(upstream);
    const costHeader = headers.get("x-pv-cost-rub");
    const costRub = costHeader !== null && costHeader !== "" ? Number(costHeader) : (data.priceRub ?? null);

    if (!data.jobId) {
      return res.status(502).json({ error: "API не вернул jobId.", upstream: data });
    }

    res.status(202).json({
      jobId: data.jobId,
      status: data.status || "processing",
      costRub: Number.isFinite(Number(costRub)) ? Number(costRub) : null
    });
  } catch (err) { next(err); }
});

app.get("/api/jobs/:jobId", async (req, res, next) => {
  try {
    const apiKey = getApiKey(req);
    const jobId = String(req.params.jobId || "");
    if (!jobId || jobId.length > 300 || !/^[a-zA-Z0-9._:-]+$/.test(jobId)) {
      return res.status(400).json({ error: "Некорректный jobId." });
    }

    const upstream = await plusVibeRequest(
      `${API_BASE}/api/media/jobs/${encodeURIComponent(jobId)}`,
      {
        method: "GET",
        headers: {
          "Authorization": `Bearer ${apiKey}`,
          "Accept": "application/json"
        }
      }
    );
    const { data, headers } = await readApiResponse(upstream);
    const headerCost = headers.get("x-pv-cost-rub");
    const rawCost = data.priceRub ?? data.costRub ?? (headerCost ? Number(headerCost) : null);

    res.json({
      jobId,
      status: data.status || "processing",
      resultUrls: Array.isArray(data.resultUrls) ? data.resultUrls : [],
      costRub: rawCost !== null && Number.isFinite(Number(rawCost)) ? Number(rawCost) : null,
      failMsg: data.failMsg || data.error?.message || data.failure?.message || null,
      rawStatus: data.stage || null
    });
  } catch (err) { next(err); }
});

app.use((err, req, res, next) => {
  const status = Number(err.status) || 500;
  res.status(status).json({
    error: err.message || "Внутренняя ошибка сервера",
    details: err.details || undefined
  });
});

app.listen(PORT, () => {
  console.log(`PlusVibe Image Tester запущен: http://localhost:${PORT}`);
});