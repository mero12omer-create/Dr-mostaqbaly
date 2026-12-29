// lib/sources.js — قراءة المصادر: ملفات المنهج، تصدير واتساب، قنوات تليجرام.

const fs = require("fs");
const path = require("path");

const TEXT_EXTS = new Set([".txt", ".md"]);
const DOC_EXTS = new Set([".pdf", ".docx"]);
const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp"]);

function fileKind(filePath) {
  const ext = path.extname(filePath || "").toLowerCase();
  if (TEXT_EXTS.has(ext)) return "text";
  if (DOC_EXTS.has(ext)) return "doc";
  if (IMAGE_EXTS.has(ext)) return "image";
  return "";
}

async function extractTextFromFile(filePath) {
  const ext = path.extname(filePath || "").toLowerCase();
  if (TEXT_EXTS.has(ext)) return fs.readFileSync(filePath, "utf8");
  if (ext === ".docx") {
    const mammoth = require("mammoth");
    const result = await mammoth.extractRawText({ path: filePath });
    return result.value || "";
  }
  if (ext === ".pdf") {
    const pdfParse = require("pdf-parse");
    const result = await pdfParse(fs.readFileSync(filePath));
    return (result && result.text) || "";
  }
  return "";
}

// ——— تليجرام ———
// البوت لازم يكون أدمن في القناة عشان يستقبل channel_post.
async function telegramGetUpdates(token, offset) {
  const params = new URLSearchParams();
  params.set("timeout", "0");
  params.set("allowed_updates", JSON.stringify(["channel_post", "message"]));
  if (offset) params.set("offset", String(offset));
  const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates?${params.toString()}`, {
    signal: AbortSignal.timeout(30000),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) throw new Error(`Telegram: ${data.description || "فشل الاتصال"}`);
  return data.result || [];
}

async function telegramSendMessage(token, chatId, text) {
  if (!token || !chatId) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: String(text || "").slice(0, 3900),
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(20000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ——— تصدير واتساب (نص .txt من "تصدير الدردشة") ———
// بيدعم صيغة أندرويد: 12/25/26, 10:30 - الاسم: الرسالة
// وصيغة آيفون: [12/25/26, 10:30:15 AM] الاسم: الرسالة
function parseWhatsAppExport(text) {
  const lines = String(text || "").split(/\r?\n/);
  const msgs = [];
  const startRe =
    /^\[?\d{1,2}\/\d{1,2}\/\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap]\.?[Mm]\.?)?\]?\s*[-–]?\s*([^:]{1,80}):\s*(.*)$/;
  let cur = null;
  for (const line of lines) {
    const m = line.match(startRe);
    if (m) {
      cur = { sender: m[1].trim(), text: m[2] || "" };
      msgs.push(cur);
    } else if (cur && line.trim()) {
      cur.text += "\n" + line;
    }
  }
  return msgs.filter((m) => m.text && !/^(<Media omitted>|media omitted|تم حذف هذه الرسالة|This message was deleted)$/i.test(m.text.trim()));
}

// تقسيم نص طويل عند عناوين الوحدات/الدروس أو الفقرات
function chunkText(text, maxChars = 9000) {
  const clean = String(text || "").replace(/\r/g, "");
  if (clean.length <= maxChars) return [clean.trim()].filter(Boolean);
  const blocks = clean.split(/\n(?=\s*(?:الوحدة|الفصل|الدرس|الباب|المحور|#))/);
  const chunks = [];
  let cur = "";
  const push = () => {
    if (cur.trim()) chunks.push(cur.trim());
    cur = "";
  };
  const addBlock = (block) => {
    if ((cur + "\n" + block).length <= maxChars) {
      cur = cur ? `${cur}\n${block}` : block;
      return;
    }
    if (block.length <= maxChars) {
      push();
      cur = block;
      return;
    }
    const paras = block.split(/\n{2,}/);
    for (const para of paras) {
      if (para.length > maxChars) {
        for (let i = 0; i < para.length; i += maxChars) {
          const piece = para.slice(i, i + maxChars);
          if ((cur + "\n" + piece).length > maxChars) push();
          cur = cur ? `${cur}\n${piece}` : piece;
        }
      } else if ((cur + "\n\n" + para).length > maxChars) {
        push();
        cur = para;
      } else {
        cur = cur ? `${cur}\n\n${para}` : para;
      }
    }
  };
  blocks.forEach(addBlock);
  push();
  return chunks.length ? chunks : [clean.slice(0, maxChars)];
}

module.exports = {
  TEXT_EXTS,
  DOC_EXTS,
  IMAGE_EXTS,
  fileKind,
  extractTextFromFile,
  telegramGetUpdates,
  telegramSendMessage,
  parseWhatsAppExport,
  chunkText,
};
