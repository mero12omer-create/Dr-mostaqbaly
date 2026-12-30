// storage.js
// تخزين ملفات المذكرات (PDF/صور) بشكل دائم على Supabase Storage
// بدل تخزينها محليًا على السيرفر (اللي بيتمسح مع كل إعادة تشغيل).

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
// Netlify قد يشغّل Function على Node بدون WebSocket عالمي؛ ws يوفّر توافقًا احتياطيًا.
if (typeof globalThis.WebSocket === "undefined") {
  try {
    globalThis.WebSocket = require("ws");
  } catch (error) {
 console.warn(" WebSocket fallback غير متاح؛ سيتم تعطيله إن لم تحتجه Supabase.");
  }
}
const { createClient } = require("@supabase/supabase-js");

const BUCKET = process.env.SUPABASE_BUCKET || "notes-files";

let supabase = null;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
if (process.env.SUPABASE_URL && SUPABASE_SERVICE_KEY) {
  supabase = createClient(process.env.SUPABASE_URL, SUPABASE_SERVICE_KEY);
} else {
  console.warn(
" تحذير: SUPABASE_URL أو SUPABASE_SERVICE_KEY غير موجودين في .env — رفع الملفات لن يعمل.",
  );
}

// بيرفع ملف محلي (اللي multer حفظه مؤقتًا) إلى Supabase Storage
// الملف بيتخزن في Bucket خاص (Private) — يعني مفيش رابط مباشر دائم للملف؛
// لازم نولّد رابط مؤقت (Signed URL) وقت الحاجة بس، عشان محدش يقدر يوصل
// للمذكرة قبل ما الأدمن يوافق عليها.
async function uploadLocalFileToStorage(localPath, originalName, options = {}) {
  const fileBuffer = fs.readFileSync(localPath);
  return uploadBufferToStorage(fileBuffer, originalName || localPath, options);
}

// بيرفع محتوى ملف من الذاكرة (Buffer) على Supabase Storage ويرجّع مساره جوه الـ Bucket.
async function uploadBufferToStorage(fileBuffer, originalName, options = {}) {
  const ext = path.extname(originalName || "") || "";
  const uniqueName = `${Date.now()}-${crypto.randomBytes(8).toString("hex")}${ext}`;
  const folder = String(options.folder || "").replace(/^\/+|\/+$/g, "");
  const storedPath = folder ? `${folder}/${uniqueName}` : uniqueName;

  if (!supabase) {
    // بديل محلي للتشغيل على الجهاز فقط (مفيش Supabase في التطوير).
    // على الاستضافة لازم Supabase، وإلا الصورة مش هتتعرض بعد إعادة التشغيل.
    const fallbackDir = options.fallbackDir;
    if (!fallbackDir) {
      throw new Error("خدمة تخزين الملفات غير مُعدّة (SUPABASE_URL/SUPABASE_SERVICE_KEY)");
    }
    fs.mkdirSync(fallbackDir, { recursive: true });
    const localName = `stored-${uniqueName}`;
    fs.writeFileSync(path.join(fallbackDir, localName), fileBuffer);
    return `local:${localName}`;
  }

  const { error } = await supabase.storage.from(BUCKET).upload(storedPath, fileBuffer, {
    contentType: guessContentType(ext),
    upsert: false,
  });

  if (error) throw error;

  // بنرجع مسار الملف جوه الـ Bucket (المسار الداخلي) مش رابط عام،
  // وبنولّد رابط مؤقت بس وقت ما الطالب يفتح الملف فعلاً (getSignedFileUrl)
  return storedPath;
}

// بيولّد رابط مؤقت (صالح لمدة ساعة) لملف مخزّن في الـ Bucket الخاص
async function getSignedFileUrl(storedPath, expiresInSeconds = 3600, options = {}) {
  if (!supabase) {
    throw new Error("خدمة تخزين الملفات غير مُعدّة (SUPABASE_URL/SUPABASE_SERVICE_KEY)");
  }
  const signOptions = options.download ? { download: options.download } : undefined;
  const { data, error } = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(storedPath, expiresInSeconds, signOptions);
  if (error) throw error;
  return data.signedUrl;
}

function guessContentType(ext) {
  const map = {
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".txt": "text/plain",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
  };
  return map[ext.toLowerCase()] || "application/octet-stream";
}

// بيرجّع محتوى ملف مخزّن (Buffers) — مستخدم في تصحيح صور الإجابات.
async function downloadStoredFile(storedPath) {
  if (!supabase) {
    throw new Error("خدمة تخزين الملفات غير مُعدّة (SUPABASE_URL/SUPABASE_SERVICE_KEY)");
  }
  const { data, error } = await supabase.storage.from(BUCKET).download(storedPath);
  if (error) throw error;
  const arrayBuffer = await data.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

module.exports = { uploadLocalFileToStorage, uploadBufferToStorage, getSignedFileUrl, downloadStoredFile, BUCKET };
