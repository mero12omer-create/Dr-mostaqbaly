// lib/ai.js — طبقة الاتصال بمزود الذكاء الاصطناعي.
// بتدعم أي مزود متوافق مع OpenAI (AI_API_KEY + AI_API_URL + AI_MODEL)
// أو Gemini مباشرة (GEMINI_API_KEY) — نفس المتغيرات المستخدمة في المنصة.

const fs = require("fs");

function hasAI() {
  return Boolean(
    (process.env.AI_API_KEY || process.env.OPENAI_API_KEY || "").trim() ||
      (process.env.GEMINI_API_KEY || "").trim(),
  );
}

async function chat({ system, user, temperature = 0.2, timeoutMs = 180000 }) {
  const apiKey = (process.env.AI_API_KEY || process.env.OPENAI_API_KEY || "").trim();
  const geminiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (apiKey) {
    const base = (process.env.OPENAI_API_BASE || "https://api.openai.com/v1").replace(/\/$/, "");
    const url = (process.env.AI_API_URL || `${base}/chat/completions`).trim();
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: process.env.AI_MODEL || "gpt-5-mini",
        temperature,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`AI (${res.status}): ${(data.error && data.error.message) || "فشل الاتصال بالمزود"}`);
    }
    const text =
      (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) ||
      data.output_text ||
      "";
    if (!String(text).trim()) throw new Error("AI رجّع رد فاضي");
    return String(text);
  }
  if (geminiKey) {
    const model = process.env.GEMINI_MODEL || "gemini-flash-lite-latest";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": geminiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: { temperature },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`Gemini (${res.status}): ${(data.error && data.error.message) || "فشل الاتصال"}`);
    }
    const cand = (data.candidates || [])[0] || {};
    const parts = (cand.content && cand.content.parts) || [];
    const text = parts.filter((p) => !p.thought).map((p) => p.text || "").join("").trim();
    if (!text) throw new Error("Gemini رجّع رد فاضي");
    if (cand.finishReason === "MAX_TOKENS") {
      const err = new Error("رد الـ AI اتقطع (MAX_TOKENS)");
      err.cut = true;
      throw err;
    }
    return text;
  }
  throw new Error("مفيش مفتاح AI مضبوط: حط AI_API_KEY (أو GEMINI_API_KEY) في البيئة");
}

function parseJSONLoose(raw) {
  let text = String(raw || "").trim();
  text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  try {
    return JSON.parse(text);
  } catch {
    // fallback: أول قوس لآخر قوس مطابقين
  }
  const candidates = [];
  const firstBrace = text.indexOf("{");
  const firstBracket = text.indexOf("[");
  const starts = [firstBrace, firstBracket].filter((i) => i >= 0).sort((a, b) => a - b);
  for (const start of starts) {
    const open = text[start];
    const close = open === "{" ? "}" : "]";
    const end = text.lastIndexOf(close);
    if (end > start) candidates.push(text.slice(start, end + 1));
  }
  for (const c of candidates) {
    try {
      return JSON.parse(c);
    } catch {
      /* next */
    }
  }
  throw new Error("الرد مش JSON صالح");
}

async function chatJSON({ system, user, temperature = 0.2, timeoutMs = 180000 }) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const suffix =
      attempt === 0
        ? "\n\nمهم جدًا: رجّع JSON صالح فقط بدون أي شرح أو علامات ```."
        : "\n\nالإجابة السابقة لم تكن JSON صالحًا. رجّع JSON صالح فقط الآن، بدون أي كلام إضافي.";
    const raw = await chat({ system, user: user + suffix, temperature, timeoutMs });
    try {
      return parseJSONLoose(raw);
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error("تعذر قراءة رد الـ AI كـ JSON: " + (lastError && lastError.message));
}

// قراءة نص من صورة (PDF مصوّر/ورق مصوّر) — محتاجة GEMINI_API_KEY لأنها تدعم الصور.
async function visionText(filePath, mimeType) {
  const key = (process.env.GEMINI_API_KEY || "").trim();
  if (!key) return "";
  const data = fs.readFileSync(filePath).toString("base64");
  const model = process.env.GEMINI_VISION_MODEL || process.env.GEMINI_MODEL || "gemini-flash-lite-latest";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [
            { inlineData: { mimeType, data } },
            {
              text:
                "انسخ كل النص المكتوب في الصورة حرفيًا بدون أي تعليق أو تلخيص. " +
                "حافظ على ترقيم الأسئلة والاختيارات والإجابات. لو حاجة غير واضحة اكتب [غير واضح].",
            },
          ],
        },
      ],
      generationConfig: { temperature: 0 },
    }),
    signal: AbortSignal.timeout(180000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) return "";
  const parts = (((json.candidates || [])[0] || {}).content || {}).parts || [];
  return parts.filter((p) => !p.thought).map((p) => p.text || "").join("").trim();
}

module.exports = { hasAI, chat, chatJSON, parseJSONLoose, visionText };
