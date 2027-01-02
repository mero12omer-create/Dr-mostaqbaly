require("dotenv").config();
const express = require("express");
const nodemailer = require("nodemailer");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFile } = require("child_process");
const { promisify } = require("util");
const multer = require("multer");
const mammoth = require("mammoth");
const pdfParse = require("pdf-parse");
const Tesseract = require("tesseract.js");
const bcrypt = require("bcrypt");
const rateLimit = require("express-rate-limit");
const helmet = require("helmet");
const { applySecurity, inputGuard, safeEqual, storageConnectSources } = require("./security.js");
const { uploadLocalFileToStorage, uploadBufferToStorage, getSignedFileUrl, downloadStoredFile } = require("./storage.js");
const {
  normalizeBranch,
  normalizeSubjectKey,
  getSubjectsForBranch,
  getSubjectGroup,
  getSubjectLabel,
} = require("./subjects.js");
const app = express();
// Vercel بيمرر الطلبات عبر proxy؛ من غير ده كل الزوار بيظهروا بنفس الـ IP
// فالـ rate limit بيتحسب على الموقع كله ويقفل الأدمن.
app.set("trust proxy", 1);
const execFileAsync = promisify(execFile);

// مجلد الرفع المؤقت (صور/ملفات المذكرات والامتحانات)
// Netlify Functions تسمح بالكتابة في /tmp فقط؛ التشغيل المحلي يحتفظ بمجلد uploads.
const isServerlessRuntime = Boolean(
  process.env.NETLIFY ||
    process.env.NETLIFY_DEV ||
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
    process.env.VERCEL,
);
const runtimeUploadDir = isServerlessRuntime
  ? path.join(os.tmpdir(), "dr-mostaqbaly-uploads")
  : path.join(__dirname, "uploads");
if (!fs.existsSync(runtimeUploadDir)) {
  fs.mkdirSync(runtimeUploadDir, { recursive: true });
}
const ALLOWED_UPLOAD_EXTENSIONS = new Set([".pdf", ".docx", ".txt", ".png", ".jpg", ".jpeg", ".webp"]);
const upload = multer({
  dest: runtimeUploadDir,
  limits: { fileSize: 20 * 1024 * 1024 }, // 20MB كحد أقصى لكل ملف
  fileFilter: (req, file, callback) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    if (!ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
      const error = new Error("نوع الملف غير مدعوم");
      error.code = "INVALID_FILE_TYPE";
      return callback(error);
    }
    return callback(null, true);
  },
});

// ========================================
// إعدادات الأمان العامة (Helmet + حدود الطلبات)
// ========================================
app.use(
  helmet({
    // CSP مضبوط بدل تعطيله بالكامل: بيمنع تحميل سكريبتات أو موارد من مواقع
    // خارجية غير موثوقة. لسه محتاج 'unsafe-inline' للستايلات/سكريبتات inline
    // الموجودة في صفحات الموقع الحالية (تحسين مستقبلي: نقلها لملفات خارجية).
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        // مسموح بتحميل Three.js من cdnjs فقط (لعناصر الواجهة ثلاثية الأبعاد)
        scriptSrc: ["'self'", "'unsafe-inline'", "https://cdnjs.cloudflare.com"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "https:"],
        // عارض المذكرات بيحمّل الـPDF من تخزين المنصة (Supabase) مباشرة.
        connectSrc: ["'self'"].concat(storageConnectSources()),
        objectSrc: ["'none'"],
        frameAncestors: ["'self'"],
      },
    },
  }),
);
// طبقة الحماية المشتركة لكل مسارات /api (هيدرز أمان + CORS/CSRF + تنقية مدخلات + حد طلبات).
applySecurity(app);
// تقديم ملفات الواجهة فقط؛ لا نعرض قاعدة البيانات أو كود الخادم أو ملفات الإعدادات.
// حقن سكريبت الدعم في كل صفحة، من غير تعديل ملفات الصفحات نفسها.
const SUPPORT_SCRIPT_TAG = '<script src="/support.js" defer></script>';
function sendPageWithSupport(res, relativePath, next) {
  fs.readFile(path.join(__dirname, relativePath), "utf8", (err, html) => {
    if (err) {
      if (typeof next === "function") return next(err);
      return res.status(404).send("الصفحة غير موجودة");
    }
    const page = String(html || "").includes("/support.js")
      ? html
      : /<\/body>/i.test(html)
        ? html.replace(/<\/body>/i, SUPPORT_SCRIPT_TAG + "\n</body>")
        : html + SUPPORT_SCRIPT_TAG;
    res.type("html").send(page);
  });
}

const PUBLIC_PAGE_FILES = new Set([
  "index.html",
  "start.html",
  "chat.html",
  "exams.html",
  "leaderboard.html",
  "challenge.html",
  "login.html",
  "notes.html",
  "study.html",
  "profile.html",
  "signup.html",
  "planner.html",
  "planner.js",
  "planner.css",
  "material.css",
  "manifest.webmanifest",
  "robots.txt",
  "sitemap.xml",
  "favicon.svg",
  "admin.html",
  "diagnostic.html",
  "admin-support.html",
  "admin-ai.html",
  "admin-memo.html",
  "admin-memo.js",
  "memo-template.css",
  "memo-template.js",
  "html2canvas-pro.min.js",
  "jspdf.umd.min.js",
  "admin-dashboard.js",
  "admin-dashboard.css",
  "analytics.js",
  "memo.html",
  "library.html",
  "share-card.html",
  "script.js",
  "support.js",
  "subjects.js",
    "style.css",
    "app-nav.css",
    "mobile.css",
    "theme-3d.css",
    "exams-theme.css",
    "app-nav.js",
    "memo-viewer.js",
    "memo-viewer.css",
    "memo-viewer.html",
    "study-bg.jpeg",
    "image.jpg",
  "notes.png",
  "new-design-concept.png",
  "og-image.png",
]);
// مكتبات ثابتة (pdf.js) — بتتقدم من الريبو نفسه عشان العارض ميحتاجش CDN.
app.use(
  "/vendor",
  express.static(path.join(__dirname, "vendor"), {
    dotfiles: "deny",
    index: false,
    maxAge: "30d",
    setHeaders(res) {
      res.setHeader("Cache-Control", "public, max-age=2592000");
    },
  }),
);

app.use((req, res, next) => {
  if (req.method !== "GET" && req.method !== "HEAD") return next();
  const requestPath = String(req.path || "").replace(/^\/+/, "");
  if (!requestPath || requestPath.startsWith("api/") || requestPath.startsWith("uploads/") || requestPath.includes("..")) return next();
  const isAssetFile = /^(ic-|mascot-|reward-|student-|og-)[a-z0-9-]+\.(?:jpe?g|png|webp)$/i.test(requestPath);
  if (!PUBLIC_PAGE_FILES.has(requestPath) && !isAssetFile) return next();
  if (/\.html$/i.test(requestPath)) return sendPageWithSupport(res, requestPath, next);
  return res.sendFile(path.join(__dirname, requestPath), { dotfiles: "deny" }, (err) => {
    if (err && !res.headersSent) next(err);
  });
});
// تتبّع المشاهدات: بنسجّل كل فتح لصفحة HTML (من غير /api ولا الملفات الثابتة ولا صفحات الأدمن).
// التسجيل بيحصل في الخلفية من غير ما يبطّئ الطلب، وأي خطأ بيتم تجاهله.
const ADMIN_PAGE_FILES = new Set(["admin.html", "admin-ai.html", "admin-memo.html", "admin-support.html", "diagnostic.html"]);
function visitorKey(req) {
  const raw = String(req.ip || req.headers["x-forwarded-for"] || "unknown").split(",")[0].trim();
  return crypto.createHash("sha256").update(raw + "|" + String(req.headers["user-agent"] || "")).digest("hex").slice(0, 32);
}
app.use((req, res, next) => {
  try {
    if (req.method === "GET" && String(req.headers.accept || "").includes("text/html")) {
      const pagePath = String(req.path || "").replace(/^\/+/, "") || "index.html";
      const isPage = pagePath === "index.html" || (/\.html$/i.test(pagePath) && PUBLIC_PAGE_FILES.has(pagePath));
      if (isPage && !ADMIN_PAGE_FILES.has(pagePath)) {
        db.run(`INSERT INTO site_events (kind, path, ip_hash) VALUES ('view', ?, ?)`, [pagePath, visitorKey(req)], () => {});
      }
    }
  } catch (trackErr) {
    // التتبّع عمره ما يوقف الموقع
  }
  next();
});

app.get("/", (req, res) => {
  const indexPath = path.join(__dirname, "index.html");
  fs.readFile(indexPath, "utf8", (err, html) => {
    if (err) {
      return res.sendFile(indexPath, { dotfiles: "deny" }, (sendErr) => {
        if (sendErr && !res.headersSent) res.redirect(302, "/index.html");
      });
    }
    const page = String(html || "").includes("/support.js")
      ? html
      : /<\/body>/i.test(html)
        ? html.replace(/<\/body>/i, SUPPORT_SCRIPT_TAG + "\n</body>")
        : html + SUPPORT_SCRIPT_TAG;
    return res.type("html").send(page);
  });
});
app.get(["/admin", "/admin/"], (req, res) => res.redirect(302, "/admin.html"));
// جسم JSON صغير لباقي المسارات؛ شات الأدمن بالملفات له حد أكبر بشوية.
app.use("/api/admin/ai-chat", express.json({ limit: "8mb" }));
app.use(express.json({ limit: "1mb" }));
// تنقية جسم الطلب بعد قراءة JSON (منع prototype pollution ورفض المدخلات المشبوهة).
app.use("/api", inputGuard);
// لا نعرض ملفات الرفع الخام أو مسودات الأدمن؛ الملف يصبح متاحاً بعد اعتماد المذكرة فقط.
app.get("/uploads/:filename", requireStudentAuth, (req, res) => {
  const filename = path.basename(String(req.params.filename || ""));
  if (!filename || filename !== req.params.filename) return res.status(404).end();
  const fileUrl = `/uploads/${filename}`;
  db.get(
    "SELECT id FROM notes WHERE fileUrl = ? AND (isDraft IS NULL OR isDraft = 0) LIMIT 1",
    [fileUrl],
    (err, row) => {
      if (err || !row) return res.status(404).send("الملف غير متاح");
      return res.sendFile(path.join(runtimeUploadDir, filename), { dotfiles: "deny" });
    },
  );
});

// حدود عامة لمنع إغراق السيرفر بالطلبات (Rate Limiting)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 دقيقة
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "محاولات كثيرة جداً، حاول مرة أخرى بعد قليل",
  },
});

const otpLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 6,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "طلبات كثيرة لرمز التحقق، حاول مرة أخرى بعد قليل",
  },
});

const chatLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
 message: { success: false, message:"استخدام كثيف جداً، هدّي شوية وارجع" },
});

const pointsLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "طلبات كثيرة جداً لتحديث النقاط" },
});

// الاتصال بقاعدة البيانات (Supabase/PostgreSQL) — الاتصال والإعداد في db.js
const db = require("./db.js");

// ========================================
// جلسات الأدمن (Session) - صلاحيات من Backend فقط
// ========================================
function hashString(str) {
  return crypto.createHash("sha256").update(String(str)).digest("hex");
}

// ملاحظة: الجلسات بقت متخزنة في جدول sessions (قاعدة البيانات) بدل الذاكرة
// عشان متضيعش لما السيرفر يعيد التشغيل (راجع تعريف الجدول فوق)

// كلمة سر الأدمن لازم تيجي من متغيرات البيئة (.env) وليس مكتوبة في الكود
if (!process.env.ADMIN_PASSWORD) {
  console.warn(
" تحذير أمان: لم يتم تعيين ADMIN_PASSWORD في ملف .env — لن تتمكن من تسجيل الدخول كأدمن حتى تضيفها.",
  );
}
const ADMIN_PASS_HASH = hashString(
  process.env.ADMIN_PASSWORD || crypto.randomBytes(16).toString("hex"), // قيمة عشوائية غير معروفة إن لم تُضبط، فلا يمكن تخمينها
);
const SESSION_TTL = 3 * 60 * 60 * 1000; // 3 ساعات (للأدمن)
const STUDENT_SESSION_TTL = 30 * 24 * 60 * 60 * 1000; // 30 يوم للطالب، عشان جلسات المذاكرة الطويلة ما تقطعش

// محاولات دخول الأدمن الفاشلة (حماية إضافية ضد التخمين العشوائي)
const adminFailedAttempts = {}; // ip -> { count, until }
function isAdminLoginBlocked(ip) {
  const rec = adminFailedAttempts[ip];
  return rec && rec.until && rec.until > Date.now();
}
function registerAdminFailure(ip) {
  const rec = adminFailedAttempts[ip] || { count: 0, until: 0 };
  rec.count += 1;
  if (rec.count >= 5) {
    rec.until = Date.now() + 15 * 60 * 1000; // حظر 15 دقيقة بعد 5 محاولات فاشلة
    rec.count = 0;
  }
  adminFailedAttempts[ip] = rec;
}
function clearAdminFailures(ip) {
  delete adminFailedAttempts[ip];
}

function createAdminSession() {
  return new Promise((resolve, reject) => {
    const token = crypto.randomBytes(24).toString("hex");
    const expiresAt = new Date(Date.now() + SESSION_TTL);
    db.run(
      `INSERT INTO sessions (token, kind, phone, expires_at) VALUES (?, 'admin', NULL, ?) RETURNING token`,
      [token, expiresAt],
      (err) => {
        if (err) return reject(err);
        resolve(token);
      },
    );
  });
}

function createStudentSession(phone) {
  return new Promise((resolve, reject) => {
    const token = crypto.randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + STUDENT_SESSION_TTL);
    db.run(
      `INSERT INTO sessions (token, kind, phone, expires_at) VALUES (?, 'student', ?, ?) RETURNING token`,
      [token, phone, expiresAt],
      (err) => {
        if (err) return reject(err);
        resolve(token);
      },
    );
  });
}

function requireStudentAuth(req, res, next) {
  const token = req.headers["x-student-token"] || String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) {
    return res.status(401).json({ success: false, message: "انتهت جلسة الطالب، سجل الدخول من جديد" });
  }
  db.get(
    `SELECT s.*, u.disabled AS user_disabled
       FROM sessions s
       LEFT JOIN users u ON u.phone = s.phone
      WHERE s.token = ? AND s.kind = 'student'`,
    [token],
    (err, session) => {
      if (err || !session || new Date(session.expires_at).getTime() < Date.now()) {
        if (session) db.run(`DELETE FROM sessions WHERE token = ?`, [token]);
        return res.status(401).json({ success: false, message: "انتهت جلسة الطالب، سجل الدخول من جديد" });
      }
      // حساب متعطل = الجلسة بتبطل فوراً، حتى لو التوكن لسه صالح.
      if (Number(session.user_disabled) === 1) {
        db.run(`DELETE FROM sessions WHERE token = ?`, [token]);
        return res.status(403).json({ success: false, message: "تم تعطيل هذا الحساب. تواصل مع إدارة المنصة." });
      }
      // تجديد تلقائي: كل ما الطالب يستخدم المنصة الجلسة بتتمدد (يشمل الجلسات القديمة اللي لسه شغالة)
      if (new Date(session.expires_at).getTime() - Date.now() < STUDENT_SESSION_TTL / 2) {
        db.run(`UPDATE sessions SET expires_at = ? WHERE token = ?`, [new Date(Date.now() + STUDENT_SESSION_TTL), token]);
      }
      req.studentPhone = session.phone;
      // حضور الطالب: تحديث آخر نشاط بحد أقصى مرة كل 10 دقايق عشان ما نضربش قاعدة البيانات.
      db.run(
        `UPDATE users SET last_seen_at = NOW()
          WHERE phone = ? AND (last_seen_at IS NULL OR last_seen_at < NOW() - INTERVAL '10 minutes')`,
        [session.phone],
        () => {},
      );
      next();
    },
  );
}

// Middleware للتحقق من صلاحية الأدمن من Backend
function requireAdmin(req, res, next) {
  const token = req.headers["x-admin-token"];
  if (!token) {
    return res
      .status(401)
      .json({ success: false, message: "غير مصرح لك، سجل دخول الأدمن أولاً" });
  }
  db.get(
    `SELECT * FROM sessions WHERE token = ? AND kind = 'admin'`,
    [token],
    (err, session) => {
      if (err || !session || new Date(session.expires_at).getTime() < Date.now()) {
        if (session) db.run(`DELETE FROM sessions WHERE token = ?`, [token]);
        return res
          .status(401)
          .json({ success: false, message: "انتهت الجلسة، سجل دخول من جديد" });
      }
      next();
    },
  );
}

// دالة تشفير كلمة المرور بـ bcrypt (أقوى بكثير من SHA-256 العادي)
async function hashPassword(password) {
  return bcrypt.hash(String(password), 12);
}

// دعم الحسابات القديمة المشفرة بـ SHA-256 (قبل التحديث الأمني) بدون تعطيلها
function legacyHashPassword(password) {
  return crypto.createHash("sha256").update(String(password)).digest("hex");
}

// تتحقق من كلمة السر سواء كانت مخزنة بـ bcrypt (جديدة) أو SHA-256 (حساب قديم)
// وإذا كانت قديمة وصحيحة، تتم ترقيتها تلقائياً إلى bcrypt بصمت
async function verifyPassword(password, storedHash, phone) {
  const looksLikeBcrypt =
    typeof storedHash === "string" && storedHash.startsWith("$2");

  if (looksLikeBcrypt) {
    return bcrypt.compare(String(password), storedHash);
  }

  // حساب قديم بتشفير SHA-256
  const legacyMatch = legacyHashPassword(password) === storedHash;
  if (legacyMatch && phone) {
    // ترقية صامتة لكلمة السر إلى bcrypt عند أول تسجيل دخول ناجح
    try {
      const upgraded = await hashPassword(password);
      db.run(`UPDATE users SET password = ? WHERE phone = ?`, [
        upgraded,
        phone,
      ]);
    } catch (e) {
      console.log("تعذر ترقية كلمة السر إلى bcrypt:", e);
    }
  }
  return legacyMatch;
}

function normalizeText(value) {
  return typeof value === "string" ? value.trim() : "";
}

function escapeHtmlServer(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function getRankTitle(points) {
  const value = Number(points) || 0;
 if (value >= 1000) return"دكتور مستقبلي";
 if (value >= 600) return"طالب متفوق";
 if (value >= 300) return"طالب متميز";
 if (value >= 100) return"طالب مجتهد";
  return "طالب جديد";
}

async function callAICompletion(aiUrl, apiKey, payload) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45000);
  try {
    const response = await fetch(aiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    return await response.json();
  } catch (error) {
    console.log("تعذر الاتصال بخدمة AI:", error.message);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

// نداء Gemini عبر Interactions API (المفتاح من GEMINI_API_KEY فقط، ومش بيتسجل ولا بيتطبع)
// سلسلة موديلات: لو الأول رجّع 429/503 (زحمة عند جوجل) بنجرب اللي بعده مرة واحدة،
// وبعدها بس بنقول للطالب إن المعلم مشغول. بيرجع { ok, text, model, reason }.
function geminiModelChain() {
  const primary = normalizeText(process.env.GEMINI_MODEL || "gemini-flash-lite-latest");
  const chain = [primary];
  ["gemini-3.1-flash-lite"].forEach((model) => {
    if (!chain.includes(model)) chain.push(model);
  });
  return chain;
}

// خطة المحاولات: الموديل الأساسي → البديل بعد 300ms → الأساسي تاني بعد 800ms
function geminiAttemptPlan(models) {
  const primary = models[0];
  const fallback = models[1] || models[0];
  return [
    { model: primary, waitMs: 0 },
    { model: fallback, waitMs: 300 },
    { model: primary, waitMs: 800 },
  ];
}

// استخراج النص من أي شكل يرجعه Interactions API (الشكل مش ثابت بين النسخ)
function collectGeminiText(node, out, seen) {
  if (node === null || node === undefined) return out;
  if (typeof node === "string") return out;
  if (Array.isArray(node)) {
    node.forEach((item) => collectGeminiText(item, out, seen));
    return out;
  }
  if (typeof node === "object") {
    Object.keys(node).forEach((key) => {
      const value = node[key];
      if (
        typeof value === "string" &&
        (key === "text" || key === "output_text" || key === "content" || key === "message") &&
        value.trim() &&
        !seen.has(value.trim())
      ) {
        seen.add(value.trim());
        out.push(value.trim());
      } else {
        collectGeminiText(value, out, seen);
      }
    });
  }
  return out;
}

async function callGeminiInteractions(apiKey, prompt) {
  const plan = geminiAttemptPlan(geminiModelChain());
  let lastReason = "error";
  for (let index = 0; index < plan.length; index += 1) {
    const attempt = plan[index];
    const model = attempt.model;
    if (attempt.waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, attempt.waitMs));
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({ model, input: prompt }),
        signal: controller.signal,
      });
      console.log("Gemini attempt", index + 1, "model:", model, "status:", response.status);
      if (response.ok) {
        const data = await response.json();
        const text =
          (typeof data.output_text === "string" && data.output_text) ||
          (typeof data.output === "string" && data.output) ||
          (Array.isArray(data.outputs)
            ? data.outputs
                .map((item) => (typeof item === "string" ? item : (item && (item.text || (item.content && item.content.text))) || ""))
                .join("\n")
            : "") ||
          (Array.isArray(data.output)
            ? data.output.map((item) => (item && (item.text || item.content)) || "").join("\n")
            : "") ||
          (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts
            ? data.candidates[0].content.parts.map((part) => part.text || "").join("\n")
            : "") ||
          "";
        let clean = String(text || "").trim();
        if (!clean) {
          const collected = collectGeminiText(data, [], new Set());
          clean = collected.join("\n").trim();
        }
        if (!clean) {
          console.log("Gemini empty text. keys:", Object.keys(data || {}).join(","), "body:", JSON.stringify(data).slice(0, 700));
        }
        if (clean) {
          console.log("Gemini answered with model:", model, "on attempt", index + 1);
          return { ok: true, text: clean, model };
        }
        lastReason = "error";
        continue;
      }
      let detail = "";
      try {
        detail = String(await response.text()).slice(0, 300);
      } catch (readErr) {
        detail = "";
      }
      console.log("Gemini HTTP error:", model, response.status, detail);
      lastReason = response.status === 429 || response.status >= 500 ? "busy" : "error";
      if (lastReason === "error") {
        return { ok: false, reason: "error", status: response.status, model };
      }
    } catch (error) {
      console.log("تعذر الاتصال بـ Gemini:", model, error.message);
      lastReason = "busy";
    } finally {
      clearTimeout(timeout);
    }
  }
  return { ok: false, reason: lastReason, model: plan[plan.length - 1].model };
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeText(email));
}

function isValidPhone(phone) {
  return /^01\d{9}$/.test(normalizeText(phone));
}

function generateOtpCode() {
  return String(crypto.randomInt(100000, 1000000));
}

function buildOtpHtml(code) {
  return `
    <div style="font-family: 'Segoe UI', Tahoma, sans-serif; direction: rtl; text-align: center; background: #f8fafc; padding: 30px;">
      <div style="max-width: 450px; margin: 0 auto; background: #fff; border-radius: 16px; padding: 30px; border-top: 5px solid #2563eb;">
 <h2 style="color: #2563eb; margin-top: 0;">منصة دكتور مستقبلي </h2>
        <p style="font-size: 15px; color: #333;">استخدم الرمز التالي لإكمال إنشاء حسابك:</p>
        <div style="font-size: 36px; font-weight: 800; color: #2563eb; letter-spacing: 8px; background: #eff6ff; padding: 15px; border-radius: 12px; margin: 20px 0;">${code}</div>
        <p style="font-size: 13px; color: #64748b;">الرمز صالح لمدة 5 دقائق فقط.</p>
      </div>
    </div>`;
}

function sendOtpEmail(email, code) {
  return new Promise((resolve) => {
    const otpMailOptions = {
      from: "dr.mostaqbaly@gmail.com",
      to: email,
 subject:" رمز التحقق الخاص بك - منصة دكتور مستقبلي",
      html: buildOtpHtml(code),
    };

    transporter.sendMail(otpMailOptions, (mailErr) => {
      if (mailErr) {
        console.log("خطأ في إرسال رمز التحقق:", mailErr);
        resolve({ success: false, error: mailErr });
      } else {
        resolve({ success: true });
      }
    });
  });
}

async function initializeDatabase() {
  const statements = [
    `CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name TEXT,
      phone TEXT UNIQUE,
      email TEXT,
      password TEXT,
      points INTEGER DEFAULT 10,
      branch TEXT DEFAULT 'عام',
      disabled INTEGER DEFAULT 0,
      created_at TIMESTAMP DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS exams (
      id SERIAL PRIMARY KEY,
      subjectKey TEXT,
      subjectName TEXT,
      subjectGroup TEXT DEFAULT 'general',
      lessonTitle TEXT,
      branch TEXT DEFAULT 'عام',
      content TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS notes (
      id SERIAL PRIMARY KEY,
      title TEXT,
      subjectKey TEXT,
      subjectName TEXT,
      subjectGroup TEXT DEFAULT 'general',
      ownerName TEXT,
      size TEXT,
      fileUrl TEXT,
      branch TEXT DEFAULT 'عام',
      aiDraft TEXT,
      isDraft INTEGER DEFAULT 0,
      created_at TIMESTAMP DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS certificates (
      id SERIAL PRIMARY KEY,
      phone TEXT,
      name TEXT,
      points INTEGER,
      rank_title TEXT,
      cert_number TEXT,
      issued_at TIMESTAMP DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS otp_codes (
      id SERIAL PRIMARY KEY,
      phone TEXT,
      email TEXT,
      code TEXT,
      expires_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS otp_verifications (
      email TEXT PRIMARY KEY,
      expires_at TIMESTAMP NOT NULL,
      created_at TIMESTAMP DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS exam_attempts (
      id SERIAL PRIMARY KEY,
      exam_id INTEGER NOT NULL,
      phone TEXT NOT NULL,
      score INTEGER DEFAULT 0,
      total_points INTEGER DEFAULT 0,
      correct_count INTEGER DEFAULT 0,
      answers TEXT,
      created_at TIMESTAMP DEFAULT NOW(),
      UNIQUE(exam_id, phone)
    )`,
    `CREATE TABLE IF NOT EXISTS exam_answers (
      exam_id INTEGER NOT NULL,
      phone TEXT NOT NULL,
      question_index INTEGER NOT NULL,
      answer INTEGER,
      created_at TIMESTAMP DEFAULT NOW(),
      PRIMARY KEY (exam_id, phone, question_index)
    )`,
    `CREATE TABLE IF NOT EXISTS exam_drafts (
      id SERIAL PRIMARY KEY,
      subjectKey TEXT,
      subjectName TEXT,
      lessonTitle TEXT,
      branch TEXT DEFAULT 'عام',
      questions TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      phone TEXT,
      expires_at TIMESTAMP NOT NULL,
      created_at TIMESTAMP DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS study_sessions (
      id SERIAL PRIMARY KEY,
      phone TEXT NOT NULL,
      name TEXT,
      minutes INTEGER NOT NULL DEFAULT 0,
      goal_minutes INTEGER DEFAULT 0,
      branch TEXT DEFAULT 'عام',
      created_at TIMESTAMP DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS active_study_sessions (
      phone TEXT PRIMARY KEY,
      goal_minutes INTEGER NOT NULL DEFAULT 0,
      accumulated_seconds INTEGER NOT NULL DEFAULT 0,
      started_at TIMESTAMP NULL,
      status TEXT NOT NULL DEFAULT 'paused',
      updated_at TIMESTAMP DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS assessments (
      id SERIAL PRIMARY KEY,
      title TEXT,
      subjectKey TEXT,
      subjectName TEXT,
      subjectGroup TEXT DEFAULT 'general',
      ownerName TEXT,
      week TEXT,
      size TEXT,
      fileUrl TEXT,
      branch TEXT DEFAULT 'عام',
      created_at TIMESTAMP DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS gamification (
      phone TEXT PRIMARY KEY,
      xp INTEGER DEFAULT 0,
      best_combo INTEGER DEFAULT 0,
      total_correct INTEGER DEFAULT 0,
      total_answered INTEGER DEFAULT 0,
      updated_at TIMESTAMP DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS student_badges (
      phone TEXT NOT NULL,
      badge TEXT NOT NULL,
      earned_at TIMESTAMP DEFAULT NOW(),
      PRIMARY KEY (phone, badge)
    )`,
    `CREATE TABLE IF NOT EXISTS science_questions (
      unit INTEGER NOT NULL,
      number INTEGER NOT NULL,
      week INTEGER,
      lesson TEXT,
      type TEXT NOT NULL DEFAULT 'mcq',
      text TEXT,
      options JSONB,
      correct TEXT,
      answer TEXT,
      note TEXT,
      PRIMARY KEY (unit, number)
    )`,
    `CREATE TABLE IF NOT EXISTS science_progress (
      phone TEXT NOT NULL,
      unit INTEGER NOT NULL,
      number INTEGER NOT NULL,
      selected TEXT,
      is_correct BOOLEAN,
      essay_text TEXT,
      answered_at TIMESTAMP DEFAULT NOW(),
      PRIMARY KEY (phone, unit, number)
    )`,
    `CREATE TABLE IF NOT EXISTS science_state (
      phone TEXT NOT NULL,
      unit INTEGER NOT NULL,
      last_number INTEGER DEFAULT 1,
      updated_at TIMESTAMP DEFAULT NOW(),
      PRIMARY KEY (phone, unit)
    )`,
    `CREATE TABLE IF NOT EXISTS support_messages (
      id SERIAL PRIMARY KEY,
      name TEXT,
      message TEXT,
      contact TEXT,
      page TEXT,
      status TEXT DEFAULT 'new',
      created_at TIMESTAMP DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS challenge_friends (
      phone TEXT NOT NULL,
      friend_phone TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT NOW(),
      PRIMARY KEY (phone, friend_phone)
    )`,
    `CREATE TABLE IF NOT EXISTS challenges (
      id SERIAL PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      exam_id INTEGER NOT NULL,
      branch TEXT DEFAULT 'عام',
      creator_phone TEXT NOT NULL,
      opponent_phone TEXT,
      status TEXT NOT NULL DEFAULT 'waiting',
      creator_ready INTEGER DEFAULT 0,
      opponent_ready INTEGER DEFAULT 0,
      creator_score INTEGER,
      opponent_score INTEGER,
      creator_ms BIGINT,
      opponent_ms BIGINT,
      creator_points INTEGER DEFAULT 0,
      opponent_points INTEGER DEFAULT 0,
      total_points INTEGER DEFAULT 0,
      questions_count INTEGER DEFAULT 0,
      winner_phone TEXT,
      is_draw INTEGER DEFAULT 0,
      started_at TIMESTAMP,
      creator_finished_at TIMESTAMP,
      opponent_finished_at TIMESTAMP,
      finished_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS agent_reports (
      id SERIAL PRIMARY KEY,
      run_id TEXT,
      kind TEXT DEFAULT 'run',
      summary TEXT,
      details TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS challenge_answers (
      challenge_id INTEGER NOT NULL,
      phone TEXT NOT NULL,
      question_index INTEGER NOT NULL,
      answer INTEGER,
      answer_ms INTEGER,
      answered_at TIMESTAMP DEFAULT NOW(),
      PRIMARY KEY (challenge_id, phone, question_index)
    )`,
    // كاش تصحيح المقالي بالـAI: نفس الإجابة بترجع من هنا بدل ما ننده الموديل تاني.
    `CREATE TABLE IF NOT EXISTS ai_essay_grades (
      cache_key TEXT PRIMARY KEY,
      phone TEXT,
      unit INTEGER,
      number INTEGER,
      score INTEGER,
      max_score INTEGER,
      payload JSONB,
      created_at TIMESTAMP DEFAULT NOW()
    )`,
    // إجابات الطلاب المصوّرة/المكتوبة للأسئلة المقالية: الصورة + درجة الـAI
    // + التعليق + أي تعديل بشري. صف واحد لكل طالب في كل سؤال (آخر محاولة).
    `CREATE TABLE IF NOT EXISTS answer_submissions (
      id SERIAL PRIMARY KEY,
      ref_key TEXT NOT NULL,
      question_index INTEGER NOT NULL,
      phone TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'text',
      answer_text TEXT,
      image_path TEXT,
      image_mime TEXT,
      image_bytes INTEGER,
      status TEXT NOT NULL DEFAULT 'pending',
      ai_score NUMERIC,
      ai_max_score INTEGER,
      ai_verdict TEXT,
      ai_comment TEXT,
      ai_model_answer TEXT,
      ai_confidence NUMERIC,
      ai_model TEXT,
      ai_payload JSONB,
      human_score NUMERIC,
      human_note TEXT,
      reviewed_by TEXT,
      reviewed_at TIMESTAMP,
      attempts INTEGER DEFAULT 1,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW(),
      UNIQUE (ref_key, question_index, phone)
    )`,
    // مراجعة التحدي بعد التسليم: بتتخزن مرة واحدة لكل لاعب في كل تحدي.
    // أحداث الموقع: كل فتح صفحة (view) وكل فتح/تحميل مذكرة، عشان لوحة المعلومات.
    `CREATE TABLE IF NOT EXISTS site_events (
      id SERIAL PRIMARY KEY,
      kind TEXT NOT NULL,
      path TEXT,
      note_id INTEGER,
      phone TEXT,
      ip_hash TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS challenge_reviews (
      challenge_id INTEGER NOT NULL,
      phone TEXT NOT NULL,
      payload JSONB,
      created_at TIMESTAMP DEFAULT NOW(),
      PRIMARY KEY (challenge_id, phone)
    )`,
  ];

  for (const statement of statements) await db.runAsync(statement, []);
  await db.runAsync(`CREATE UNIQUE INDEX IF NOT EXISTS idx_certificates_phone_rank ON certificates(phone, rank_title)`, []);
  await db.runAsync(`DELETE FROM otp_codes WHERE expires_at < ?`, [new Date()]);
  await db.runAsync(`ALTER TABLE exam_answers ADD COLUMN IF NOT EXISTS answer_ms INTEGER`, []);
  await db.runAsync(`CREATE TABLE IF NOT EXISTS exam_essay_progress (
      exam_id INTEGER NOT NULL,
      phone TEXT NOT NULL,
      question_index INTEGER NOT NULL,
      answer_text TEXT,
      score INTEGER,
      max_score INTEGER,
      verdict TEXT,
      points_awarded BOOLEAN DEFAULT FALSE,
      graded_at TIMESTAMP DEFAULT NOW(),
      PRIMARY KEY (exam_id, phone, question_index)
    )`, []);
  // المعرّف العام لكل حساب (زي omar#4821) — عمود واحد إضافي، من غير أي تغيير في الأعمدة القديمة.
  await db.runAsync(`ALTER TABLE users ADD COLUMN IF NOT EXISTS public_id TEXT`, []);
  await db.runAsync(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_public_id ON users(public_id)`, []);
  // تحدي العلوم: الوحدة اللي التحدي بياخد منها أسئلته، والأسئلة نفسها محفوظة مع التحدي.
  await db.runAsync(`ALTER TABLE challenges ADD COLUMN IF NOT EXISTS science_unit INTEGER`, []);
  await db.runAsync(`ALTER TABLE challenges ADD COLUMN IF NOT EXISTS questions_json TEXT`, []);
  // صورة البروفايل: مسار الصورة في التخزين + وقت آخر تغيير (للتحكم في كاش الصورة).
  // نقاط المقالي: عمود بيتحدد أول مرة السؤال ياخد نقاط عشان مفيش تكرار.
  await db.runAsync(`ALTER TABLE science_progress ADD COLUMN IF NOT EXISTS points_awarded BOOLEAN DEFAULT FALSE`, []);
  // أرشفة الامتحانات القديمة (بنوك الأسئلة/الدفعات): بتختفي من قائمة الطالب بس،
  // والصف بيفضل في الداتابيز ويرجع بضغطة من لوحة الأدمن.
  await db.runAsync(`ALTER TABLE exams ADD COLUMN IF NOT EXISTS archived BOOLEAN DEFAULT FALSE`, []);
  // اسم الطرفين وقت التحدي — snapshot عشان الاسم يفضل باين في السجل
  // حتى لو حساب الخصم اتحذف بعد كده (الأعمدة القديمة بتفضل NULL والواجهة بترجع لاسم المستخدم الحالي).
  await db.runAsync(`ALTER TABLE challenges ADD COLUMN IF NOT EXISTS creator_name TEXT`, []);
  await db.runAsync(`ALTER TABLE challenges ADD COLUMN IF NOT EXISTS opponent_name TEXT`, []);
  // المذكرات: الرابط البديل (درايف) بيفضل محفوظ بعد ما الملف ينتقل لتخزين المنصة،
  // عشان لو التخزين وقع الطالب يقدر يفتح المذكرة من الرابط القديم.
  await db.runAsync(`ALTER TABLE notes ADD COLUMN IF NOT EXISTS fallbackUrl TEXT`, []);
  await db.runAsync(`ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_path TEXT`, []);
  await db.runAsync(`ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_updated_at TIMESTAMP`, []);
  // آخر تسجيل دخول وآخر نشاط — بيستخدموا في إحصائيات لوحة المعلومات بس.
  await db.runAsync(`ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMP`, []);
  await db.runAsync(`ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMP`, []);
  await db.runAsync(`CREATE INDEX IF NOT EXISTS idx_site_events_created ON site_events(created_at)`, []);
  await db.runAsync(`CREATE INDEX IF NOT EXISTS idx_site_events_kind ON site_events(kind, created_at)`, []);
  await db.runAsync(`CREATE INDEX IF NOT EXISTS idx_site_events_phone ON site_events(phone)`, []);
  // بروفايل الأدمن (صف واحد بس): الاسم والصورة اللي بيظهروا في لوحة الإدارة.
  await db.runAsync(
    `CREATE TABLE IF NOT EXISTS admin_profile (
      id INTEGER PRIMARY KEY,
      name TEXT,
      avatar_path TEXT,
      avatar_updated_at TIMESTAMP,
      updated_at TIMESTAMP DEFAULT NOW()
    )`,
    [],
  );
}

const databaseReady = initializeDatabase().catch((err) => {
  console.error("خطأ في تهيئة قاعدة البيانات:", err.message);
  throw err;
});

// لا نستقبل طلبات API قبل اكتمال إنشاء جداول Supabase.
app.use("/api", async (req, res, next) => {
  try {
    await databaseReady;
    next();
  } catch {
    res.status(503).json({ success: false, code: "DATABASE_UNAVAILABLE", message: "قاعدة البيانات غير متاحة حالياً" });
  }
});

// تخزين رموز التحقق (OTP) مؤقتاً في الذاكرة (إلى جانب قاعدة البيانات)
const otpStore = {};
const verifiedOtpEmails = {}; // email -> expiry after successful OTP verification

// إعدادات إيميل المنصة (Nodemailer)
// لازم تحط EMAIL_USER و EMAIL_PASS في ملف .env (راجع .env.example)
// لا تكتب كلمة السر هنا أبداً حتى لا تتسرب مع الكود
if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
  console.warn(
" تحذير: لم يتم ضبط EMAIL_USER / EMAIL_PASS في .env — لن يعمل إرسال الإيميلات (OTP والشهادات) حتى تضبطهما.",
  );
}
const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

// 1. تسجيل طالب جديد (هدية 10 نقاط + إرسال إيميل الترحيب الأسطوري)
app.post("/api/register", authLimiter, async (req, res) => {
  const name = normalizeText(req.body.name);
  const phone = normalizeText(req.body.phone);
  const email = normalizeText(req.body.email);
  const password = req.body.password;
  const branch = normalizeText(req.body.branch) || "عام";

  if (!name || !phone || !password) {
    return res.status(400).json({
      success: false,
      message: "الاسم ورقم الهاتف وكلمة المرور مطلوبة",
    });
  }
  if (
    name.length > 80 ||
    phone.length > 20 ||
    email.length > 160 ||
    typeof password !== "string" ||
    password.length > 128
  ) {
    return res.status(400).json({ success: false, message: "بيانات غير صالحة" });
  }

  if (!isValidPhone(phone)) {
    return res
      .status(400)
      .json({ success: false, message: "رقم الهاتف غير صحيح" });
  }

  if (email && !isValidEmail(email)) {
    return res
      .status(400)
      .json({ success: false, message: "البريد الإلكتروني غير صحيح" });
  }

  // تأكيد البريد اختياري: الحساب يُنشأ برقم الهاتف وكلمة المرور مباشرة،
  // ولا يُطلب رمز التحقق إلا لو طلبه العميل صراحةً (requireEmailVerification).
  const requireEmailVerification =
    String(req.body.requireEmailVerification) === "true" && !!email;
  const verification = !requireEmailVerification
    ? { verificationErr: null, row: { email } }
    : await new Promise((resolve) => {
    db.get(
      `SELECT email FROM otp_verifications WHERE email = ? AND expires_at > ? LIMIT 1`,
      [email, new Date()],
      (verificationErr, row) => resolve({ verificationErr, row }),
    );
  });
  if (verification.verificationErr || !verification.row) {
    delete verifiedOtpEmails[email];
    return res.status(400).json({
      success: false,
      code: "EMAIL_NOT_VERIFIED",
      message: "يجب تأكيد رمز التحقق من البريد قبل إنشاء الحساب",
    });
  }

  if (String(password).length < 6) {
    return res.status(400).json({
      success: false,
      message: "كلمة المرور يجب أن تكون 6 أحرف على الأقل",
    });
  }

  const initialPoints = 10;
  const hashedPassword = await hashPassword(password);
  const userBranch = branch === "أزهر" ? "أزهر" : "عام";

  const duplicateSql = email
    ? `SELECT phone, email FROM users WHERE phone = ? OR email = ?`
    : `SELECT phone, email FROM users WHERE phone = ?`;
  const duplicateParams = email ? [phone, email] : [phone];

  db.get(
    duplicateSql,
    duplicateParams,
    (selectErr, existingUser) => {
      if (selectErr) {
        return res
          .status(500)
          .json({ success: false, message: "خطأ في التحقق من الحساب" });
      }

      if (existingUser) {
        if (existingUser.phone === phone) {
          return res
            .status(409)
            .json({ success: false, message: "رقم الهاتف مسجل مسبقاً!" });
        }
        return res
          .status(409)
          .json({ success: false, message: "البريد الإلكتروني مسجل مسبقاً!" });
      }

      const query = `INSERT INTO users (name, phone, email, password, points, branch) VALUES (?, ?, ?, ?, ?, ?)`;
      db.run(
        query,
        [name, phone, email, hashedPassword, initialPoints, userBranch],
        async function (insertErr) {
          if (insertErr) {
            return res.status(500).json({
              success: false,
              message: "تعذر إنشاء الحساب، حاول مرة أخرى",
            });
          }

          const welcomeMailOptions = {
            from: "dr.mostaqbaly@gmail.com",
            to: email,
 subject:" أهلاً بك يا بطل في منصة دكتور مستقبلي",
            html: `
                <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; direction: rtl; text-align: right; background-color: #f8fafc; padding: 30px; color: #0f172a;">
                    <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 16px; padding: 30px; box-shadow: 0 4px 12px rgba(0,0,0,0.05); border-top: 5px solid #2563eb;">
 <h2 style="color: #2563eb; margin-top: 0;">أهلاً بك يا دكتور ${escapeHtmlServer(name)} في عائلة دكتور مستقبلي! </h2>
                        <p style="font-size: 16px; line-height: 1.6;">بكل حب وفخر، بنرحب بيك في المنصة التعليمية الأولى المصممة خصيصاً عشان تاخد بيديك وتوصلك لهدفك في الثانوية العامة.</p>
                        <div style="background: #eff6ff; border-right: 4px solid #2563eb; padding: 15px; margin: 20px 0; border-radius: 8px;">
 <p style="margin: 0; font-weight: bold; color: #1e40af;"> هدية الترحيب الخاصة بك:</p>
                            <p style="margin: 5px 0 0 0; font-size: 15px;">تم إضافة <strong>10 نقاط مجانية</strong> لحسابك فور التسجيل! ابدأ حل الامتحانات واجمع النقاط عشان توصل للقب <strong>"دكتور مستقبلي"</strong> عند جمع 1000 نقطة.</p>
                        </div>
                        <h3 style="color: #0f172a; margin-top: 25px;">إيه اللي مستنيك جوه المنصة؟</h3>
                        <ul style="line-height: 1.8; font-size: 15px;">
 <li> <strong>بنك المذكرات:</strong> ملخصات وشروحات لكل الدروس بصيغة PDF.</li>
 <li> <strong>الامتحانات التفاعلية:</strong> امتحن وجرب نفسك واعرف مستواك فوراً مع تصحيح وتوضيح لكل إجابة.</li>
 <li> <strong>دكتور AI:</strong> المعلم الذكي المتاح 24 ساعة للرد على كل أسئلتك وشرح المناهج.</li>
 <li> <strong>لوحة الصدارة:</strong> نافس زمايلك وكن في المركز الأول دائماً!</li>
                        </ul>
                        <div style="text-align: center; margin-top: 30px;">
 <a href="http://localhost:3000" style="background: #2563eb; color: white; padding: 12px 25px; border-radius: 10px; text-decoration: none; font-weight: bold; display: inline-block;">اضغط هنا للدخول للمنصة </a>
                        </div>
                        <p style="margin-top: 30px; font-size: 14px; color: #64748b; text-align: center; border-top: 1px solid #e2e8f0; padding-top: 15px;">
 مع تحيات فريق عمل منصة دكتور مستقبلي <br>
                            إذا واجهتك أي مشكلة، تواصل معنا فوراً!
                        </p>
                    </div>
                </div>`,
          };

          if (email) transporter.sendMail(welcomeMailOptions, (mailErr) => {
            if (mailErr) console.log("خطأ في إرسال إيميل الترحيب:", mailErr);
            else console.log("تم إرسال إيميل الترحيب للطالب بنجاح!");
          });

          db.run(`DELETE FROM otp_verifications WHERE email = ?`, [email]);
          delete verifiedOtpEmails[email];
          const studentToken = await createStudentSession(phone);
          db.run(`UPDATE users SET last_login_at = NOW(), last_seen_at = NOW() WHERE phone = ?`, [phone], () => {});
          // المعرّف العام يتعمل مرة واحدة وقت التسجيل ويثبت بعد كده.
          let publicId = "";
          try {
            publicId = await ensurePublicId(phone, name);
          } catch (publicIdErr) {
            console.log("تعذر إنشاء المعرّف العام:", publicIdErr && publicIdErr.message);
          }
          res.status(200).json({
            success: true,
            token: studentToken,
            user: { name, email, phone, points: initialPoints, branch: userBranch, publicId },
            message:
" أهلاً بك يا دكتور! حصلت على 10 نقاط هدية التسجيل وتم إرسال تفاصيل الحساب إلى بريدك الإلكتروني.",
          });
        },
      );
    },
  );
});

// 2. تسجيل الدخول (فحص كلمة السر)
app.post("/api/login", authLimiter, (req, res) => {
  const phone = normalizeText(req.body.phone);
  const password = req.body.password;

  if (!phone || !password) {
    return res
      .status(400)
      .json({ success: false, message: "رقم الهاتف وكلمة المرور مطلوبان" });
  }

  db.get(`SELECT * FROM users WHERE phone = ?`, [phone], async (err, user) => {
    if (err) {
      return res
        .status(500)
        .json({ success: false, message: "خطأ في تسجيل الدخول" });
    }
    if (!user) {
      // رسالة واحدة للحالتين: مش هنقول إذا كان الرقم متسجل ولا لأ.
      return res
        .status(401)
        .json({ success: false, message: "رقم الهاتف أو كلمة السر غير صحيحة" });
    }
    if (user.disabled) {
      return res.status(403).json({
        success: false,
        message:
          "تم تعطيل هذا الحساب. تواصل مع إدارة المنصة للمزيد من التفاصيل.",
      });
    }

    const isValid = await verifyPassword(password, user.password, phone);
    if (!isValid) {
      return res
        .status(401)
        .json({ success: false, message: "كلمة السر غير صحيحة!" });
    }
    const studentToken = await createStudentSession(user.phone);
    db.run(`UPDATE users SET last_login_at = NOW(), last_seen_at = NOW() WHERE phone = ?`, [user.phone], () => {});
    let publicId = user.public_id || "";
    if (!publicId) {
      try {
        publicId = await ensurePublicId(user.phone, user.name);
      } catch (publicIdErr) {
        console.log("تعذر تجهيز المعرّف العام:", publicIdErr && publicIdErr.message);
      }
    }
    res.status(200).json({
      success: true,
      token: studentToken,
      user: {
        name: user.name,
        email: user.email,
        phone: user.phone,
        points: user.points,
        branch: user.branch,
        publicId,
      },
    });
  });
});

// 2.5. تسجيل دخول الأدمن (صلاحيات من Backend)
app.post("/api/logout", requireStudentAuth, (req, res) => {
  const token = req.headers["x-student-token"] || String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (token) db.run(`DELETE FROM sessions WHERE token = ?`, [token]);
  return res.status(200).json({ success: true });
});

app.post("/api/admin-login", authLimiter, async (req, res) => {
  const ip = req.ip;
  if (isAdminLoginBlocked(ip)) {
    return res.status(429).json({
      success: false,
      message: "محاولات فاشلة كثيرة، حاول مرة أخرى بعد 15 دقيقة",
    });
  }

  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!password || password.length > 200) {
    return res
      .status(400)
      .json({ success: false, message: "كلمة السر مطلوبة" });
  }
  if (!safeEqual(hashString(password), ADMIN_PASS_HASH)) {
    registerAdminFailure(ip);
    return res
      .status(401)
      .json({ success: false, message: "كلمة السر غير صحيحة" });
  }
  clearAdminFailures(ip);
  const token = await createAdminSession();
  res.status(200).json({ success: true, token });
});

// ====== طبقة الجيمفكيشن (XP + شارات) ======
function pgRun(sql, params) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) return reject(err);
      resolve({ changes: this.changes, lastID: this.lastID });
    });
  });
}
function pgGet(sql, params) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)));
  });
}
function pgAll(sql, params) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}
function speedBonusForMs(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(Number(ms))) return 0;
  const value = Number(ms);
  if (value <= 4000) return 2;
  if (value <= 8000) return 1;
  return 0;
}
async function finalizeGamification({ phone, xpEarned, bestStreak, totalAnswered, correctCount, perfect }) {
  const current = await pgGet(`SELECT * FROM gamification WHERE phone = ?`, [phone]);
  const xp = Number((current && current.xp) || 0) + Math.max(0, Number(xpEarned) || 0);
  const bestCombo = Math.max(Number((current && current.best_combo) || 0), Number(bestStreak) || 0);
  const answered = Number((current && current.total_answered) || 0) + Math.max(0, Number(totalAnswered) || 0);
  const correct = Number((current && current.total_correct) || 0) + Math.max(0, Number(correctCount) || 0);
  await pgRun(
    `INSERT INTO gamification (phone, xp, best_combo, total_correct, total_answered, updated_at)
     VALUES (?, ?, ?, ?, ?, NOW())
     ON CONFLICT (phone) DO UPDATE SET
       xp = EXCLUDED.xp,
       best_combo = EXCLUDED.best_combo,
       total_correct = EXCLUDED.total_correct,
       total_answered = EXCLUDED.total_answered,
       updated_at = NOW()`,
    [phone, xp, bestCombo, correct, answered],
  );
  const wanted = ["first_exam"];
  if (bestCombo >= 10) wanted.push("combo10");
  if (answered >= 100) wanted.push("q100");
  if (perfect) wanted.push("perfect");
  const existing = await pgAll(`SELECT badge FROM student_badges WHERE phone = ?`, [phone]);
  const have = new Set(existing.map((row) => row.badge));
  const fresh = wanted.filter((badge) => !have.has(badge));
  for (const badge of fresh) {
    await pgRun(`INSERT INTO student_badges (phone, badge) VALUES (?, ?) ON CONFLICT DO NOTHING`, [phone, badge]);
  }
  return { xp, bestCombo, answered, correct, badges: fresh };
}

// تصحيح الامتحان وحساب النقاط على الخادم فقط
app.post("/api/exams/:examId/submit", requireStudentAuth, pointsLimiter, (req, res) => {
  const examId = Number(req.params.examId);
  const answers = Array.isArray(req.body.answers) ? req.body.answers : [];
  if (!Number.isInteger(examId) || examId <= 0) {
    return res.status(400).json({ success: false, message: "معرف الامتحان غير صالح" });
  }

  db.get(`SELECT * FROM users WHERE phone = ?`, [req.studentPhone], (userErr, user) => {
    if (userErr || !user || user.disabled) {
      return res.status(401).json({ success: false, message: "حساب الطالب غير صالح" });
    }
    db.get(`SELECT * FROM exams WHERE id = ?`, [examId], (examErr, exam) => {
      if (examErr || !exam) {
        return res.status(404).json({ success: false, message: "الامتحان غير موجود" });
      }
      const branch = normalizeBranch(user.branch);
      if (exam.branch !== "مشترك" && normalizeBranch(exam.branch) !== branch) {
        return res.status(403).json({ success: false, message: "هذا الامتحان غير متاح لفرعك" });
      }
      let questions;
      try {
        questions = JSON.parse(exam.content || "[]");
      } catch {
        questions = [];
      }
      if (!questions.length) {
        return res.status(400).json({ success: false, message: "الامتحان لا يحتوي على أسئلة" });
      }

      // لو الطالب صحّح أي سؤال عبر /check، التصحيح النهائي بيتم من الإجابات
      // المسجلة على السيرفر مش من اللي بيبعتها المتصفح.
      db.all(
        `SELECT question_index, answer, answer_ms FROM exam_answers WHERE exam_id = ? AND phone = ?`,
        [examId, req.studentPhone],
        (recordedErr, recordedRows) => {
          const recorded = recordedErr ? [] : recordedRows || [];
          const recordedByIndex = new Map(
            recorded.map((row) => [Number(row.question_index), row.answer]),
          );
          const msByIndex = new Map(
            recorded.map((row) => [
              Number(row.question_index),
              row.answer_ms === null || row.answer_ms === undefined ? null : Number(row.answer_ms),
            ]),
          );
          const useRecorded = recordedByIndex.size > 0;
          if (!useRecorded && answers.length !== questions.length) {
            return res.status(400).json({ success: false, message: "يجب إرسال إجابة لكل أسئلة الامتحان" });
          }
          const answerFor = (index) => {
            if (!useRecorded) return answers[index];
            if (!recordedByIndex.has(index)) return null;
            const value = recordedByIndex.get(index);
            return value === null || value === undefined ? null : Number(value);
          };
          const pointsFor = (question) =>
            Number.isFinite(Number(question && question.points))
              ? Math.max(1, Math.min(10, Math.round(Number(question.points))))
              : 2;
          const isRight = (question, index) => {
            const answer = answerFor(index);
            return answer !== null && Number(answer) === Number(question.correct);
          };
          const mcqScore = questions.reduce(
            (sum, question, index) => sum + (isRight(question, index) ? pointsFor(question) : 0),
            0,
          );
          // إجمالي الاختياري بس — المقالي بيتحسب من تصحيحه لوحده تحت،
          // عشان درجته ما تتجمعش مرتين.
          const isEssayQuestion = (question) =>
            !Array.isArray(question.options) || question.options.length < 2;
          const mcqTotal = questions.reduce(
            (sum, question) => (isEssayQuestion(question) ? sum : sum + pointsFor(question)),
            0,
          );
          const correctCount = questions.reduce(
            (sum, question, index) => sum + (isRight(question, index) ? 1 : 0),
            0,
          );

          // السؤال المقالي: درجته من تصحيح الـAI (أو تعديل الأدمن) بتتجمع مع الاختياري
          // في نفس نتيجة الامتحان. لو لسه ما اتصححش، مش بيدخل في المجموع خالص.
          const hasEssayQuestions = questions.some(isEssayQuestion);
          const finishSubmit = (essayRows) => {
            const essayByIndex = new Map(
              (essayRows || []).map((row) => [Number(row.question_index), row]),
            );
            let essayScore = 0;
            let essayMax = 0;
            const gradedEssayIndexes = new Set();
            questions.forEach((question, index) => {
              if (Array.isArray(question.options) && question.options.length >= 2) return;
              const row = essayByIndex.get(index);
              if (!row) return;
              const rawAwarded =
                row.human_score !== null && row.human_score !== undefined ? row.human_score : row.ai_score;
              if (rawAwarded === null || rawAwarded === undefined) return;
              const awarded = Number(rawAwarded);
              const max = Number(row.ai_max_score);
              if (!Number.isFinite(awarded) || !Number.isFinite(max) || max <= 0) return;
              essayScore += Math.max(0, Math.min(awarded, max));
              essayMax += max;
              gradedEssayIndexes.add(index);
            });
            const score = mcqScore + Math.round(essayScore);
            const totalPoints = mcqTotal + essayMax;
          db.run(
            `INSERT INTO exam_attempts (exam_id, phone, score, total_points, correct_count, answers) VALUES (?, ?, ?, ?, ?, ?)`,
            [
              examId,
              req.studentPhone,
              score,
              totalPoints,
              correctCount,
              JSON.stringify(questions.map((question, index) => answerFor(index))),
            ],
            function (attemptErr) {
              if (attemptErr) {
                if (attemptErr.code === "23505" || /unique|duplicate key/i.test(String(attemptErr.message || ""))) {
                  return res.status(409).json({ success: false, code: "EXAM_ALREADY_SUBMITTED", message: "لقد أديت هذا الامتحان من قبل، ولن تتم إضافة النقاط مرة أخرى." });
                }
                return res.status(500).json({ success: false, message: "تعذر حفظ محاولة الامتحان" });
              }
              // زيادة ذرية: قراءة وكتابة منفصلتين كانت بتضيّع نقاط عند التسليم المتزامن.
              db.get(
                `UPDATE users SET points = COALESCE(points, 0) + ? WHERE phone = ? RETURNING points`,
                [score, req.studentPhone],
                (updateErr, updated) => {
                  if (updateErr || !updated) {
                    return res.status(500).json({ success: false, message: "تعذر تحديث نقاط الطالب" });
                  }
                  const newPoints = Number(updated.points);
                  if (score > 0) checkAndIssueCertificates(req.studentPhone, user, newPoints);
                  if (totalPoints > 0 && score / totalPoints >= Number(process.env.HIGH_SCORE_THRESHOLD || 0.9)) {
                    notifyAdminHighScore({ name: user.name, phone: req.studentPhone, exam: exam.lessonTitle, score, totalPoints });
                  }
                  const rank = getRankTitle(newPoints);
                  let bestStreak = 0;
                  let runningStreak = 0;
                  let speedBonus = 0;
                  const wrongNumbers = [];
                  questions.forEach((question, index) => {
                    if (isRight(question, index)) {
                      runningStreak += 1;
                      if (runningStreak > bestStreak) bestStreak = runningStreak;
                      speedBonus += speedBonusForMs(msByIndex.get(index));
                    } else if (!gradedEssayIndexes.has(index)) {
                      runningStreak = 0;
                      wrongNumbers.push(index + 1);
                    } else {
                      runningStreak = 0;
                    }
                  });
                  const xpEarned = score + speedBonus;
                  const baseResponse = {
                    success: true,
                    score,
                    totalPoints,
                    correctCount,
                    wrongCount: questions.length - correctCount - gradedEssayIndexes.size,
                    newPoints,
                    rank,
                    xpEarned,
                    speedBonus,
                    wrongNumbers,
                    lessonTitle: exam.lessonTitle,
                    message: `تم تصحيح الامتحان وإضافة ${score} نقطة بشكل آمن.`,
                  };
                  finalizeGamification({
                    phone: req.studentPhone,
                    xpEarned,
                    bestStreak,
                    totalAnswered: questions.length,
                    correctCount,
                    perfect: totalPoints > 0 && score === totalPoints,
                  })
                    .then((gam) => {
                      res.status(200).json({ ...baseResponse, xp: gam.xp, bestStreak: gam.bestCombo, badges: gam.badges });
                    })
                    .catch((gamErr) => {
                      console.log("تعذر تحديث XP/الشارات:", gamErr.message);
                      res.status(200).json({ ...baseResponse, xp: null, bestStreak, badges: [] });
                    });
                },
              );
            },
          );
          };
          if (!hasEssayQuestions) {
            finishSubmit([]);
          } else {
            db.all(
              `SELECT question_index, ai_score, ai_max_score, human_score FROM answer_submissions WHERE ref_key = ? AND phone = ?`,
              ["exam:" + examId, req.studentPhone],
              (essayErr, essayRows) => finishSubmit(essayErr ? [] : essayRows || []),
            );
          }
        },
      );
    });
  });
});

// تصحيح سؤال واحد بعد ما الطالب يختار: أول إجابة هي اللي بتتسجل، والتصحيح
// النهائي بيتم من السجل ده، فمفيش فايدة من استدعاء الراوت ده لمعرفة الإجابة.
app.post("/api/exams/:examId/check", requireStudentAuth, pointsLimiter, (req, res) => {
  const examId = Number(req.params.examId);
  const questionIndex = Number(req.body.questionIndex);
  const submittedAnswer = Number(req.body.answer);
  if (!Number.isInteger(examId) || examId <= 0) {
    return res.status(400).json({ success: false, message: "معرف الامتحان غير صالح" });
  }
  if (!Number.isInteger(questionIndex) || questionIndex < 0) {
    return res.status(400).json({ success: false, message: "رقم السؤال غير صالح" });
  }

  db.get(`SELECT branch, disabled FROM users WHERE phone = ?`, [req.studentPhone], (userErr, user) => {
    if (userErr || !user || Number(user.disabled) === 1) {
      return res.status(401).json({ success: false, message: "حساب الطالب غير صالح" });
    }
  db.get(`SELECT * FROM exams WHERE id = ?`, [examId], (examErr, exam) => {
    if (examErr || !exam) {
      return res.status(404).json({ success: false, message: "الامتحان غير موجود" });
    }
    if (exam.branch !== "مشترك" && normalizeBranch(exam.branch) !== normalizeBranch(user.branch)) {
      return res.status(403).json({ success: false, message: "هذا الامتحان غير متاح لفرعك" });
    }
    let questions;
    try {
      questions = JSON.parse(exam.content || "[]");
    } catch {
      questions = [];
    }
    const question = questions[questionIndex];
    if (!question) {
      return res.status(400).json({ success: false, message: "السؤال غير موجود" });
    }
    const optionCount = Array.isArray(question.options) ? question.options.length : 0;
    const answer =
      Number.isInteger(submittedAnswer) && submittedAnswer >= 0 && submittedAnswer < optionCount
        ? submittedAnswer
        : null;

    db.run(
      `INSERT INTO exam_answers (exam_id, phone, question_index, answer, answer_ms) VALUES (?, ?, ?, ?, ?) ON CONFLICT (exam_id, phone, question_index) DO NOTHING`,
      [
        examId,
        req.studentPhone,
        questionIndex,
        answer,
        Number.isFinite(Number(req.body && req.body.ms)) ? Math.max(0, Math.min(600000, Math.round(Number(req.body.ms)))) : null,
      ],
      (insertErr) => {
        if (insertErr) {
          return res.status(500).json({ success: false, message: "تعذر تسجيل الإجابة" });
        }
        db.get(
          `SELECT answer FROM exam_answers WHERE exam_id = ? AND phone = ? AND question_index = ?`,
          [examId, req.studentPhone, questionIndex],
          (readErr, row) => {
            if (readErr || !row) {
              return res.status(500).json({ success: false, message: "تعذر تسجيل الإجابة" });
            }
            const recorded = row.answer === null || row.answer === undefined ? null : Number(row.answer);
            const points = Number.isFinite(Number(question.points))
              ? Math.max(1, Math.min(10, Math.round(Number(question.points))))
              : 2;
            return res.status(200).json({
              success: true,
              correct: recorded !== null && recorded === Number(question.correct),
              correctIndex: Number(question.correct),
              explanation: question.exp ? String(question.exp) : "",
              points,
              speedBonus:
                recorded !== null && recorded === Number(question.correct)
                  ? speedBonusForMs(Number.isFinite(Number(req.body && req.body.ms)) ? Number(req.body.ms) : null)
                  : 0,
            });
          },
        );
      },
    );
  });
  });
});

// Notification is optional and must not block exam submission.
function notifyAdminHighScore({name, phone, exam, score, totalPoints}) {
  const recipient = process.env.ADMIN_NOTIFICATION_EMAIL;
  if (!recipient || !process.env.EMAIL_USER || !process.env.EMAIL_PASS) return;
  transporter.sendMail({from:process.env.EMAIL_USER,to:recipient,
    subject:"طالب متفوق - دكتور مستقبلي",
    text:`الطالب: ${name}\nرقم الطالب: ${phone}\nالامتحان: ${exam}\nالنتيجة: ${score}/${totalPoints} (${Math.round(score / totalPoints * 100)}%)`
  }).catch(err => console.error("High-score notification failed:",err.message));
}

// 3. تحديث النقاط وحساب الألقاب وإرسال إيميل عند الوصول لـ 1000 نقطة (أعلى لقب في getRankTitle)
app.post("/api/update-points", requireStudentAuth, pointsLimiter, (req, res) => {
  const phone = normalizeText(req.body.phone);
  let addedPoints = Number(req.body.addedPoints);

  if (!phone || !isValidPhone(phone) || phone !== req.studentPhone) {
    return res
      .status(400)
      .json({ success: false, message: "جلسة الطالب غير صالحة" });
  }

  return res.status(410).json({
    success: false,
    code: "POINTS_ROUTE_RETIRED",
    message: "يتم احتساب النقاط من نتيجة الامتحان على الخادم فقط.",
  });

  // حماية: لا نسمح بإرسال أي رقم عشوائي (سالب أو ضخم) من الفرونت إند
  // الحد الأقصى المسموح به لكل سؤال هو 10 نقاط (يتوافق مع أعلى قيمة نقاط للسؤال الواحد)
  if (!Number.isFinite(addedPoints) || addedPoints <= 0 || addedPoints > 10) {
    return res
      .status(400)
      .json({ success: false, message: "قيمة نقاط غير صالحة" });
  }
  addedPoints = Math.round(addedPoints);

  db.get(`SELECT * FROM users WHERE phone = ?`, [phone], (err, user) => {
    if (err || !user) {
      return res
        .status(404)
        .json({ success: false, message: "الطالب غير موجود" });
    }

    const oldPoints = user.points || 10;
    const newPoints = oldPoints + addedPoints;

    db.run(
      `UPDATE users SET points = ? WHERE phone = ?`,
      [newPoints, phone],
      (updateErr) => {
        if (updateErr) {
          return res
            .status(500)
            .json({ success: false, message: "خطأ في تحديث النقاط" });
        }

        let rank = "طالب عادي";
        if (newPoints >= 500) {
 rank ="دكتور مستقبلي";

          const mailOptions = {
            from: "dr.mostaqbaly@gmail.com",
            to: "dr.mostaqbaly@gmail.com",
 subject:` مبروك يا دكتور! طالب جديد وصل لقب"دكتور مستقبلي"`,
 text:`البطل / ${user.name}\nرقم الهاتف: ${user.phone}\nوصل إلى ${newPoints} نقطة وحصل رسمياً على لقب"دكتور مستقبلي"!`,
          };

          transporter.sendMail(mailOptions, (mailErr) => {
            if (mailErr) console.log("خطأ في إرسال الإيميل:", mailErr);
            else console.log("تم إرسال إيميل اللقب بنجاح!");
          });
        } else if (newPoints >= 200) {
 rank ="طالب عبقري";
        } else if (newPoints >= 100) {
 rank ="طالب مميز";
        } else if (newPoints >= 50) {
 rank ="طالب متفوق";
        }

        // التحقق من الشهادات وإصدارها تلقائياً عند الوصول للنقاط التالية
        checkAndIssueCertificates(phone, user, newPoints);

        res.status(200).json({
          success: true,
          newPoints: newPoints,
          rank: rank,
          message: `مبروك! حصلت على نقاط جديدة. لقبك الحالي: ${rank}`,
        });
      },
    );
  });
});

// دالة إصدار الشهادات تلقائياً عند الوصول للنقاط التالية: 100 - 300 - 600 - 1000
function checkAndIssueCertificates(phone, user, newPoints) {
  const milestones = [
 { points: 100, title:"طالب مجتهد" },
 { points: 300, title:"طالب متميز" },
 { points: 600, title:"طالب متفوق" },
 { points: 1000, title:"دكتور مستقبلي" },
  ];

  milestones.forEach((m) => {
    if (newPoints >= m.points) {
      // التحقق من عدم وجود شهادة مسبقة لهذا المستوى (منع إنشاء الشهادة مرتين)
      db.get(
        `SELECT id FROM certificates WHERE phone = ? AND rank_title = ?`,
        [phone, m.title],
        (cerr, existing) => {
          if (!existing) {
            // إنشاء رقم شهادة فريد
            const certNumber =
              "DM-" + Date.now() + "-" + Math.floor(Math.random() * 1000);
            db.run(
              `INSERT INTO certificates (phone, name, points, rank_title, cert_number) VALUES (?, ?, ?, ?, ?) ON CONFLICT (phone, rank_title) DO NOTHING`,
              [phone, user.name, newPoints, m.title, certNumber],
              function (ierr) {
                if (!ierr && this.changes > 0) {
                  console.log(
`تم إصدار شهادة"${m.title}" للطالب ${user.name}`,
                  );
                  // إرسال الشهادة إلى البريد الإلكتروني
                  sendCertificateEmail(
                    user.email,
                    user.name,
                    certNumber,
                    newPoints,
                    m.title,
                  );
                }
              },
            );
          }
        },
      );
    }
  });
}

// دالة إرسال الشهادة إلى البريد الإلكتروني
function sendCertificateEmail(toEmail, name, certNumber, points, title) {
  if (!toEmail) return;
  const mailOptions = {
    from: "dr.mostaqbaly@gmail.com",
    to: toEmail,
 subject:` مبروك يا دكتور ${name}! حصلت على شهادة"${title}"`,
    html: `
      <div style="font-family: 'Segoe UI', Tahoma, sans-serif; direction: rtl; text-align: center; background: #f8fafc; padding: 30px;">
        <div style="max-width: 500px; margin: 0 auto; background: #fff; border-radius: 16px; padding: 30px; border-top: 5px solid #f59e0b;">
 <h2 style="color: #2563eb; margin-top: 0;"> مبروك يا دكتور ${name}!</h2>
          <p style="font-size: 16px; color: #333;">حصلت على شهادة <strong>"${title}"</strong> بإجمالي ${points} نقطة.</p>
          <p style="font-size: 14px; color: #64748b;">رقم الشهادة: ${certNumber}</p>
 <p style="font-size: 13px; color: #64748b;">استمر في التقدم والوصول لأعلى الألقاب! </p>
        </div>
      </div>`,
  };

  transporter.sendMail(mailOptions, (mailErr) => {
    if (mailErr) console.log("خطأ في إرسال إيميل الشهادة:", mailErr);
    else console.log(`تم إرسال شهادة "${title}" إلى بريد ${name} بنجاح!`);
  });
}

// 3. مسار جلب لوحة الصدارة (Leaderboard API)
app.get("/api/leaderboard", (req, res) => {
  const query = `SELECT name, points, branch, public_id AS "publicId" FROM users ORDER BY points DESC LIMIT 10`;
  db.all(query, [], (err, rows) => {
    if (err) {
      return res
        .status(500)
        .json({ success: false, message: "خطأ في تحميل لوحة الصدارة" });
    }
    res.status(200).json({ success: true, leaderboard: rows });
  });
});

// ========================================
// ترتيب أوقات المذاكرة (منفصل تمامًا عن النقاط) — يومي / أسبوعي / شهري
// ========================================
app.get("/api/study/leaderboard", (req, res) => {
  const range = String(req.query.range || "daily").toLowerCase();
  const now = new Date();
  const since = new Date(now);
  if (range === "weekly") since.setDate(since.getDate() - 7);
  else if (range === "monthly") since.setDate(since.getDate() - 30);
  else since.setHours(0, 0, 0, 0); // يومي = من بداية اليوم

  db.all(
    `SELECT MAX(name) AS name, SUM(minutes) AS minutes
       FROM study_sessions
      WHERE created_at >= ?
      GROUP BY phone
      ORDER BY minutes DESC
      LIMIT 10`,
    [since],
    (err, rows) => {
      if (err) {
        return res.status(500).json({ success: false, message: "خطأ في تحميل ترتيب أوقات المذاكرة" });
      }
      res.status(200).json({ success: true, range, leaderboard: rows || [] });
    },
  );
});

// جلسة المذاكرة النشطة تُقاس من وقت الخادم، ولا نعتمد على دقائق يرسلها المتصفح.
function getActiveStudyElapsed(row) {
  const stored = Math.max(0, Number(row?.accumulated_seconds || 0));
  if (row?.status === "running" && row.started_at) {
    return stored + Math.max(0, Math.floor((Date.now() - new Date(row.started_at).getTime()) / 1000));
  }
  return stored;
}

app.post("/api/study/start", requireStudentAuth, pointsLimiter, (req, res) => {
  const goalMinutes = Math.min(12 * 60, Math.max(5, Math.round(Number(req.body?.goalMinutes) || 60)));
  db.get(`SELECT name, branch, disabled FROM users WHERE phone = ?`, [req.studentPhone], (userErr, user) => {
    if (userErr || !user || user.disabled) return res.status(401).json({ success: false, message: "حساب الطالب غير صالح" });
    db.get(`SELECT * FROM active_study_sessions WHERE phone = ?`, [req.studentPhone], (err, row) => {
      if (err) return res.status(500).json({ success: false, message: "تعذر بدء جلسة المذاكرة" });
      if (row?.status === "running") {
        return res.json({ success: true, running: true, elapsedSeconds: getActiveStudyElapsed(row), goalMinutes: row.goal_minutes });
      }
      if (row) {
        return db.run(`UPDATE active_study_sessions SET goal_minutes = ?, started_at = NOW(), status = 'running', updated_at = NOW() WHERE phone = ?`, [goalMinutes, req.studentPhone], (updateErr) => {
          if (updateErr) return res.status(500).json({ success: false, message: "تعذر استكمال جلسة المذاكرة" });
          res.json({ success: true, running: true, elapsedSeconds: Number(row.accumulated_seconds || 0), goalMinutes });
        });
      }
      db.run(`INSERT INTO active_study_sessions (phone, goal_minutes, accumulated_seconds, started_at, status) VALUES (?, ?, 0, NOW(), 'running')
              ON CONFLICT (phone) DO UPDATE SET goal_minutes = EXCLUDED.goal_minutes, accumulated_seconds = 0, started_at = NOW(), status = 'running', updated_at = NOW()`, [req.studentPhone, goalMinutes], (insertErr) => {
        if (insertErr) return res.status(500).json({ success: false, message: "تعذر بدء جلسة المذاكرة" });
        res.json({ success: true, running: true, elapsedSeconds: 0, goalMinutes });
      });
    });
  });
});

app.post("/api/study/pause", requireStudentAuth, pointsLimiter, (req, res) => {
  db.get(`SELECT * FROM active_study_sessions WHERE phone = ?`, [req.studentPhone], (err, row) => {
    if (err || !row) return res.status(404).json({ success: false, message: "لا توجد جلسة مذاكرة نشطة" });
    let elapsedSeconds = getActiveStudyElapsed(row);
    // العميل يقدر يقلل الوقت فقط (نهاية جولة التركيز)، مش يزوّده.
    const capSeconds = Number(req.body?.capSeconds);
    if (Number.isFinite(capSeconds) && capSeconds >= 0) elapsedSeconds = Math.min(elapsedSeconds, Math.floor(capSeconds));
    db.run(`UPDATE active_study_sessions SET accumulated_seconds = ?, started_at = NULL, status = 'paused', updated_at = NOW() WHERE phone = ?`, [elapsedSeconds, req.studentPhone], (updateErr) => {
      if (updateErr) return res.status(500).json({ success: false, message: "تعذر إيقاف الجلسة مؤقتًا" });
      res.json({ success: true, elapsedSeconds });
    });
  });
});

// إنهاء الجلسة: الدقائق المحفوظة محسوبة من وقت الخادم فقط.
app.post("/api/study/session", requireStudentAuth, pointsLimiter, (req, res) => {
  db.get(`SELECT * FROM active_study_sessions WHERE phone = ?`, [req.studentPhone], (sessionErr, session) => {
    if (sessionErr || !session) return res.status(400).json({ success: false, message: "لا توجد جلسة مذاكرة للحفظ" });
    const seconds = getActiveStudyElapsed(session);
    const minutes = Math.floor(seconds / 60);
    if (minutes < 1) return res.status(400).json({ success: false, message: "كمّل دقيقة واحدة على الأقل قبل الحفظ" });
    db.get(`SELECT name, branch, disabled FROM users WHERE phone = ?`, [req.studentPhone], (userErr, user) => {
      if (userErr || !user || user.disabled) return res.status(401).json({ success: false, message: "حساب الطالب غير صالح" });
      db.run(`INSERT INTO study_sessions (phone, name, minutes, goal_minutes, branch) VALUES (?, ?, ?, ?, ?)`, [req.studentPhone, user.name || "طالب", minutes, Number(session.goal_minutes || 0), user.branch || "عام"], (insertErr) => {
        if (insertErr) return res.status(500).json({ success: false, message: "تعذر حفظ جلسة المذاكرة" });
        db.run(`DELETE FROM active_study_sessions WHERE phone = ?`, [req.studentPhone], (deleteErr) => {
          if (deleteErr) return res.status(500).json({ success: false, message: "تم حفظ الجلسة لكن تعذر إنهاء حالتها" });
 res.json({ success: true, minutes, message:"تم تسجيل وقت المذاكرة" });
        });
      });
    });
  });
});

// إحصائيات مذاكرة الطالب الحالي (مجموع دقايق النهارده)
app.get("/api/study/stats", requireStudentAuth, (req, res) => {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  db.get(
    `SELECT COALESCE(SUM(minutes), 0) AS "todayMinutes" FROM study_sessions WHERE phone = ? AND created_at >= ?`,
    [req.studentPhone, start],
    (err, row) => {
      if (err) {
        return res.status(500).json({ success: false, message: "خطأ في تحميل إحصائيات المذاكرة" });
      }
      res.status(200).json({ success: true, todayMinutes: Number(row?.todayMinutes || 0) });
    },
  );
});

// XP والشارات للطالب الحالي
app.get("/api/gamification", requireStudentAuth, (req, res) => {
  const phone = req.studentPhone;
  pgGet(`SELECT * FROM gamification WHERE phone = ?`, [phone])
    .then((row) =>
      pgAll(`SELECT badge, earned_at FROM student_badges WHERE phone = ? ORDER BY earned_at ASC`, [phone]).then((badges) => {
        res.status(200).json({
          success: true,
          xp: Number((row && row.xp) || 0),
          bestCombo: Number((row && row.best_combo) || 0),
          totalCorrect: Number((row && row.total_correct) || 0),
          totalAnswered: Number((row && row.total_answered) || 0),
          badges: (badges || []).map((b) => ({ key: b.badge, earnedAt: b.earned_at })),
        });
      }),
    )
    .catch(() => res.status(500).json({ success: false, message: "تعذر تحميل بيانات الإنجاز" }));
});

// 4. جلب بيانات الملف الشخصي
app.get("/api/profile", requireStudentAuth, async (req, res) => {
  const phone = req.studentPhone;
  // الحسابات القديمة اللي اتسجلت قبل المعرّف العام بتاخد معرّفها أول مرة تفتح الملف.
  try {
    await ensurePublicId(phone);
  } catch (err) {
    console.log("تعذر تجهيز المعرّف العام:", err && err.message);
  }
  db.get(`SELECT * FROM users WHERE phone = ?`, [phone], (err, user) => {
    if (err || !user) {
      return res
        .status(404)
        .json({ success: false, message: "الطالب غير موجود" });
    }
    if (user.disabled) {
      return res.status(403).json({ success: false, message: "تم تعطيل هذا الحساب" });
    }

    // حساب اللقب من مصدر واحد
    const rankTitle = getRankTitle(user.points);

    // جلب عدد الشهادات والامتحانات المنجزة
    db.get(
      `SELECT COUNT(*) AS cnt,
              (SELECT COUNT(*) FROM exam_attempts WHERE phone = ?) AS "examsCompleted"
         FROM certificates WHERE phone = ?`,
      [phone, phone],
      (cerr, crow) => {
        db.all(`SELECT DISTINCT DATE(created_at) AS day FROM exam_attempts WHERE phone = ? ORDER BY day DESC LIMIT 366`, [phone], (serr, days) => {
          const dates = new Set((days || []).map(x => (x.day instanceof Date ? x.day.toISOString().slice(0,10) : String(x.day).slice(0,10))));
          const day = (offset) => { const d = new Date(); d.setUTCHours(0,0,0,0); d.setUTCDate(d.getUTCDate()-offset); return d.toISOString().slice(0,10); };
          let streak = 0;
          let offset = dates.has(day(0)) ? 0 : 1;
          while (dates.has(day(offset))) { streak++; offset++; }
          res.status(200).json({
          success: true,
          user: {
            name: user.name,
            email: user.email,
            phone: user.phone,
            points: user.points,
            branch: user.branch,
            publicId: user.public_id || "",
            avatarUrl: avatarUrlFor("student", user.public_id, user.avatar_path, user.avatar_updated_at),
            avatarVersion: avatarVersionOf(user.avatar_updated_at),
            rankTitle: rankTitle,
            certificatesCount: crow ? crow.cnt : 0,
            examsCompleted: crow ? (crow.examsCompleted ?? crow.examscompleted ?? 0) : 0,
            streak,
          },
        });
        });
      },
    );
  });
});

// ============================================================
// البروفايل: اسم الطالب + صورته الشخصية (وكذلك بروفايل الأدمن)
// الصورة بتتخزن في نفس تخزين المذكرات (Supabase Storage) تحت avatars/،
// وبتتقدّم من السيرفر على /api/profile/avatar بدل رابط موقّت بيخلص.
// ============================================================
const PROFILE_NAME_MAX = 40;
const AVATAR_MAX_BYTES = 2 * 1024 * 1024; // ٢ ميجا

// اسم العرض: من غير حروف تحكم، المسافات مضغوطة، ومفيش HTML.
function normalizeProfileName(value) {
  const raw = String(value ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!raw) return { error: "الاسم فاضي" };
  if (/[<>{}]/.test(raw)) return { error: "الاسم فيه رموز غير مسموحة" };
  if (raw.length < 2) return { error: "الاسم قصير — حرفين على الأقل" };
  if (raw.length > PROFILE_NAME_MAX) return { error: `الاسم أطول من ${PROFILE_NAME_MAX} حرف` };
  return { name: raw };
}

// رفع الصورة: ملف واحد، ٢ ميجا كحد أقصى، PNG أو JPG بس.
const avatarUpload = multer({
  dest: runtimeUploadDir,
  limits: { fileSize: AVATAR_MAX_BYTES, files: 1 },
  fileFilter: (req, file, callback) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    const mime = String(file.mimetype || "").toLowerCase();
    const extOk = ext === ".png" || ext === ".jpg" || ext === ".jpeg";
    const mimeOk = mime === "image/png" || mime === "image/jpeg" || mime === "image/jpg";
    if (!extOk || !mimeOk) {
      const error = new Error("الصورة لازم تكون PNG أو JPG");
      error.code = "INVALID_AVATAR_TYPE";
      return callback(error);
    }
    return callback(null, true);
  },
});

// ملف امتداده صورة لكن محتواه مش صورة (بايتات البداية) = مرفوض.
function isRealImageFile(localPath) {
  try {
    const fd = fs.openSync(localPath, "r");
    const head = Buffer.alloc(8);
    fs.readSync(fd, head, 0, 8, 0);
    fs.closeSync(fd);
    const isPng = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
    const isJpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    return isPng || isJpeg;
  } catch (error) {
    return false;
  }
}

function handleAvatarUpload(req, res, next) {
  avatarUpload.single("avatar")(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ success: false, message: "حجم الصورة أكبر من 2 ميجا" });
    }
    if (err.code === "INVALID_AVATAR_TYPE") {
      return res.status(415).json({ success: false, message: "الصورة لازم تكون PNG أو JPG" });
    }
    return res.status(400).json({ success: false, message: "تعذر رفع الصورة، حاول تاني" });
  });
}

async function storeAvatarFile(file) {
  if (!file) return "";
  if (!isRealImageFile(file.path)) {
    await fs.promises.unlink(file.path).catch(() => {});
    const error = new Error("الملف مش صورة صالحة");
    error.code = "INVALID_AVATAR_TYPE";
    throw error;
  }
  const ext = /\.png$/i.test(file.originalname || "") ? ".png" : ".jpg";
  try {
    return await uploadLocalFileToStorage(file.path, `avatar${ext}`, {
      folder: "avatars",
      fallbackDir: runtimeUploadDir,
    });
  } finally {
    await fs.promises.unlink(file.path).catch(() => {});
  }
}

async function readStoredAvatar(storedPath) {
  if (String(storedPath || "").startsWith("local:")) {
    const name = path.basename(String(storedPath).slice("local:".length));
    return fs.promises.readFile(path.join(runtimeUploadDir, name));
  }
  return downloadStoredFile(storedPath);
}

function avatarContentType(storedPath) {
  return /\.png$/i.test(String(storedPath || "")) ? "image/png" : "image/jpeg";
}

function avatarVersionOf(updatedAt) {
  const time = updatedAt ? new Date(updatedAt).getTime() : 0;
  return Number.isFinite(time) && time > 0 ? String(time) : "";
}

// رابط الصورة لازم يشتغل من غير هيدرز (وسم <img> مابيبعتش توكن)،
// فنوقّعه بـ HMAC زي صور إجابات الطلاب: رابط غير قابل للتخمين وثابت لنفس الصورة.
function avatarUrlSecret() {
  return (
    normalizeText(process.env.AVATAR_URL_SECRET) ||
    normalizeText(process.env.ANSWER_IMAGE_SECRET) ||
    normalizeText(process.env.ADMIN_PASSWORD) ||
    "mostaqbaly-avatars"
  );
}

function avatarUrlToken(kind, ref, version) {
  return crypto
    .createHmac("sha256", avatarUrlSecret())
    .update(`${kind}:${ref}:${version}`)
    .digest("hex")
    .slice(0, 32);
}

function checkAvatarUrlToken(kind, ref, version, token) {
  const given = String(token || "");
  const expected = avatarUrlToken(kind, ref, version);
  if (!given || given.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

// رابط الصورة على نفس الموقع (مش رابط Supabase موقّت) عشان يفضل شغال بعد ساعة.
function avatarUrlFor(kind, ref, avatarPath, updatedAt) {
  if (!avatarPath) return "";
  const version = avatarVersionOf(updatedAt) || "0";
  const token = avatarUrlToken(kind, ref, version);
  if (kind === "admin") {
    return `/api/admin/profile/avatar?v=${version}&t=${token}`;
  }
  if (!ref) return "";
  return `/api/profile/avatar?u=${encodeURIComponent(ref)}&v=${version}&t=${token}`;
}

// صاحب الجلسة من الهيدر (للطلبات البرمجية اللي بتـبعت التوكن).
async function studentPhoneFromRequest(req) {
  const token = req.headers["x-student-token"] || String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return "";
  const session = await pgGet(`SELECT phone, expires_at FROM sessions WHERE token = ? AND kind = 'student'`, [token]).catch(() => null);
  if (!session || new Date(session.expires_at).getTime() < Date.now()) return "";
  return session.phone || "";
}

async function adminSessionValid(req) {
  const token = req.headers["x-admin-token"];
  if (!token) return false;
  const session = await pgGet(`SELECT expires_at FROM sessions WHERE token = ? AND kind = 'admin'`, [token]).catch(() => null);
  return Boolean(session && new Date(session.expires_at).getTime() >= Date.now());
}

function wantsAvatarRemoval(body) {
  const value = String((body && body.removeAvatar) || "").toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

// تعديل اسم/صورة الطالب الحالي
app.post("/api/profile", requireStudentAuth, handleAvatarUpload, async (req, res) => {
  const phone = req.studentPhone;
  const removeAvatar = wantsAvatarRemoval(req.body);
  const rawName = req.body && typeof req.body.name === "string" ? req.body.name : "";
  const hasName = rawName.trim() !== "";
  let newName = "";
  if (hasName) {
    const parsed = normalizeProfileName(rawName);
    if (parsed.error) return res.status(400).json({ success: false, message: parsed.error });
    newName = parsed.name;
  }
  if (!newName && !req.file && !removeAvatar) {
    return res.status(400).json({ success: false, message: "مفيش حاجة تتغير" });
  }
  try {
    const user = await pgGet(`SELECT phone, name, public_id, avatar_path, avatar_updated_at FROM users WHERE phone = ?`, [phone]);
    if (!user) return res.status(404).json({ success: false, message: "الطالب غير موجود" });
    let publicId = user.public_id || "";
    if (!publicId) {
      publicId = await ensurePublicId(phone, user.name).catch(() => "");
    }
    let avatarPath = user.avatar_path || "";
    let avatarUpdated = user.avatar_updated_at || null;
    if (req.file) {
      avatarPath = await storeAvatarFile(req.file);
      avatarUpdated = new Date();
    } else if (removeAvatar) {
      avatarPath = "";
      avatarUpdated = new Date();
    }
    const finalName = newName || user.name;
    await pgRun(`UPDATE users SET name = ?, avatar_path = ?, avatar_updated_at = ? WHERE phone = ?`, [
      finalName,
      avatarPath,
      avatarUpdated,
      phone,
    ]);
    return res.status(200).json({
      success: true,
      user: {
        name: finalName,
        avatarUrl: avatarUrlFor("student", publicId, avatarPath, avatarUpdated),
        avatarVersion: avatarVersionOf(avatarUpdated),
      },
    });
  } catch (error) {
    if (error && error.code === "INVALID_AVATAR_TYPE") {
      return res.status(415).json({ success: false, message: "الملف مش صورة صالحة (PNG أو JPG)" });
    }
    console.log("تعذر تحديث البروفايل:", error && error.message);
    return res.status(500).json({ success: false, message: "تعذر حفظ التعديلات، حاول تاني" });
  }
});

// صورة الطالب: رابط موقّع (يشتغل من <img> من غير هيدرز) أو جلسة الطالب نفسها.
app.get("/api/profile/avatar", async (req, res) => {
  try {
    const version = String(req.query.v || "0");
    const ref = String(req.query.u || "");
    const signed = Boolean(ref) && checkAvatarUrlToken("student", ref, version, req.query.t);
    let user = null;
    if (signed) {
      user = await pgGet(`SELECT avatar_path FROM users WHERE public_id = ? LIMIT 1`, [ref]);
    } else {
      const phone = await studentPhoneFromRequest(req);
      if (!phone) return res.status(401).end();
      user = await pgGet(`SELECT avatar_path FROM users WHERE phone = ?`, [phone]);
    }
    if (!user || !user.avatar_path) return res.status(404).end();
    const buffer = await readStoredAvatar(user.avatar_path);
    res.set("Content-Type", avatarContentType(user.avatar_path));
    res.set("Cache-Control", "private, max-age=300");
    return res.send(buffer);
  } catch (error) {
    return res.status(404).end();
  }
});

// ---------- بروفايل الأدمن: نفس الحاجة من لوحة الإدارة ----------
const ADMIN_DEFAULT_NAME = "دكتور مستقبلي";

async function getAdminProfileRow() {
  const row = await pgGet(`SELECT name, avatar_path, avatar_updated_at FROM admin_profile WHERE id = 1`);
  return {
    name: (row && row.name) || "",
    avatarPath: (row && row.avatar_path) || "",
    avatarUpdatedAt: (row && row.avatar_updated_at) || null,
  };
}

app.get("/api/admin/profile", requireAdmin, async (req, res) => {
  try {
    const profile = await getAdminProfileRow();
    return res.status(200).json({
      success: true,
      profile: {
        name: profile.name || ADMIN_DEFAULT_NAME,
        avatarUrl: avatarUrlFor("admin", "admin", profile.avatarPath, profile.avatarUpdatedAt),
        avatarVersion: avatarVersionOf(profile.avatarUpdatedAt),
      },
    });
  } catch (error) {
    console.log("تعذر تحميل بروفايل الأدمن:", error && error.message);
    return res.status(500).json({ success: false, message: "تعذر تحميل بروفايل الأدمن" });
  }
});

app.post("/api/admin/profile", requireAdmin, handleAvatarUpload, async (req, res) => {
  const removeAvatar = wantsAvatarRemoval(req.body);
  const rawName = req.body && typeof req.body.name === "string" ? req.body.name : "";
  const hasName = rawName.trim() !== "";
  let newName = "";
  if (hasName) {
    const parsed = normalizeProfileName(rawName);
    if (parsed.error) return res.status(400).json({ success: false, message: parsed.error });
    newName = parsed.name;
  }
  if (!newName && !req.file && !removeAvatar) {
    return res.status(400).json({ success: false, message: "مفيش حاجة تتغير" });
  }
  try {
    const current = await getAdminProfileRow();
    let avatarPath = current.avatarPath;
    let avatarUpdated = current.avatarUpdatedAt;
    if (req.file) {
      avatarPath = await storeAvatarFile(req.file);
      avatarUpdated = new Date();
    } else if (removeAvatar) {
      avatarPath = "";
      avatarUpdated = new Date();
    }
    const finalName = newName || current.name || ADMIN_DEFAULT_NAME;
    await pgRun(
      `INSERT INTO admin_profile (id, name, avatar_path, avatar_updated_at, updated_at)
       VALUES (1, ?, ?, ?, NOW())
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         avatar_path = EXCLUDED.avatar_path,
         avatar_updated_at = EXCLUDED.avatar_updated_at,
         updated_at = NOW()`,
      [finalName, avatarPath, avatarUpdated],
    );
    return res.status(200).json({
      success: true,
      profile: {
        name: finalName,
        avatarUrl: avatarUrlFor("admin", "admin", avatarPath, avatarUpdated),
        avatarVersion: avatarVersionOf(avatarUpdated),
      },
    });
  } catch (error) {
    if (error && error.code === "INVALID_AVATAR_TYPE") {
      return res.status(415).json({ success: false, message: "الملف مش صورة صالحة (PNG أو JPG)" });
    }
    console.log("تعذر تحديث بروفايل الأدمن:", error && error.message);
    return res.status(500).json({ success: false, message: "تعذر حفظ التعديلات، حاول تاني" });
  }
});

// صورة الأدمن: رابط موقّع أو جلسة أدمن.
app.get("/api/admin/profile/avatar", async (req, res) => {
  try {
    const version = String(req.query.v || "0");
    const signed = checkAvatarUrlToken("admin", "admin", version, req.query.t);
    if (!signed && !(await adminSessionValid(req))) return res.status(401).end();
    const profile = await getAdminProfileRow();
    if (!profile.avatarPath) return res.status(404).end();
    const buffer = await readStoredAvatar(profile.avatarPath);
    res.set("Content-Type", avatarContentType(profile.avatarPath));
    res.set("Cache-Control", "private, max-age=300");
    return res.send(buffer);
  } catch (error) {
    return res.status(404).end();
  }
});

function getUserBranchFromRequest(req) {
  return normalizeBranch(req.query.branch || req.body?.branch || "عام");
}

// يحدد نظام المحتوى (عام/أزهر) المطلوب عرضه.
// الأولوية دائماً لاختيار الطالب الظاهر في واجهة الموقع (زر "اختر نظامك")
// وليس لفرع الحساب المسجل به، لأن الموقع يسمح للطالب بتصفح أي نظام.
// كما أنه يسمح للزائر غير المسجل بتصفح المحتوى العام بدون تسجيل دخول إجباري.
// المحتوى العام (الامتحانات/المواد) للموقع كله. بنحدد الفرع من اختيار الواجهة فقط،
// ومش بنثق في أي رقم هاتف يبعته العميل عشان محدش يقرأ بيانات حساب غيره.
function requireStudentSession(req, res, next) {
  const requestedBranch = getUserBranchFromRequest(req);
  const token =
    req.headers["x-student-token"] ||
    String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const fallback = () => {
    req.userBranch = requestedBranch || "عام";
    next();
  };
  if (!token) return fallback();
  db.get(
    `SELECT s.phone, u.branch AS user_branch, u.disabled AS user_disabled
       FROM sessions s
       LEFT JOIN users u ON u.phone = s.phone
      WHERE s.token = ? AND s.kind = 'student'`,
    [token],
    (err, session) => {
      if (err || !session || Number(session.user_disabled) === 1) return fallback();
      // النظام المختار في الواجهة له الأولوية، وإلا نستخدم فرع الحساب
      req.userBranch = req.query.branch || req.body?.branch
        ? requestedBranch
        : normalizeBranch(session.user_branch) || "عام";
      next();
    },
  );
}

// 5. حفظ امتحان/درس جديد (للأدمن فقط)
// توحيد شكل أسئلة الامتحان: اختياري (٤ اختيارات وإجابة) أو مقالي (إجابة نموذجية).
function normalizeExamQuestions(list) {
  return (Array.isArray(list) ? list : [])
    .filter((q) => {
      if (!q || !String(q.q || "").trim()) return false;
      if (q.type === "essay") return Boolean(String(q.modelAnswer || "").trim());
      return Array.isArray(q.options) && q.options.filter((o) => String(o || "").trim()).length >= 2;
    })
    .map((q) => {
      const isEssay = q.type === "essay";
      const points = Number.isFinite(Number(q.points))
        ? Math.max(1, Math.min(10, Math.round(Number(q.points))))
        : isEssay
          ? 5
          : 2;
      const passage = q.passage ? String(q.passage).trim().slice(0, 2000) : "";
      if (isEssay) {
        return {
          type: "essay",
          q: String(q.q).trim(),
          passage,
          modelAnswer: String(q.modelAnswer).trim().slice(0, 3000),
          options: [],
          exp: q.exp ? String(q.exp).trim() : "",
          points,
        };
      }
      const options = q.options.map((o) => String(o).trim());
      return {
        type: "mcq",
        q: String(q.q).trim(),
        passage,
        options,
        correct: Number.isInteger(q.correct)
          ? Math.max(0, Math.min(Number(q.correct), options.length - 1))
          : 0,
        exp: q.exp ? String(q.exp).trim() : "",
        points,
      };
    });
}

app.post("/api/exams", requireAdmin, (req, res) => {
  const rawSubjectKey = normalizeText(req.body.subjectKey);
  const examBranch = normalizeBranch(req.body.branch);
  const subjectKey = normalizeSubjectKey(rawSubjectKey);
  const subjectGroup = getSubjectGroup(subjectKey, examBranch);
  const subjectName = getSubjectLabel(subjectKey, examBranch, req.body.subjectName);
  const { lessonTitle } = req.body;
  const cleanContent = normalizeExamQuestions(req.body.content);
  if (!lessonTitle || !cleanContent.length) {
    return res.status(400).json({ success: false, message: "بيانات الامتحان غير مكتملة" });
  }
  db.run(
    `INSERT INTO exams (subjectKey, subjectName, subjectGroup, lessonTitle, branch, content) VALUES (?, ?, ?, ?, ?, ?)`,
    [subjectKey, subjectName, subjectGroup, lessonTitle, examBranch, JSON.stringify(cleanContent)],
    function (err) {
      if (err) {
        return res
          .status(500)
          .json({ success: false, message: "خطأ في حفظ الامتحان" });
      }
      res.status(200).json({ success: true, id: this.lastID });
    },
  );
});

// الأسئلة اللي بتوصل للمتصفح: بدون الإجابة الصحيحة وبدون التوضيح.
// التصحيح بيتم على السيرفر بس (submit و check).
function publicExamQuestions(rawContent) {
  let parsed;
  try {
    parsed = JSON.parse(rawContent || "[]");
  } catch {
    parsed = [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.map((question) => ({
    q: question && question.q ? String(question.q) : "",
    type: question && question.type === "essay" ? "essay" : "mcq",
    passage: question && question.passage ? String(question.passage) : "",
    options: Array.isArray(question && question.options)
      ? question.options.map((option) => String(option))
      : [],
    points: Number.isFinite(Number(question && question.points))
      ? Math.max(1, Math.min(10, Math.round(Number(question.points))))
      : 2,
  }));
}

// 6. جلب الامتحانات (مع فلترة بالفرع)
app.get("/api/exams", requireStudentSession, (req, res) => {
  const userBranch = req.userBranch || getUserBranchFromRequest(req);
  db.all(
    `SELECT * FROM exams WHERE (branch = ? OR branch = 'مشترك') AND archived IS NOT TRUE ORDER BY created_at DESC`,
    [userBranch],
    (err, rows) => {
      if (err) {
        return res
          .status(500)
          .json({ success: false, message: "خطأ في جلب الامتحانات" });
      }
      const exams = rows.map((r) => ({
        id: r.id,
        subjectKey: normalizeSubjectKey(r.subjectKey),
        subjectName: getSubjectLabel(r.subjectKey, r.branch, r.subjectName),
        subjectGroup: r.subjectGroup || getSubjectGroup(r.subjectKey, r.branch),
        lessonTitle: r.lessonTitle,
        branch: r.branch,
        content: publicExamQuestions(r.content),
      }));
      res.status(200).json({ success: true, exams: exams });
    },
  );
});

function loadAssessmentExam(examId, callback) {
  db.get(
    `SELECT id, subjectKey, subjectName, lessonTitle, branch, content FROM exams WHERE id = ?`,
    [examId],
    (err, exam) => {
      if (err || !exam) return callback(err || new Error("missing"), null, []);
      let questions = [];
      try {
        questions = JSON.parse(exam.content || "[]");
      } catch (parseErr) {
        questions = [];
      }
      callback(null, exam, Array.isArray(questions) ? questions : []);
    },
  );
}

const EXAM_ESSAY_POINTS = 3;
function awardExamEssayPoints(examId, phone, questionIndex, score, maxScore, callback) {
  const pct = Number(maxScore) > 0 ? (Number(score) / Number(maxScore)) * 100 : 0;
  if (!(pct >= 60)) return callback({ pointsAwarded: 0, newPoints: null });
  // لو الامتحان اتسلّم خلاص، نقاطه اتحسبت عند التسليم — مفيش نقاط تانية.
  db.get(
    `SELECT id FROM exam_attempts WHERE exam_id = ? AND phone = ?`,
    [examId, phone],
    (attemptErr, attempt) => {
      if (attemptErr || attempt) return callback({ pointsAwarded: 0, newPoints: null });
      awardExamEssayNow(examId, phone, questionIndex, callback);
    },
  );
}

function awardExamEssayNow(examId, phone, questionIndex, callback) {
  db.get(
    `UPDATE exam_essay_progress SET points_awarded = TRUE
      WHERE exam_id = ? AND phone = ? AND question_index = ? AND COALESCE(points_awarded, FALSE) = FALSE
      RETURNING question_index`,
    [examId, phone, questionIndex],
    (markErr, marked) => {
      if (markErr || !marked) return callback({ pointsAwarded: 0, newPoints: null });
      db.get(
        `UPDATE users SET points = COALESCE(points, 0) + ? WHERE phone = ? RETURNING points`,
        [EXAM_ESSAY_POINTS, phone],
        (updateErr, updated) => {
          if (updateErr || !updated) return callback({ pointsAwarded: 0, newPoints: null });
          callback({ pointsAwarded: EXAM_ESSAY_POINTS, newPoints: Number(updated.points) });
        },
      );
    },
  );
}

function createNoteDraftFromContent(
  title,
  subjectName,
  branch,
  content,
  sourceType,
  sourceName,
) {
  const intro = content && content.trim() ? content.trim().slice(0, 2200) : "";
  const warning = intro
 ?"\n\n ملاحظة: تم إنشاء هذه المذكرة بناءً على المصدر المرفوع، مع الحفاظ على الدقة والالتزام بالمواد الموجودة فقط. إذا وجدت معلومة غير واضحة، راجع المصدر الأصلي قبل الاعتماد النهائي."
    : "";
  return {
    title,
    subjectName,
    branch,
    coverTitle: title,
    coverSubtitle: `مذكرة ${subjectName} • ${branch}`,
    objectives: [
      "فهم المحتوى الأساسي للمادة",
      "ترتيب الأفكار بطريقة مبسطة",
      "تسهيل المراجعة على الهاتف والطباعة",
    ],
    summary: `هذه مذكرة تم إنشاؤها من مصدر ${sourceType || "مرفوع"} باسم ${sourceName || "مصدر غير محدد"}.`,
    sections: [
      {
        title: "شرح مبسط",
        content: `استندت هذه المذكرة إلى المحتوى الموجود في المصدر المرفوع. تم ترتيب الأفكار بشكل واضح ومناسب للمراجعة السريعة. ${warning}`,
      },
      {
        title: "أمثلة تطبيقية",
        content:
          "راجع الأمثلة الأصلية الموجودة في المصدر لتأكيد الفهم، ثم حل الأسئلة بنفس الأسلوب.",
      },
      {
        title: "أهم النقاط",
        content:
          "ركز على الفكرة الأساسية أولًا ثم على التفاصيل الثانوية عند الحاجة.",
      },
      {
        title: "أسئلة مراجعة",
        content:
          "1) اذكر الفكرة الرئيسية.\n2) اشرح الفرق بين المفهومين.\n3) أعط مثالًا تطبيقيًا.",
      },
    ],
    sourceText: intro,
    warnings: intro
      ? []
      : ["لم يتم استخراج نص واضح من المصدر، تحتاج مراجعة يدوية."],
    isDraft: true,
    createdAt: new Date().toISOString(),
  };
}

async function generateNoteDraftWithAI(content, title, subjectName, branch) {
  const apiKey = normalizeText(process.env.AI_API_KEY || process.env.OPENAI_API_KEY);
  const aiBase = normalizeText(process.env.OPENAI_API_BASE || "https://api.openai.com/v1").replace(/\/$/, "");
  const aiUrl = normalizeText(process.env.AI_API_URL || (apiKey ? `${aiBase}/chat/completions` : ""));
  if (!apiKey || !aiUrl) return null;

  const payload = {
    model: process.env.AI_MODEL || "gpt-5-mini",
    messages: [
      {
        role: "system",
        content: "أنت محرر مذكرات تعليمية مصرية. أنشئ مسودة دقيقة ومنظمة من المصدر فقط، ولا تضف معلومات غير موجودة. أعد JSON صالحاً فقط بالمفاتيح: summary كنص، objectives كمصفوفة نصوص، sections كمصفوفة كائنات {title,content}، reviewQuestions كمصفوفة نصوص، warnings كمصفوفة نصوص. اجعل اللغة عربية واضحة ومناسبة للمراجعة.",
      },
      {
        role: "user",
        content: `العنوان: ${title}\nالمادة: ${subjectName}\nالفرع: ${branch}\n\nالمصدر:\n${content.slice(0, 20000)}`,
      },
    ],
    temperature: 0.2,
    max_completion_tokens: 1800,
  };

  try {
    const data = await callAICompletion(aiUrl, apiKey, payload);
    if (!data) return null;
    const raw = data.choices?.[0]?.message?.content || data.output_text || "";
    const cleaned = String(raw).replace(/```json|```/g, "").trim();
    const parsed = JSON.parse(cleaned);
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.sections)) return null;
    return {
      title,
      subjectName,
      branch,
      coverTitle: title,
      coverSubtitle: `مذكرة ${subjectName} • ${branch}`,
      summary: String(parsed.summary || "").trim(),
      objectives: Array.isArray(parsed.objectives) ? parsed.objectives.map(String).filter(Boolean).slice(0, 8) : [],
      sections: parsed.sections.map((section) => ({ title: String(section.title || "قسم"), content: String(section.content || "") })).filter((section) => section.content.trim()).slice(0, 12),
      reviewQuestions: Array.isArray(parsed.reviewQuestions) ? parsed.reviewQuestions.map(String).filter(Boolean).slice(0, 12) : [],
      warnings: Array.isArray(parsed.warnings) ? parsed.warnings.map(String).filter(Boolean).slice(0, 8) : [],
      aiGenerated: true,
    };
  } catch (error) {
    console.log("تعذر إنشاء مسودة المذكرة بالذكاء الاصطناعي:", error.message);
    return null;
  }
}

async function extractPdfTextWithOCR(filePath) {
  const tempPrefix = path.join(os.tmpdir(), `mostaqbaly-ocr-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`);
  const tempDir = path.dirname(tempPrefix);
  try {
    await execFileAsync("pdftoppm", ["-png", "-r", "160", filePath, tempPrefix], {
      timeout: 180000,
      maxBuffer: 1024 * 1024,
    });
    const prefixName = path.basename(tempPrefix);
    const imageFiles = (await fs.promises.readdir(tempDir))
      .filter((name) => name.startsWith(`${prefixName}-`) && name.endsWith(".png"))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const pages = [];
    for (const imageName of imageFiles) {
      const imagePath = path.join(tempDir, imageName);
      try {
        const { data } = await Tesseract.recognize(imagePath, "ara+eng");
        if (data?.text) pages.push(data.text);
      } finally {
        await fs.promises.unlink(imagePath).catch(() => {});
      }
    }
    return pages.join("\\n\\n");
  } catch (error) {
    console.log("تعذر تشغيل OCR للـPDF المصور:", error.message);
    return "";
  }
}

// استخراج النص من صورة باستخدام موديل ذكاء اصطناعي يدعم الصور (أسرع وأدق
// وأكثر ثباتاً على السيرفرات اللحظية "serverless" من Tesseract، وده أضمن حل
// طالما عندنا AI_API_KEY مضبوط أصلاً لباقي الميزات).
async function extractTextFromImageWithAI(filePath) {
  const apiKey = normalizeText(process.env.AI_API_KEY || process.env.OPENAI_API_KEY);
  const aiBase = normalizeText(process.env.OPENAI_API_BASE || "https://api.openai.com/v1").replace(/\/$/, "");
  const aiUrl = normalizeText(process.env.AI_API_URL || (apiKey ? `${aiBase}/chat/completions` : ""));
  if (!apiKey || !aiUrl) return null;

  try {
    const imageBuffer = await fs.promises.readFile(filePath);
    const base64Image = imageBuffer.toString("base64");
    const ext = path.extname(filePath).toLowerCase().replace(".", "") || "jpeg";
    const mimeType = ext === "jpg" ? "jpeg" : ext;

    const payload = {
      // موديل مخصص لقراءة الصور (Vision) - منفصل عن AI_MODEL العادي
      // النصي لأن مش كل الموديلات بتدعم صور
      model: process.env.AI_VISION_MODEL || "qwen/qwen3.6-27b",
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text:
                "أنت أداة نسخ نصوص (OCR) دقيقة، لست مساعداً يجيب على الأسئلة. " +
                "انسخ فقط كل نص مكتوب في الصورة بالضبط كما هو مكتوب، حرفاً بحرف، من أول سطر لآخر سطر في الصورة، بدون أي تلخيص أو حذف أو إعادة صياغة. " +
                "حافظ على ترقيم كل سؤال ورموز الاختيارات (أ ب ج د) كما هي بالضبط. " +
                "ممنوع منعاً باتاً اختراع أي نص غير موجود فعلياً في الصورة. لو جزء من الصورة غير واضح أو لا يمكن قراءته، اكتب [غير واضح] في مكانه ولا تخمّن. " +
                "لا تضف أي مقدمة أو تعليق أو ملخص، ابدأ مباشرة بنسخ النص.",
            },
            {
              type: "image_url",
              image_url: {
                url: `data:image/${mimeType};base64,${base64Image}`,
                detail: "high",
              },
            },
          ],
        },
      ],
      temperature: 0,
      max_tokens: 4000,
    };

    const data = await callAICompletion(aiUrl, apiKey, payload);
    if (!data) return null;
    const text = data.choices?.[0]?.message?.content || "";
    return normalizeText(text) ? text : null;
  } catch (err) {
    console.log("تعذر استخراج النص من الصورة بالذكاء الاصطناعي:", err.message);
    return null;
  }
}

// إصلاح ترتيب النص العربي المستخرج من ملفات PDF، واللي أحياناً بييجي معكوس
// أو مبعثر بسبب طريقة تخزين بعض ملفات الـ PDF للنص العربي (مشكلة معروفة في
// أغلب مكتبات قراءة PDF مع النصوص من اليمين لليسار). بنستخدم الذكاء
// الاصطناعي لإعادة بناء النص بترتيبه الصحيح بدل تخمين قواعد ثابتة قد
// تفشل مع حالات مختلفة.
async function repairArabicPdfText(rawText) {
  const apiKey = normalizeText(process.env.AI_API_KEY || process.env.OPENAI_API_KEY);
  const aiBase = normalizeText(process.env.OPENAI_API_BASE || "https://api.openai.com/v1").replace(/\/$/, "");
  const aiUrl = normalizeText(process.env.AI_API_URL || (apiKey ? `${aiBase}/chat/completions` : ""));
  // لو معندناش مفتاح ذكاء اصطناعي، رجّع النص الخام كما هو (أفضل من لا شيء)
  if (!apiKey || !aiUrl || !rawText || !rawText.trim()) return rawText;

  try {
    const payload = {
      model: process.env.AI_MODEL || "gpt-5-mini",
      messages: [
        {
          role: "user",
          content:
            "النص التالي مستخرج آلياً من ملف PDF عربي، وقد يكون ترتيب الحروف أو " +
            "الكلمات معكوساً أو مبعثراً بسبب مشكلة تقنية شائعة في استخراج النص " +
            "العربي من ملفات PDF. أعد بناء النص بالترتيب الصحيح والمقروء بالعربية " +
            "الفصحى دون تغيير المعنى أو حذف أي محتوى (حافظ على كل الأسئلة والاختيارات " +
            "والأرقام كما هي، فقط أصلح ترتيب القراءة). إذا كان النص سليماً بالفعل، " +
            "أعده كما هو دون أي تغيير. لا تضف أي مقدمة أو تعليق، أعد النص المُصلح فقط:\n\n" +
            rawText.slice(0, 12000),
        },
      ],
      temperature: 0,
      max_tokens: 4000,
    };
    const data = await callAICompletion(aiUrl, apiKey, payload);
    const fixed = data?.choices?.[0]?.message?.content;
    return fixed && fixed.trim() ? fixed : rawText;
  } catch (err) {
    console.log("تعذر إصلاح ترتيب نص PDF العربي:", err.message);
    return rawText;
  }
}

// فحص سريع: هل النص فيه عربي بشكل كافٍ يستاهل نمرّ عليه بخطوة الإصلاح؟
// (تجنباً لاستدعاء الذكاء الاصطناعي بلا داعٍ على ملفات إنجليزية بالكامل)
function looksLikeArabic(text) {
  const arabicChars = (text.match(/[\u0600-\u06FF]/g) || []).length;
  return arabicChars > 20;
}

async function extractTextFromFile(filePath, originalName) {
  const ext = path.extname(originalName || "").toLowerCase();
  if (ext === ".txt") {
    return fs.promises.readFile(filePath, "utf8");
  }
  if (ext === ".docx") {
    const result = await mammoth.extractRawText({ path: filePath });
    return result.value || "";
  }
  if (ext === ".pdf") {
    const data = await pdfParse(await fs.promises.readFile(filePath));
    const extractedText = data.text || "";
    if (!extractedText.trim()) return extractPdfTextWithOCR(filePath);
    // لو النص فيه عربي، نمرّ عليه بخطوة إصلاح الترتيب أولاً
    return looksLikeArabic(extractedText)
      ? repairArabicPdfText(extractedText)
      : extractedText;
  }
  if ([".png", ".jpg", ".jpeg", ".webp"].includes(ext)) {
    // المحاولة الأولى: قراءة الصورة بالذكاء الاصطناعي (أسرع وأثبت في السيرفرات اللحظية)
    const aiText = await extractTextFromImageWithAI(filePath);
    if (aiText && aiText.trim()) return aiText;
    // احتياطي: لو الذكاء الاصطناعي مش متاح أو فشل، نرجع لـ Tesseract التقليدية
    const { data } = await Tesseract.recognize(filePath, "ara+eng");
    return data?.text || "";
  }
  return "";
}

// Google Drive links only; never accept arbitrary schemes or hosts.
function validDriveLink(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" && ["drive.google.com", "docs.google.com"].includes(url.hostname) &&
      (url.hostname === "drive.google.com" ? /^\/(file\/d\/|open|uc|drive\/folders\/)/.test(url.pathname) : /^\/(document|spreadsheets|presentation)\/d\//.test(url.pathname));
  } catch (_) { return false; }
}
app.post("/api/admin/notes/drive", requireAdmin, (req, res) => {
  const { title, lessonTitle, fileUrl, ownerName } = req.body;
  if (!normalizeText(title) || !normalizeText(lessonTitle) || !validDriveLink(fileUrl))
    return res.status(400).json({ success: false, message: "أدخل عنوان المذكرة والدرس ورابط Google Drive صحيح" });
  const branch = normalizeBranch(req.body.branch);
  const subjectKey = normalizeSubjectKey(req.body.subjectKey);
  const subjectName = getSubjectLabel(subjectKey, branch, req.body.subjectName);
  const subjectGroup = getSubjectGroup(subjectKey, branch);
  db.run(`INSERT INTO notes (title, subjectKey, subjectName, subjectGroup, ownerName, size, fileUrl, branch) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [normalizeText(title), subjectKey, subjectName, subjectGroup, normalizeText(ownerName || "دكتور مستقبلي"), "الدرس: " + normalizeText(lessonTitle), fileUrl, branch],
    function (err) { if (err) return res.status(500).json({ success: false, message: "تعذر حفظ المذكرة" }); res.json({ success: true, id: this.lastID }); });
});

// Legacy direct note creation disabled: use validated Google Drive links only.
app.post("/api/notes", requireAdmin, (req, res) => {
  res.status(410).json({success:false,message:"تم إيقاف إضافة المذكرات القديمة. استخدم رابط Google Drive."});
});

// رفع مذكرة عادية ونشرها مباشرة بدون استخراج نص أو إنشاء مسودة بالذكاء الاصطناعي.
app.post(
  "/api/admin/notes/upload",
  requireAdmin,
  (req, res) => res.status(410).json({success:false,message:"رفع الملفات متوقف؛ استخدم روابط Google Drive"}),
  upload.single("noteFile"),
  async (req, res) => {
    try {
      const title = normalizeText(req.body.title || "");
      const ownerName = normalizeText(req.body.ownerName || "");
      const branch = normalizeBranch(req.body.branch);
      const subjectKey = normalizeSubjectKey(req.body.subjectKey);
      const subjectName = getSubjectLabel(subjectKey, branch, req.body.subjectName);
      const subjectGroup = getSubjectGroup(subjectKey, branch);

      if (!title) return res.status(400).json({ success: false, message: "عنوان المذكرة مطلوب" });
      if (!ownerName) return res.status(400).json({ success: false, message: "اسم صاحب المذكرة مطلوب" });
      if (!req.file) return res.status(400).json({ success: false, message: "اختر ملف المذكرة أولاً" });

      const storedPath = await uploadLocalFileToStorage(req.file.path, req.file.originalname);
      const size = normalizeText(req.body.size || `${(req.file.size / (1024 * 1024)).toFixed(2)} MB`);
      fs.unlink(req.file.path, () => {});

      db.run(
        `INSERT INTO notes (title, subjectKey, subjectName, subjectGroup, ownerName, size, fileUrl, branch, isDraft) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        [title, subjectKey, subjectName, subjectGroup, ownerName, size, storedPath, branch],
        function (err) {
          if (err) return res.status(500).json({ success: false, message: "تعذر حفظ المذكرة" });
          return res.status(201).json({ success: true, id: this.lastID, message: "تم رفع المذكرة ونشرها للطلاب" });
        },
      );
    } catch (error) {
      if (req.file?.path) fs.unlink(req.file.path, () => {});
      console.log("خطأ في رفع المذكرة:", error);
      return res.status(500).json({ success: false, message: "حدث خطأ أثناء رفع المذكرة" });
    }
  },
);

app.post(
  "/api/admin/notes/generate",
  requireAdmin,
  upload.array("sourceFiles", 10),
  async (req, res) => {
    try {
      const title = normalizeText(req.body.title || "مذكرة جديدة");
      const branch = normalizeBranch(req.body.branch);
      const subjectKey = normalizeSubjectKey(req.body.subjectKey);
      const subjectName = getSubjectLabel(
        subjectKey,
        branch,
        normalizeText(req.body.subjectName || "مادة غير محددة"),
      );
      const subjectGroup = getSubjectGroup(subjectKey, branch);
      const sourceType = normalizeText(req.body.sourceType || "مرفوع");
      const sourceName = normalizeText(
        req.body.sourceName ||
          (req.files && req.files[0]?.originalname) ||
          "مصدر غير محدد",
      );
      const ownerName = normalizeText(req.body.ownerName || "");

      if (!ownerName) {
        return res.status(400).json({ success: false, message: "اسم صاحب المذكرة مطلوب" });
      }

      if (!req.files || req.files.length === 0) {
        return res
          .status(400)
          .json({ success: false, message: "يرجى رفع ملف مصدر واحد على الأقل" });
      }

      // استخراج النص من كل الملفات المرفوعة بالتوازي (أسرع بكتير من التتابع،
      // ومهم عشان منتجاوزش الوقت المسموح للسيرفر لو رفع أكتر من ملف)
      const extractedParts = await Promise.all(
        req.files.map(async (file) => {
          try {
            return await extractTextFromFile(file.path, file.originalname);
          } catch (e) {
            console.log("تعذر استخراج نص من ملف:", file.originalname, e);
            return "";
          }
        }),
      );
      const combinedText = extractedParts.join("\n");
      const cleanedText = combinedText.replace(/\s+/g, " ").trim();

      if (!cleanedText) {
        req.files.forEach((f) => fs.unlink(f.path, () => {}));
        return res.status(400).json({
          success: false,
          message:
            "تعذر استخراج النص من الملفات المرفوعة، يرجى رفع ملفات واضحة أو نص مباشر",
        });
      }

      let draft = await generateNoteDraftWithAI(cleanedText, title, subjectName, branch);
      if (!draft) {
        draft = createNoteDraftFromContent(
          title,
          subjectName,
          branch,
          cleanedText,
          sourceType,
          sourceName,
        );
        draft.warnings = [
          ...(draft.warnings || []),
          "لم تتوفر خدمة الذكاء الاصطناعي وقت الإنشاء؛ تمت تهيئة مسودة من النص المستخرج وتحتاج مراجعة بشرية كاملة.",
        ];
      }
      draft.sourceText = cleanedText;
      draft.ownerName = ownerName;
      draft.aiGenerated = Boolean(draft.aiGenerated);

      // رفع أول ملف بشكل دائم على Supabase Storage كمرفق أساسي للمذكرة
      // (بدل التخزين المحلي اللي بيتمسح). لو المستخدم رفع أكتر من ملف، بيتم
      // دمج نص الكل في المسودة، لكن المرفق القابل للتنزيل هو أول ملف فقط
      // حاليًا حسب تصميم قاعدة البيانات الحالي.
      const primaryFile = req.files[0];
      const permanentFileUrl = await uploadLocalFileToStorage(
        primaryFile.path,
        primaryFile.originalname || sourceName,
      );
      req.files.forEach((f) => fs.unlink(f.path, () => {})); // مسح كل النسخ المؤقتة من السيرفر بعد الرفع

      const noteRecord = {
        title: draft.title,
        subjectKey: subjectKey || "custom",
        subjectName: draft.subjectName,
        subjectGroup,
        ownerName,
        size: req.body.size || "مستخرج تلقائياً",
        fileUrl: permanentFileUrl,
        branch: draft.branch,
        aiDraft: JSON.stringify(draft),
        isDraft: 1,
        created_at: new Date().toISOString(),
      };

      db.run(
        `INSERT INTO notes (title, subjectKey, subjectName, subjectGroup, ownerName, size, fileUrl, branch, aiDraft, isDraft) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          noteRecord.title,
          noteRecord.subjectKey,
          noteRecord.subjectName,
          noteRecord.subjectGroup,
          noteRecord.ownerName,
          noteRecord.size,
          noteRecord.fileUrl,
          noteRecord.branch,
          noteRecord.aiDraft,
          noteRecord.isDraft,
        ],
        function (err) {
          if (err) {
            return res
              .status(500)
              .json({ success: false, message: "تعذر حفظ المسودة" });
          }
          return res.status(200).json({
            success: true,
            draft: { ...noteRecord, id: this.lastID },
            aiGenerated: draft.aiGenerated,
        message: draft.aiGenerated
          ? "تم إنشاء مسودة بالذكاء الاصطناعي وانتظار المراجعة"
          : "تم استخراج النص وتهيئة مسودة للمراجعة اليدوية",
          });
        },
      );
    } catch (error) {
      console.log("خطأ في إنشاء المذكرة بالذكاء الاصطناعي:", error);
      return res
        .status(500)
        .json({ success: false, message: "حدث خطأ أثناء المعالجة" });
    }
  },
);

app.post("/api/admin/notes/approve", requireAdmin, (req, res) => {
  const { id, title, content, sourceText, warnings } = req.body;
  const ownerName = normalizeText(req.body.ownerName || "دكتور مستقبلي");
  const branch = normalizeBranch(req.body.branch);
  const subjectKey = normalizeSubjectKey(req.body.subjectKey || "custom");
  const subjectName = getSubjectLabel(subjectKey, branch, req.body.subjectName);
  const subjectGroup = getSubjectGroup(subjectKey, branch);
  if (!id) {
    return res
      .status(400)
      .json({ success: false, message: "معرف المذكرة مطلوب" });
  }
  const safeContent =
    typeof content === "string" ? content : JSON.stringify(content || {});
  db.run(
    `UPDATE notes SET title = ?, subjectName = ?, subjectKey = ?, subjectGroup = ?, ownerName = ?, branch = ?, aiDraft = ?, isDraft = 0 WHERE id = ?`,
    [title, subjectName, subjectKey, subjectGroup, ownerName, branch, safeContent, id],
    function (err) {
      if (err) {
        return res
          .status(500)
          .json({ success: false, message: "تعذر اعتماد المذكرة" });
      }
      if (this.changes === 0) {
        return res.status(404).json({ success: false, message: "المذكرة غير موجودة" });
      }
      return res
        .status(200)
        .json({ success: true, message: "تم اعتماد المذكرة ونشرها" });
    },
  );
});

// نشر مذكرة مولّدة من مولّد المذكرات داخل المنصة (PDF جاهز بصفحات صور)
// بيرفع الملف على تخزين المنصة وبيضيفه في قسم المذكرات منشور للطلاب مباشرة.
app.post("/api/admin/notes/memo", requireAdmin, upload.single("memoFile"), async (req, res) => {
  try {
    const title = normalizeText(req.body.title || "");
    const lessonTitle = normalizeText(req.body.lessonTitle || "");
    const ownerName = normalizeText(req.body.ownerName || "دكتور مستقبلي");
    const branch = normalizeBranch(req.body.branch);
    const subjectKey = normalizeSubjectKey(req.body.subjectKey);
    const subjectName = getSubjectLabel(subjectKey, branch, req.body.subjectName);
    const subjectGroup = getSubjectGroup(subjectKey, branch);
    if (!title) return res.status(400).json({ success: false, message: "عنوان المذكرة مطلوب" });
    if (!req.file) return res.status(400).json({ success: false, message: "ملف المذكرة مطلوب" });
    const buffer = fs.readFileSync(req.file.path);
    fs.unlink(req.file.path, () => {});
    if (buffer.length < 1024 || buffer.subarray(0, 4).toString("latin1") !== "%PDF") {
      return res.status(400).json({ success: false, message: "الملف مش PDF صالح" });
    }
    const storedPath = await uploadBufferToStorage(buffer, memoDownloadName(title));
    const size = `${(buffer.length / (1024 * 1024)).toFixed(2)} MB`;
    db.run(
      `INSERT INTO notes (title, subjectKey, subjectName, subjectGroup, ownerName, size, fileUrl, branch, isDraft) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [title, subjectKey, subjectName, subjectGroup, ownerName || "دكتور مستقبلي", size, storedPath, branch],
      function (err) {
        if (err) return res.status(500).json({ success: false, message: "تعذر حفظ المذكرة" });
        return res.status(201).json({
          success: true,
          id: this.lastID,
          message: "اتنشرت المذكرة في قسم المذكرات" + (lessonTitle ? " — الدرس: " + lessonTitle : ""),
        });
      },
    );
  } catch (error) {
    if (req.file && req.file.path) fs.unlink(req.file.path, () => {});
    console.log("خطأ في نشر مذكرة مولّدة:", error);
    return res.status(500).json({ success: false, message: "تعذر نشر المذكرة" });
  }
});

// ========================================
// استخراج أسئلة الامتحانات بالذكاء الاصطناعي من صور/ملفات (للأدمن)
// ========================================

// محاولة تحليل نص خام لأسئلة اختيار من متعدد بصيغ شائعة (احتياطي بدون AI API)
function parseQuestionsHeuristically(rawText) {
  const text = String(rawText || "").replace(/\r/g, "").trim();
  if (!text) return [];

  const lines = text.split("\n").map((line) => line.trim());
  const startsQuestion = (line) => /^(?:السؤال|سؤال)\s*:/i.test(line);
  const blocks = [];
  let current = [];
  for (const line of lines) {
    if (startsQuestion(line) && current.some(Boolean)) {
      blocks.push(current);
      current = [];
    }
    if (line) current.push(line);
  }
  if (current.length) blocks.push(current);

  const labelToIndex = { "أ": 0, "ا": 0, "A": 0, "1": 0, "ب": 1, "B": 1, "2": 1, "ج": 2, "C": 2, "3": 2, "د": 3, "D": 3, "4": 3 };
  const result = [];

  for (const block of blocks) {
    const questionLineIndex = block.findIndex((line) => /^(?:السؤال|سؤال)\s*:/i.test(line));
    if (questionLineIndex < 0) continue;
    const questionParts = [];
    const firstQuestion = block[questionLineIndex].replace(/^(?:السؤال|سؤال)\s*:\s*/i, "").trim();
    if (firstQuestion) questionParts.push(firstQuestion);

    const options = ["", "", "", ""];
    let correct = 0;
    let explanation = "";
    let mode = "question";
    let activeOption = -1;

    for (const line of block.slice(questionLineIndex + 1)) {
      const option = line.match(/^([أابجدABCD1-4])\s*:\s*(.*)$/i);
      if (option) {
        const index = labelToIndex[option[1].toUpperCase()] ?? 0;
        activeOption = index;
        options[index] = option[2].trim();
        mode = "options";
        continue;
      }
      const answer = line.match(/^(?:الإجابة|الاجابة|إجابة|الحل)\s*(?:الصحيحة)?\s*:\s*(.*)$/i);
      if (answer) {
        const value = answer[1].trim();
        if (value) correct = labelToIndex[value[0].toUpperCase()] ?? (Number(value) ? Number(value) - 1 : 0);
        mode = "answer";
        activeOption = -1;
        continue;
      }
      const explanationHeader = line.match(/^(?:الشرح|شرح|توضيح|تعليل)\s*:\s*(.*)$/i);
      if (explanationHeader) {
        explanation = explanationHeader[1].trim();
        mode = "explanation";
        activeOption = -1;
        continue;
      }
      if (mode === "question") questionParts.push(line);
      else if (mode === "options" && activeOption >= 0 && !options[activeOption]) options[activeOption] = line;
      else if (mode === "explanation") explanation = explanation ? `${explanation} ${line}` : line;
    }

    const question = questionParts.join(" ").trim();
    if (question.length >= 3 && options.every(Boolean)) {
      result.push({ q: question, options, correct: Math.max(0, Math.min(correct, 3)), exp: explanation, points: 2 });
    }
  }
  return result;
}

// استخدام الذكاء الاصطناعي (لو مضبوط AI_API_KEY/AI_API_URL) لاستخراج الأسئلة بدقة أعلى
async function parseQuestionsWithAI(rawText) {
  const apiKey = normalizeText(process.env.AI_API_KEY || process.env.OPENAI_API_KEY);
  const aiBase = normalizeText(process.env.OPENAI_API_BASE || "https://api.openai.com/v1").replace(/\/$/, "");
  const aiUrl = normalizeText(process.env.AI_API_URL || (apiKey ? `${aiBase}/chat/completions` : ""));
  if (!apiKey || !aiUrl) return null;

  try {
    const payload = {
      model: process.env.AI_MODEL || "gpt-5-mini",
      messages: [
        {
          role: "system",
          content:
            'أنت مساعد يستخرج أسئلة اختيار من متعدد من نص خام. أعد فقط JSON صحيح بدون أي نص إضافي أو Markdown، على شكل مصفوفة: [{"q":"نص السؤال","options":["أ","ب","ج","د"],"correct":0,"exp":"الشرح أو نص فارغ"}]. النص قد يكون بهذا القالب: السؤال: ثم نص السؤال، ثم أ: وباقي الاختيارات ب: ج: د:، ثم الإجابة الصحيحة: أ، ثم الشرح:. اجعل correct فهرساً يبدأ من صفر، واحفظ الشرح كما هو إن وجد. لا تخترع أسئلة أو إجابات غير موجودة.',
        },
        { role: "user", content: rawText.slice(0, 12000) },
      ],
      temperature: 0.2,
    };

    const data = await callAICompletion(aiUrl, apiKey, payload);
    if (!data) return null;
    const raw =
      (data.choices &&
        data.choices[0] &&
        data.choices[0].message &&
        data.choices[0].message.content) ||
      "";
    const cleaned = raw.replace(/```json|```/g, "").trim();
    const parsed = JSON.parse(cleaned);
    if (!Array.isArray(parsed)) return null;
    return parsed
      .filter(
        (q) => q && q.q && Array.isArray(q.options) && q.options.length >= 2,
      )
      .map((q) => ({
        q: String(q.q).trim(),
        options: q.options.map((o) => String(o).trim()),
        correct: Number.isInteger(q.correct) ? q.correct : 0,
        exp: q.exp ? String(q.exp).trim() : "",
        points: 2,
      }));
  } catch (err) {
    console.log("تعذر استخراج الأسئلة بالذكاء الاصطناعي:", err);
    return null;
  }
}

app.post(
  "/api/admin/exams/generate",
  requireAdmin,
  upload.array("sourceFiles", 30),
  async (req, res) => {
    try {
      const rawSubjectKey = normalizeText(req.body.subjectKey);
      const branch = normalizeBranch(req.body.branch);
      const subjectKey = normalizeSubjectKey(rawSubjectKey);
      const subjectName = getSubjectLabel(subjectKey, branch, normalizeText(req.body.subjectName));
      const subjectGroup = getSubjectGroup(subjectKey, branch);
      const lessonTitle = normalizeText(req.body.lessonTitle);

      if (!lessonTitle) {
        return res
          .status(400)
          .json({ success: false, message: "اسم الدرس مطلوب" });
      }
      const hasFiles = req.files && req.files.length > 0;
      const hasRawText = normalizeText(req.body.rawText).length > 0;
      if (!hasFiles && !hasRawText) {
        return res.status(400).json({
          success: false,
          message: "يرجى رفع صورة/ملف أسئلة أو لصق نص الأسئلة أولاً",
        });
      }

      // استخراج النص من كل الملفات بالتوازي (أسرع، ومهم لتفادي تجاوز
      // الوقت المسموح للسيرفر عند رفع أكتر من ملف/صورة)
      const examExtractedParts = hasFiles
        ? await Promise.all(
            req.files.map(async (file) => {
              try {
                return await extractTextFromFile(file.path, file.originalname);
              } catch (e) {
                console.log("تعذر استخراج نص من ملف:", file.originalname, e);
                return "";
              } finally {
                fs.unlink(file.path, () => {});
              }
            }),
          )
        : [];
      let combinedText = examExtractedParts.join("\n");
      const rawTextInput = normalizeText(req.body.rawText);
      if (rawTextInput) {
        combinedText = combinedText ? `${combinedText}\n${rawTextInput}` : rawTextInput;
      }
      combinedText = combinedText.trim();

      if (!combinedText) {
        return res.status(400).json({
          success: false,
          message: "تعذر استخراج أي نص من الملفات المرفوعة أو النص الملصق، جرب صورة أوضح أو راجع النص",
        });
      }

      // تقسيم النص لأجزاء (chunks) عشان نقدر نستخرج أعداد كبيرة من الأسئلة
      // بدون ما نتجاوز حد النص المسموح به لموديل الـ AI في المرة الواحدة
      const CHUNK_SIZE = 9000;
      const textChunks = [];
      for (let i = 0; i < combinedText.length; i += CHUNK_SIZE) {
        textChunks.push(combinedText.slice(i, i + CHUNK_SIZE));
      }

      let questions = [];
      let usedAI = true;
      for (const chunk of textChunks) {
        const chunkQuestions = await parseQuestionsWithAI(chunk);
        if (chunkQuestions && chunkQuestions.length) {
          questions = questions.concat(chunkQuestions);
        } else {
          usedAI = false;
        }
      }
      if (!questions.length) {
        usedAI = false;
        questions = parseQuestionsHeuristically(combinedText);
      }

      if (!questions || questions.length === 0) {
        return res.status(400).json({
          success: false,
          message:
            "تعذر التعرف على أي أسئلة في الملفات المرفوعة. تأكد من وضوح الصورة وأن الأسئلة مرقمة مع اختيارات واضحة (أ/ب/ج/د)",
        });
      }

      db.run(
        `INSERT INTO exam_drafts (subjectKey, subjectName, lessonTitle, branch, questions) VALUES (?, ?, ?, ?, ?)`,
        [
          subjectKey,
          subjectName,
          lessonTitle,
          branch,
          JSON.stringify(questions),
        ],
        function (err) {
          if (err) {
            return res
              .status(500)
              .json({ success: false, message: "تعذر حفظ مسودة الأسئلة" });
          }
          res.status(200).json({
            success: true,
            draftId: this.lastID,
            questions,
            usedAI,
            message: usedAI
              ? "تم استخراج الأسئلة بالذكاء الاصطناعي، راجعها قبل النشر"
              : "تم استخراج الأسئلة تلقائياً (وضع احتياطي)، راجعها جيداً قبل النشر",
          });
        },
      );
    } catch (error) {
      console.log("خطأ في استخراج أسئلة الامتحان:", error);
      res
        .status(500)
        .json({ success: false, message: "حدث خطأ أثناء المعالجة" });
    }
  },
);

// نشر الأسئلة بعد مراجعة الأدمن لها (وتحديد نقاط كل سؤال)
app.post("/api/admin/exams/publish", requireAdmin, (req, res) => {
  const { draftId, lessonTitle, questions } = req.body;
  const branch = normalizeBranch(req.body.branch);
  const subjectKey = normalizeSubjectKey(req.body.subjectKey);
  const subjectName = getSubjectLabel(subjectKey, branch, req.body.subjectName);
  const subjectGroup = getSubjectGroup(subjectKey, branch);

  if (
    !subjectKey ||
    !lessonTitle ||
    !Array.isArray(questions) ||
    !questions.length
  ) {
    return res
      .status(400)
      .json({ success: false, message: "بيانات الامتحان غير مكتملة" });
  }

  const cleanQuestions = normalizeExamQuestions(questions);

  if (!cleanQuestions.length) {
    return res
      .status(400)
      .json({ success: false, message: "لا توجد أسئلة صالحة للنشر" });
  }

  const examBranch = branch || "عام";
  db.run(
    `INSERT INTO exams (subjectKey, subjectName, subjectGroup, lessonTitle, branch, content) VALUES (?, ?, ?, ?, ?, ?)`,
    [subjectKey, subjectName, subjectGroup, lessonTitle, examBranch, JSON.stringify(cleanQuestions)],
    function (err) {
      if (err) {
        return res
          .status(500)
          .json({ success: false, message: "خطأ في نشر الامتحان" });
      }
      if (draftId) {
        db.run(`DELETE FROM exam_drafts WHERE id = ?`, [draftId]);
      }
      res.status(200).json({
        success: true,
        id: this.lastID,
 message:"تم نشر الأسئلة بنجاح",
      });
    },
  );
});

app.get("/api/admin/exams/drafts", requireAdmin, (req, res) => {
  db.all(
    `SELECT * FROM exam_drafts ORDER BY created_at DESC LIMIT 20`,
    [],
    (err, rows) => {
      if (err) {
        return res
          .status(500)
          .json({ success: false, message: "خطأ في جلب المسودات" });
      }
      const drafts = (rows || []).map((r) => ({
        ...r,
        questions: JSON.parse(r.questions || "[]"),
      }));
      res.status(200).json({ success: true, drafts });
    },
  );
});

// عرض كل الامتحانات المنشورة (للأدمن) — عشان يقدر يحذف أي امتحان ضافه بالغلط
app.get("/api/admin/exams", requireAdmin, (req, res) => {
  db.all(
    `SELECT id, subjectKey, subjectName, subjectGroup, lessonTitle, branch, content, created_at, archived
       FROM exams ORDER BY created_at DESC`,
    [],
    (err, rows) => {
      if (err) {
        return res.status(500).json({ success: false, message: "خطأ في جلب الامتحانات" });
      }
      const exams = (rows || []).map((r) => {
        let count = 0;
        try {
          count = JSON.parse(r.content || "[]").length;
        } catch {
          count = 0;
        }
        return {
          id: r.id,
          subjectKey: normalizeSubjectKey(r.subjectKey),
          subjectName: getSubjectLabel(r.subjectKey, r.branch, r.subjectName),
          subjectGroup: r.subjectGroup || getSubjectGroup(r.subjectKey, r.branch),
          lessonTitle: r.lessonTitle,
          branch: r.branch,
          questionCount: count,
          archived: r.archived === true,
          created_at: r.created_at,
        };
      });
      res.status(200).json({ success: true, exams });
    },
  );
});

// أرشفة/استرجاع امتحان (للأدمن فقط) — الأرشيف بيخفيه من قائمة الطالب من غير حذف.
app.post("/api/admin/exams/archive", requireAdmin, (req, res) => {
  const id = Number(req.body && req.body.id);
  const archived = !!(req.body && req.body.archived);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ success: false, message: "معرف الامتحان غير صالح" });
  }
  db.run(`UPDATE exams SET archived = ? WHERE id = ?`, [archived, id], function (err) {
    if (err) {
      return res.status(500).json({ success: false, message: "تعذر تحديث حالة الامتحان" });
    }
    if (!this.changes) {
      return res.status(404).json({ success: false, message: "الامتحان غير موجود" });
    }
    res.status(200).json({ success: true, id, archived });
  });
});

// أرشفة جماعية لبنوك الأسئلة القديمة (تقييمات … — الدفعة / أسابيع …) بضغطة واحدة.
app.post("/api/admin/exams/archive-legacy", requireAdmin, (req, res) => {
  db.all(`SELECT id, lessonTitle FROM exams`, [], (err, rows) => {
    if (err) {
      return res.status(500).json({ success: false, message: "تعذر قراءة الامتحانات" });
    }
    const legacyIds = (rows || [])
      .filter((r) => /الدفعة|أسابيع/.test(String(r.lessonTitle || "")))
      .map((r) => Number(r.id))
      .filter((id) => Number.isInteger(id) && id > 0);
    if (!legacyIds.length) {
      return res.status(200).json({ success: true, archivedCount: 0, ids: [] });
    }
    const placeholders = legacyIds.map(() => "?").join(",");
    db.run(
      `UPDATE exams SET archived = TRUE WHERE id IN (${placeholders})`,
      legacyIds,
      function (updateErr) {
        if (updateErr) {
          return res.status(500).json({ success: false, message: "تعذر أرشفة الامتحانات القديمة" });
        }
        res.status(200).json({ success: true, archivedCount: this.changes, ids: legacyIds });
      },
    );
  });
});

// حذف امتحان (للأدمن فقط) — يمسح كمان محاولات الطلاب المرتبطة به
app.post("/api/admin/exams/delete", requireAdmin, (req, res) => {
  const id = Number(req.body && req.body.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ success: false, message: "معرّف الامتحان غير صالح" });
  }
  db.run(`DELETE FROM exams WHERE id = ?`, [id], function (err) {
    if (err) {
      return res.status(500).json({ success: false, message: "تعذر حذف الامتحان" });
    }
    if (!this.changes) {
      return res.status(404).json({ success: false, message: "الامتحان غير موجود" });
    }
    db.run(`DELETE FROM exam_attempts WHERE exam_id = ?`, [id]);
    res.status(200).json({ success: true, message: "تم حذف الامتحان" });
  });
});

// ========================================
// إدارة الطلاب من لوحة الأدمن (بحث برقم الهاتف، تعطيل، حذف، إعادة تعيين كلمة السر)
// ========================================

// ========================================
// لوحة معلومات الأدمن: إحصائيات + جدول الطلاب
// الاستعلامات نفسها في dashboard-queries.js عشان اللي بيتجرب محليًا هو اللي بيتنشر.
// ========================================
const dashboardQueries = require("./dashboard-queries.js");
const trackLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "محاولات كثيرة، حاول بعد شوية" },
});

// تسجيل أحداث الواجهة (فتح/تحميل مذكرة) + حضور الطالب
app.post("/api/track", trackLimiter, (req, res) => {
  const kind = normalizeText(req.body && req.body.kind);
  const allowedKinds = new Set(["memo_open", "memo_download", "page", "view"]);
  if (!allowedKinds.has(kind)) {
    return res.status(400).json({ success: false });
  }
  const noteId = Number(req.body && req.body.noteId);
  const pagePath = normalizeText(req.body && req.body.path).slice(0, 200) || null;
  const token = req.headers["x-student-token"] || String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");

  const save = (phone) => {
    db.run(
      `INSERT INTO site_events (kind, path, note_id, phone, ip_hash) VALUES (?, ?, ?, ?, ?)`,
      [kind, pagePath, Number.isInteger(noteId) && noteId > 0 ? noteId : null, phone || null, visitorKey(req)],
      () => {},
    );
    if (phone) {
      db.run(
        `UPDATE users SET last_seen_at = NOW()
          WHERE phone = ? AND (last_seen_at IS NULL OR last_seen_at < NOW() - INTERVAL '10 minutes')`,
        [phone],
        () => {},
      );
    }
    res.status(200).json({ success: true });
  };

  if (!token) return save(null);
  db.get(
    `SELECT phone FROM sessions WHERE token = ? AND kind = 'student' AND expires_at > NOW()`,
    [token],
    (err, session) => save(err || !session ? null : session.phone),
  );
});

// ملخص الإحصائيات: أرقام إجمالية + مسار آخر ٧/٣٠ يوم + أكثر المذكرات فتحًا
app.get("/api/admin/dashboard", requireAdmin, async (req, res) => {
  try {
    const days = Number(req.query.days) === 30 ? 30 : 7;
    const data = await dashboardQueries.buildOverview({ all: pgAll, get: pgGet }, days);
    res.status(200).json({ success: true, range: { days }, totals: data.totals, series: data.series, topMemos: data.topMemos });
  } catch (err) {
    console.error("خطأ في إحصائيات لوحة المعلومات:", err.message);
    res.status(500).json({ success: false, message: "تعذر تحميل الإحصائيات" });
  }
});

// جدول الطلاب: آخر تسجيل + آخر دخول + عدد الامتحانات + عدد فتحات المذكرات
app.get("/api/admin/dashboard/students", requireAdmin, async (req, res) => {
  try {
    const data = await dashboardQueries.buildStudents(
      { all: pgAll, get: pgGet },
      { limit: req.query.limit, page: req.query.page, search: normalizeText(req.query.q) },
    );
    res.status(200).json({ success: true, total: data.total, page: data.page, limit: data.limit, students: data.students });
  } catch (err) {
    console.error("خطأ في جدول طلاب لوحة المعلومات:", err.message);
    res.status(500).json({ success: false, message: "تعذر تحميل قائمة الطلاب" });
  }
});

app.get("/api/admin/users", requireAdmin, (req, res) => {
  const branch = normalizeText(req.query.branch);
  const disabled = req.query.disabled === "0" || req.query.disabled === "1" ? Number(req.query.disabled) : null;
  const conditions = [];
  const params = [];
  if (branch === "عام" || branch === "أزهر") {
    conditions.push("branch = ?");
    params.push(branch);
  }
  if (disabled !== null) {
    conditions.push("disabled = ?");
    params.push(disabled);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  db.all(
    `SELECT id, name, phone, email, points, branch, disabled FROM users ${where} ORDER BY points DESC, id DESC LIMIT 200`,
    params,
    (err, users) => {
      if (err) {
        return res.status(500).json({ success: false, message: "خطأ في تحميل قائمة الطلاب" });
      }
      res.status(200).json({ success: true, users: users || [] });
    },
  );
});

// Export every student's exam attempts (admin-only); Excel opens the UTF-8 CSV.
app.get("/api/admin/results.csv", requireAdmin, (req, res) => {
  db.all(`SELECT u.name, u.phone, u.email, u.branch, u.points,
                 e.lessonTitle AS exam_title, e.subjectName AS subject,
                 a.score, a.total_points, a.correct_count, a.created_at
          FROM users u
          LEFT JOIN exam_attempts a ON a.phone = u.phone
          LEFT JOIN exams e ON e.id = a.exam_id
          ORDER BY u.name ASC, a.created_at DESC`, [], (err, rows) => {
    if (err) return res.status(500).json({ success: false, message: "تعذر تصدير النتائج" });
    const csvCell = (value) => {
      let str = String(value == null ? "" : value);
      // Prevent spreadsheet formula execution when opening exported student data.
      if (/^[\s]*[=+@-]/.test(str)) str = "'" + str;
      return '"' + str.replace(/"/g, '""') + '"';
    };
    const columns = ["الطالب", "الهاتف", "البريد", "الفرع", "النقاط", "الامتحان", "المادة", "الدرجة", "الدرجة النهائية", "الإجابات الصحيحة", "التاريخ"];
    const csv = [columns, ...(rows || []).map(r => [r.name, r.phone, r.email, r.branch, r.points, r.exam_title, r.subject, r.score, r.total_points, r.correct_count, r.created_at])]
      .map(row => row.map(csvCell).join(",")).join("\r\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="students-results.csv"');
    res.setHeader("Cache-Control", "no-store");
    res.send("\uFEFF" + csv);
  });
});

app.get("/api/admin/users/:phone", requireAdmin, (req, res) => {
  const phone = normalizeText(req.params.phone);
  db.get(
    `SELECT id, name, phone, email, points, branch, disabled, created_at FROM users WHERE phone = ?`,
    [phone],
    (err, user) => {
      if (err || !user) {
        return res
          .status(404)
          .json({ success: false, message: "لا يوجد طالب بهذا الرقم" });
      }
      res.status(200).json({ success: true, user });
    },
  );
});

app.post("/api/admin/users/toggle-disabled", requireAdmin, (req, res) => {
  const phone = normalizeText(req.body.phone);
  const disabled = req.body.disabled ? 1 : 0;
  if (!phone) {
    return res
      .status(400)
      .json({ success: false, message: "رقم الهاتف مطلوب" });
  }
  db.run(
    `UPDATE users SET disabled = ? WHERE phone = ?`,
    [disabled, phone],
    function (err) {
      if (err || this.changes === 0) {
        return res
          .status(404)
          .json({ success: false, message: "لا يوجد طالب بهذا الرقم" });
      }
      if (disabled) {
        // قطع كل جلسات الطالب فوراً عند التعطيل.
        db.run(`DELETE FROM sessions WHERE phone = ?`, [phone]);
      }
      res.status(200).json({
        success: true,
        message: disabled ? "تم تعطيل الحساب" : "تم تفعيل الحساب",
      });
    },
  );
});

app.post("/api/admin/users/delete", requireAdmin, (req, res) => {
  const phone = normalizeText(req.body.phone);
  if (!phone) {
    return res
      .status(400)
      .json({ success: false, message: "رقم الهاتف مطلوب" });
  }
  db.run(`DELETE FROM users WHERE phone = ?`, [phone], function (err) {
    if (err || this.changes === 0) {
      return res
        .status(404)
        .json({ success: false, message: "لا يوجد طالب بهذا الرقم" });
    }
    // حذف كامل: الجلسات بتتقفل، وكل صف مربوط بالرقم بيتمسح.
    // السبب: الهاتف هو هوية الطالب في المنصة، فلو سجل حد تاني بنفس الرقم
    // هيرث محاولات الامتحانات القديمة (وقيد exam_id+phone هيمنعه من الإعادة)
    // والنقاط والشهادات. فمفيش سجل بيفضل معلق.
    // كل صف مربوط بالرقم بيتمسح: جلسات، شهادات، امتحانات، مذاكرة، علوم، تحديات، إجابات، شارات، نقاط، أحداث.
    const cleanupStatements = [
      [`DELETE FROM sessions WHERE phone = ?`, [phone]],
      [`DELETE FROM certificates WHERE phone = ?`, [phone]],
      [`DELETE FROM exam_attempts WHERE phone = ?`, [phone]],
      [`DELETE FROM exam_answers WHERE phone = ?`, [phone]],
      [`DELETE FROM study_sessions WHERE phone = ?`, [phone]],
      [`DELETE FROM active_study_sessions WHERE phone = ?`, [phone]],
      [`DELETE FROM science_progress WHERE phone = ?`, [phone]],
      [`DELETE FROM science_state WHERE phone = ?`, [phone]],
      [`DELETE FROM answer_submissions WHERE phone = ?`, [phone]],
      [`DELETE FROM ai_essay_grades WHERE phone = ?`, [phone]],
      [`DELETE FROM student_badges WHERE phone = ?`, [phone]],
      [`DELETE FROM gamification WHERE phone = ?`, [phone]],
      [`DELETE FROM site_events WHERE phone = ?`, [phone]],
      [`DELETE FROM challenges WHERE creator_phone = ? OR opponent_phone = ?`, [phone, phone]],
    ];
    const cleanupNext = (index) => {
      if (index >= cleanupStatements.length) {
        return res.status(200).json({ success: true, message: "تم حذف الحساب وكل بياناته نهائياً" });
      }
      const [sql, params] = cleanupStatements[index];
      db.run(sql, params, (cleanupErr) => {
        if (cleanupErr) {
          console.error("تعذر تنظيف بيانات طالب محذوف:", cleanupErr.message);
        }
        cleanupNext(index + 1);
      });
    };
    cleanupNext(0);
  });
});

app.post("/api/admin/users/reset-password", requireAdmin, async (req, res) => {
  const phone = normalizeText(req.body.phone);
  const newPassword =
    normalizeText(req.body.newPassword) ||
    crypto.randomBytes(4).toString("hex"); // كلمة سر عشوائية لو الأدمن ماكتبش واحدة

  if (!phone) {
    return res
      .status(400)
      .json({ success: false, message: "رقم الهاتف مطلوب" });
  }
  if (newPassword.length < 6) {
    return res.status(400).json({
      success: false,
      message: "كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل",
    });
  }

  const hashed = await hashPassword(newPassword);
  db.run(
    `UPDATE users SET password = ? WHERE phone = ?`,
    [hashed, phone],
    function (err) {
      if (err || this.changes === 0) {
        return res
          .status(404)
          .json({ success: false, message: "لا يوجد طالب بهذا الرقم" });
      }
      // أي جلسة قديمة بكلمة السر القديمة بتبطل بعد التغيير.
      db.run(`DELETE FROM sessions WHERE phone = ?`, [phone]);
      res.status(200).json({
        success: true,
        newPassword, // تُعرض للأدمن مرة واحدة فقط عشان يبلغ الطالب بيها
        message: "تم تغيير كلمة المرور بنجاح",
      });
    },
  );
});

// تعديل نقاط الطالب يدويًا (زيادة أو نقصان) من لوحة الأدمن
app.post("/api/admin/users/adjust-points", requireAdmin, (req, res) => {
  const phone = normalizeText(req.body.phone);
  if (!phone) {
    return res.status(400).json({ success: false, message: "رقم الهاتف مطلوب" });
  }
  const hasSet = Number.isFinite(Number(req.body.points));
  const hasDelta = Number.isFinite(Number(req.body.delta)) && Number(req.body.delta) !== 0;
  if (!hasSet && !hasDelta) {
    return res.status(400).json({ success: false, message: "حدد قيمة النقاط المطلوبة" });
  }
  db.get(`SELECT points FROM users WHERE phone = ?`, [phone], (err, user) => {
    if (err || !user) {
      return res.status(404).json({ success: false, message: "لا يوجد طالب بهذا الرقم" });
    }
    let newPoints = hasSet
      ? Math.round(Number(req.body.points))
      : Number(user.points || 0) + Math.round(Number(req.body.delta));
    newPoints = Math.max(0, Math.min(1000000, newPoints)); // النقاط مش بتقل عن صفر
    db.run(`UPDATE users SET points = ? WHERE phone = ?`, [newPoints, phone], (updateErr) => {
      if (updateErr) {
        return res.status(500).json({ success: false, message: "تعذر تحديث نقاط الطالب" });
      }
      res.status(200).json({ success: true, points: newPoints, message: `تم تحديث النقاط إلى ${newPoints}` });
    });
  });
});

app.get("/api/admin/notes", requireAdmin, (req, res) => {
  db.all(`SELECT * FROM notes ORDER BY created_at DESC`, [], (err, rows) => {
    if (err) {
      return res
        .status(500)
        .json({ success: false, message: "خطأ في جلب المذكرات" });
    }
    const notes = (rows || []).map((row) => ({
      ...row,
      subjectKey: normalizeSubjectKey(row.subjectKey),
      subjectName: getSubjectLabel(row.subjectKey, row.branch, row.subjectName),
      subjectGroup: row.subjectGroup || getSubjectGroup(row.subjectKey, row.branch),
    }));
    res.status(200).json({ success: true, notes });
  });
});

// حذف مذكرة (للأدمن فقط) — لو أضفت مذكرة بالغلط
app.post("/api/admin/notes/delete", requireAdmin, (req, res) => {
  const id = Number(req.body && req.body.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ success: false, message: "معرف المذكرة غير صالح" });
  }
  db.run(`DELETE FROM notes WHERE id = ?`, [id], function (err) {
    if (err) {
      return res.status(500).json({ success: false, message: "تعذر حذف المذكرة" });
    }
    if (!this.changes) {
      return res.status(404).json({ success: false, message: "المذكرة غير موجودة" });
    }
    res.status(200).json({ success: true, message: "تم حذف المذكرة" });
  });
});

app.get("/api/notes", requireStudentAuth, (req, res) => {
  const userBranch = req.userBranch || getUserBranchFromRequest(req);
  db.all(
    `SELECT id, title, subjectKey, subjectName, subjectGroup, ownerName, size, fileUrl, branch, created_at
       FROM notes
      WHERE (isDraft IS NULL OR isDraft = 0) AND (branch = ? OR branch = 'مشترك')
      ORDER BY created_at DESC`,
    [userBranch],
    async (err, rows) => {
      if (err) {
        return res
          .status(500)
          .json({ success: false, message: "خطأ في جلب المذكرات" });
      }
      const notes = await Promise.all(
        (rows || []).map(async (row) => {
          let signedFileUrl = null;
          try {
            // الملف داخلي (وليس رابط قديم يبدأ بـ /uploads/) → نولّد رابط مؤقت آمن
            if (row.fileUrl && !row.fileUrl.startsWith("/uploads/") && !row.fileUrl.startsWith("http")) {
              signedFileUrl = await getSignedFileUrl(row.fileUrl);
            } else {
              signedFileUrl = row.fileUrl;
            }
          } catch (e) {
            signedFileUrl = null;
          }
          return {
            ...row,
            fileUrl: signedFileUrl,
            subjectKey: normalizeSubjectKey(row.subjectKey),
            subjectName: getSubjectLabel(row.subjectKey, row.branch, row.subjectName),
            subjectGroup: row.subjectGroup || getSubjectGroup(row.subjectKey, row.branch),
          };
        }),
      );
      res.status(200).json({ success: true, notes });
    },
  );
});

// ========================================
// عارض المذكرات جوه المنصة (بدل ما الطالب يطلع لجوجل درايف)
// ========================================
const DRIVE_LINK_RE = /^https?:\/\/(?:drive|docs)\.google\.com\//i;

function isDriveLink(url) {
  return DRIVE_LINK_RE.test(String(url || ""));
}

function driveFileId(url) {
  const text = String(url || "");
  const match =
    text.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/) ||
    text.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  return match ? match[1] : null;
}

function memoDownloadName(title) {
  const clean = String(title || "مذكرة")
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return (clean || "مذكرة") + ".pdf";
}

function noteRowById(id) {
  const withFallback = `SELECT id, title, subjectName, size, fileUrl, fallbackUrl, branch FROM notes WHERE id = ?`;
  const withoutFallback = `SELECT id, title, subjectName, size, fileUrl, branch FROM notes WHERE id = ?`;
  return new Promise((resolve, reject) => {
    db.get(withFallback, [id], (err, row) => {
      if (!err) return resolve(row || null);
      // لو قاعدة البيانات القديمة لسه مفيهاش عمود fallbackUrl
      db.get(withoutFallback, [id], (err2, row2) => (err2 ? reject(err2) : resolve(row2 || null)));
    });
  });
}

// بيرجّع رابط عرض طازة كل مرة (روابط Supabase بتخلص بعد ساعة) + الرابط البديل على درايف.
app.get("/api/notes/:id/file", requireStudentAuth, async (req, res) => {
  const noteId = Number.parseInt(req.params.id, 10);
  if (!Number.isFinite(noteId) || noteId <= 0) {
    return res.status(400).json({ success: false, message: "رقم المذكرة غير صحيح" });
  }
  const userBranch = req.userBranch || getUserBranchFromRequest(req);
  let row = null;
  try {
    const queryWith = `SELECT id, title, subjectName, size, fileUrl, fallbackUrl, branch
           FROM notes
          WHERE id = ? AND (isDraft IS NULL OR isDraft = 0) AND (branch = ? OR branch = 'مشترك')`;
    const queryWithout = `SELECT id, title, subjectName, size, fileUrl, branch
           FROM notes
          WHERE id = ? AND (isDraft IS NULL OR isDraft = 0) AND (branch = ? OR branch = 'مشترك')`;
    row = await new Promise((resolve, reject) => {
      db.get(queryWith, [noteId, userBranch], (err, found) => {
        if (!err) return resolve(found || null);
        db.get(queryWithout, [noteId, userBranch], (err2, found2) =>
          err2 ? reject(err2) : resolve(found2 || null),
        );
      });
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: "تعذر جلب المذكرة" });
  }
  if (!row) return res.status(404).json({ success: false, message: "المذكرة غير متاحة" });

  const fileRef = String(row.fileUrl || "").trim();
  const payload = {
    success: true,
    id: row.id,
    title: row.title,
    subject: row.subjectName,
    size: row.size,
    kind: "none",
    viewUrl: null,
    downloadUrl: null,
    fallbackUrl: row.fallbackUrl ? String(row.fallbackUrl) : isDriveLink(fileRef) ? fileRef : null,
  };

  try {
    if (!fileRef) {
      payload.kind = "none";
    } else if (isDriveLink(fileRef)) {
      payload.kind = "drive";
    } else if (fileRef.startsWith("/uploads/")) {
      payload.kind = "token";
      payload.viewUrl = fileRef;
    } else if (/^https?:\/\//i.test(fileRef)) {
      payload.kind = "direct";
      payload.viewUrl = fileRef;
      payload.downloadUrl = fileRef;
    } else {
      payload.kind = "storage";
      payload.viewUrl = await getSignedFileUrl(fileRef, 3600);
      // رابط التحميل = نفس الرابط الموقّع + download بالاسم العربي مرة واحدة.
      // مبنستخدمش خيار download بتاع Supabase لأنه بيرجّع الباراميتر مشفّر
      // مرتين (فالملف بينزل باسم غريب)، وكمان أي download زيادة بيترفض.
      payload.downloadUrl =
        payload.viewUrl +
        (payload.viewUrl.indexOf("?") > -1 ? "&" : "?") +
        "download=" +
        encodeURIComponent(memoDownloadName(row.title));
    }
  } catch (err) {
    payload.viewError = true;
  }

  return res.json(payload);
});

// نقل مذكرة من Google Drive لتخزين المنصة (Supabase Storage) — للأدمن بس.
// بعد النقل: fileUrl = مسار التخزين، وfallbackUrl = رابط درايف القديم.
async function downloadDrivePdf(fileId) {
  const url = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;
  const response = await fetch(url, {
    redirect: "follow",
    headers: { "User-Agent": "Mozilla/5.0 (compatible; DrMostaqbaly/1.0)" },
  });
  if (!response.ok) throw new Error(`درايف رد بـ ${response.status}`);
  let buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.subarray(0, 4).toString("latin1") === "%PDF") return buffer;

  // الملفات الكبيرة: درايف بيرجّع صفحة تأكيد فيها رابط مباشر.
  const html = buffer.toString("utf8");
  const action = html.match(/action="([^"]*confirm=[^"]+)"/i);
  if (action) {
    const next = new URL(action[1].replace(/&amp;/g, "&"), "https://drive.google.com");
    const second = await fetch(next, { redirect: "follow" });
    buffer = Buffer.from(await second.arrayBuffer());
    if (buffer.subarray(0, 4).toString("latin1") === "%PDF") return buffer;
  }
  throw new Error("الرابط مش بيرجّع ملف PDF");
}

// نقل مذكرة واحدة من درايف لتخزين المنصة. بيرجّع { ok, size } أو بيرمي خطأ.
async function hostNoteFromDrive(row) {
  const fileRef = String(row.fileUrl || "").trim();
  if (fileRef && !/^https?:\/\//i.test(fileRef)) {
    return { ok: true, skipped: true, reason: "already-hosted" };
  }
  const fileId = driveFileId(fileRef);
  if (!fileId) throw new Error("الرابط مش رابط ملف Google Drive صالح");
  const buffer = await downloadDrivePdf(fileId);
  if (buffer.length < 1024) throw new Error("الملف صغير جدًا أو مش PDF");
  const storedPath = await uploadBufferToStorage(buffer, memoDownloadName(row.title));
  const size = `${(buffer.length / (1024 * 1024)).toFixed(2)} MB`;
  await db.runAsync(
    `UPDATE notes SET fileUrl = ?, fallbackUrl = COALESCE(fallbackUrl, ?), size = ? WHERE id = ?`,
    [storedPath, isDriveLink(fileRef) ? fileRef : null, size, row.id],
  );
  return { ok: true, size, storedPath };
}

// نقل كل المذكرات اللي لسه على درايف مرة واحدة (للأدمن).
app.post("/api/admin/notes/host-all", requireAdmin, async (req, res) => {
  let rows = [];
  try {
    rows = await new Promise((resolve, reject) => {
      db.all(
        `SELECT id, title, fileUrl FROM notes WHERE (isDraft IS NULL OR isDraft = 0) ORDER BY id`,
        [],
        (err, list) => (err ? reject(err) : resolve(list || [])),
      );
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: "تعذر جلب المذكرات" });
  }

  const migrated = [];
  const failed = [];
  for (const row of rows) {
    const fileRef = String(row.fileUrl || "").trim();
    if (!isDriveLink(fileRef)) continue;
    try {
      const result = await hostNoteFromDrive(row);
      migrated.push({ id: row.id, title: row.title, size: result.size });
    } catch (err) {
      failed.push({ id: row.id, title: row.title, message: String((err && err.message) || "خطأ") });
    }
  }

  return res.json({
    success: true,
    total: rows.length,
    migratedCount: migrated.length,
    failedCount: failed.length,
    migrated,
    failed,
    message: `اتنقل ${migrated.length} مذكرة، وفشل ${failed.length}`,
  });
});

app.post("/api/admin/notes/:id/host", requireAdmin, async (req, res) => {
  const noteId = Number.parseInt(req.params.id, 10);
  if (!Number.isFinite(noteId) || noteId <= 0) {
    return res.status(400).json({ success: false, message: "رقم المذكرة غير صحيح" });
  }
  let row = null;
  try {
    row = await noteRowById(noteId);
  } catch (err) {
    return res.status(500).json({ success: false, message: "تعذر جلب المذكرة" });
  }
  if (!row) return res.status(404).json({ success: false, message: "المذكرة غير موجودة" });

  const fileRef = String(row.fileUrl || "").trim();
  const alreadyHosted = fileRef && !/^https?:\/\//i.test(fileRef);
  if (alreadyHosted) {
    return res.status(409).json({ success: false, message: "المذكرة متخزنة على المنصة بالفعل" });
  }
  const fileId = driveFileId(fileRef);
  if (!fileId) {
    return res.status(400).json({ success: false, message: "الرابط مش رابط ملف Google Drive صالح" });
  }

  try {
    const result = await hostNoteFromDrive(row);
    return res.json({
      success: true,
      message: "المذكرة بقت على المنصة وهتفتح جوه العارض",
      size: result.size,
    });
  } catch (err) {
    console.log("خطأ في نقل المذكرة للمنصة:", err && err.message);
    return res.status(502).json({
      success: false,
      message: "تعذر نقل الملف من درايف: " + String((err && err.message) || "خطأ غير معروف"),
    });
  }
});

// إعادة نقل ملف مذكرة من درايف بعد تحديثه، من غير ما يتغير رقم المذكرة.
app.post("/api/admin/notes/:id/rehost", requireAdmin, async (req, res) => {
  const noteId = Number.parseInt(req.params.id, 10);
  if (!Number.isFinite(noteId) || noteId <= 0) {
    return res.status(400).json({ success: false, message: "رقم المذكرة غير صحيح" });
  }
  let row = null;
  try {
    row = await noteRowById(noteId);
  } catch (err) {
    return res.status(500).json({ success: false, message: "تعذر جلب المذكرة" });
  }
  if (!row) return res.status(404).json({ success: false, message: "المذكرة غير موجودة" });

  const requested = String((req.body && req.body.fileUrl) || "").trim();
  const driveRef = requested || String(row.fallbackUrl || "").trim();
  if (!isDriveLink(driveRef)) {
    return res.status(400).json({ success: false, message: "الرابط مش رابط Google Drive صالح" });
  }

  try {
    const result = await hostNoteFromDrive({ ...row, fileUrl: driveRef });
    return res.json({
      success: true,
      message: "تم تحديث ملف المذكرة على المنصة",
      size: result.size,
      storedPath: result.storedPath,
    });
  } catch (err) {
    console.log("خطأ في تحديث ملف المذكرة:", err && err.message);
    return res.status(502).json({
      success: false,
      message: "تعذر تحديث الملف من درايف: " + String((err && err.message) || "خطأ غير معروف"),
    });
  }
});

// قائمة المذكرات للزوار: عناوين وبيانات فقط، بدون أي روابط ملفات
app.get("/api/notes/public", (req, res) => {
  const branch = normalizeText(req.query.branch) || "عام";
  db.all(
    `SELECT id, title, subjectKey, subjectName, subjectGroup, ownerName, branch, created_at
       FROM notes
      WHERE (isDraft IS NULL OR isDraft = 0) AND (branch = ? OR branch = 'مشترك')
      ORDER BY created_at DESC`,
    [branch],
    (err, rows) => {
      if (err) {
        return res
          .status(500)
          .json({ success: false, message: "خطأ في جلب المذكرات" });
      }
      const notes = (rows || []).map((row) => ({
        id: row.id,
        title: row.title,
        subjectKey: normalizeSubjectKey(row.subjectKey),
        subjectName: getSubjectLabel(row.subjectKey, row.branch, row.subjectName),
        subjectGroup: row.subjectGroup || getSubjectGroup(row.subjectKey, row.branch),
        branch: row.branch,
        ownerName: row.ownerName,
        locked: true,
      }));
      res.status(200).json({ success: true, guest: true, notes });
    },
  );
});

// ========================================
// التقييمات الأسبوعية (روابط Google Drive) — قسم منفصل زي المذكرات
// ========================================
app.post("/api/admin/assessments/drive", requireAdmin, (req, res) => {
  const { title, week, fileUrl, ownerName } = req.body;
  if (!normalizeText(title) || !validDriveLink(fileUrl)) {
    return res.status(400).json({ success: false, message: "أدخل عنوان التقييم ورابط Google Drive صحيح" });
  }
  const branch = normalizeBranch(req.body.branch);
  const subjectKey = normalizeSubjectKey(req.body.subjectKey);
  const subjectName = getSubjectLabel(subjectKey, branch, req.body.subjectName);
  const subjectGroup = getSubjectGroup(subjectKey, branch);
  db.run(
    `INSERT INTO assessments (title, subjectKey, subjectName, subjectGroup, ownerName, week, size, fileUrl, branch) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      normalizeText(title),
      subjectKey,
      subjectName,
      subjectGroup,
      normalizeText(ownerName || "دكتور مستقبلي"),
      normalizeText(week),
      normalizeText(req.body.size),
      fileUrl,
      branch,
    ],
    function (err) {
      if (err) return res.status(500).json({ success: false, message: "تعذر حفظ التقييم" });
      res.json({ success: true, id: this.lastID });
    },
  );
});

app.get("/api/admin/assessments", requireAdmin, (req, res) => {
  db.all(`SELECT * FROM assessments ORDER BY created_at DESC`, [], (err, rows) => {
    if (err) {
      return res.status(500).json({ success: false, message: "خطأ في جلب التقييمات" });
    }
    const assessments = (rows || []).map((row) => ({
      ...row,
      subjectKey: normalizeSubjectKey(row.subjectKey),
      subjectName: getSubjectLabel(row.subjectKey, row.branch, row.subjectName),
      subjectGroup: row.subjectGroup || getSubjectGroup(row.subjectKey, row.branch),
    }));
    res.status(200).json({ success: true, assessments });
  });
});

app.post("/api/admin/assessments/delete", requireAdmin, (req, res) => {
  const id = Number(req.body && req.body.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ success: false, message: "معرّف التقييم غير صالح" });
  }
  db.run(`DELETE FROM assessments WHERE id = ?`, [id], function (err) {
    if (err) {
      return res.status(500).json({ success: false, message: "تعذر حذف التقييم" });
    }
    if (!this.changes) {
      return res.status(404).json({ success: false, message: "التقييم غير موجود" });
    }
    res.status(200).json({ success: true, message: "تم حذف التقييم" });
  });
});

app.get("/api/assessments", requireStudentAuth, (req, res) => {
  const userBranch = req.userBranch || getUserBranchFromRequest(req);
  db.all(
    `SELECT * FROM assessments WHERE (branch = ? OR branch = 'مشترك') ORDER BY created_at DESC`,
    [userBranch],
    async (err, rows) => {
      if (err) {
        return res.status(500).json({ success: false, message: "خطأ في جلب التقييمات" });
      }
      const assessments = await Promise.all(
        (rows || []).map(async (row) => {
          let signedFileUrl = null;
          try {
            if (row.fileUrl && !row.fileUrl.startsWith("/uploads/") && !row.fileUrl.startsWith("http")) {
              signedFileUrl = await getSignedFileUrl(row.fileUrl);
            } else {
              signedFileUrl = row.fileUrl;
            }
          } catch (e) {
            signedFileUrl = null;
          }
          return {
            ...row,
            fileUrl: signedFileUrl,
            subjectKey: normalizeSubjectKey(row.subjectKey),
            subjectName: getSubjectLabel(row.subjectKey, row.branch, row.subjectName),
            subjectGroup: row.subjectGroup || getSubjectGroup(row.subjectKey, row.branch),
          };
        }),
      );
      res.status(200).json({ success: true, assessments });
    },
  );
});

// 9. جلب شهادات الطالب
app.get("/api/certificates", requireStudentAuth, (req, res) => {
  const phone = req.studentPhone;
  db.all(
    `SELECT id, name, points, rank_title, cert_number, issued_at FROM certificates WHERE phone = ? ORDER BY issued_at DESC`,
    [phone],
    (err, rows) => {
      if (err) {
        return res
          .status(500)
          .json({ success: false, message: "خطأ في جلب الشهادات" });
      }
      res.status(200).json({ success: true, certificates: rows });
    },
  );
});

// 10. جلب المواد حسب الفرع (عام / أزهر)
app.get("/api/subjects", requireStudentSession, (req, res) => {
  const userBranch = req.userBranch || getUserBranchFromRequest(req);

  const groups = Object.fromEntries(
    Object.entries(require("./subjects.js").CATALOG[userBranch] || {}).map(
      ([groupKey, group]) => [
        groupKey,
        {
          label: group.label,
          subjects: group.subjects.reduce((acc, subject) => {
            acc[subject.key] = subject.label;
            return acc;
          }, {}),
        },
      ],
    ),
  );
  res.status(200).json({
    success: true,
    subjects: getSubjectsForBranch(userBranch),
    groups,
    branch: userBranch,
  });
});

// ========================================
// 11. نظام التحقق بالبريد (OTP) قبل التسجيل
// ========================================

// فحص ما إذا كان رقم الهاتف مسجلاً مسبقاً
// اتقفل: كان بيسمح لأي حد يعرف إذا كان رقم موبايل متسجل على المنصة (تعداد أرقام).
app.post("/api/check-phone", authLimiter, (req, res) => {
  return res.status(410).json({
    success: false,
    code: "PHONE_CHECK_RETIRED",
    message: "هذا الطلب لم يعد متاحاً. أنشئ حسابك مباشرة وسيخبرك النظام إذا كان الرقم مسجلاً.",
  });
});

function persistOtpVerification(email, res) {
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  db.run(
    `INSERT INTO otp_verifications (email, expires_at) VALUES (?, ?) ON CONFLICT (email) DO UPDATE SET expires_at = EXCLUDED.expires_at RETURNING email`,
    [email, expiresAt],
    (verificationErr) => {
      if (verificationErr) {
        console.log("تعذر حفظ تحقق البريد:", verificationErr.message);
        return res.status(503).json({
          success: false,
          code: "DATABASE_UNAVAILABLE",
          message: "تعذر حفظ التحقق حالياً، حاول مرة أخرى",
        });
      }
      verifiedOtpEmails[email] = expiresAt.getTime();
      return res.status(200).json({ success: true, message: "تم التحقق بنجاح" });
    },
  );
}

// إرسال رمز التحقق (OTP) إلى البريد الإلكتروني
app.post("/api/send-otp", otpLimiter, (req, res) => {
  const email = normalizeText(req.body.email);
  const phone = normalizeText(req.body.phone);

  if (!email || !isValidEmail(email)) {
    return res
      .status(400)
      .json({ success: false, message: "البريد الإلكتروني غير صحيح" });
  }

  const generateAndSend = () => {
    const code = generateOtpCode();
    const expires = Date.now() + 5 * 60 * 1000;
    const expiresAt = new Date(expires);
    otpStore[email] = { code, expires };

    db.run(`DELETE FROM otp_codes WHERE email = ?`, [email], (deleteErr) => {
      if (deleteErr) console.log("خطأ في حذف رموز OTP القديمة:", deleteErr);
    });

    db.run(
      `INSERT INTO otp_codes (email, code, expires_at) VALUES (?, ?, ?)`,
      [email, code, expiresAt],
      async (dbErr) => {
        if (dbErr) console.log("خطأ في حفظ الرمز في قاعدة البيانات:", dbErr);

        const mailResult = await sendOtpEmail(email, code);
        if (!mailResult.success) {
          return res.status(503).json({
            success: false,
            code: "EMAIL_UNAVAILABLE",
            message: "تعذر إرسال رمز التحقق إلى البريد الإلكتروني حالياً. حاول مرة أخرى بعد ضبط إعدادات البريد.",
          });
        }

        res
          .status(200)
          .json({ success: true, message: "تم إرسال رمز التحقق إلى بريدك" });
      },
    );
  };

  if (phone) {
    if (!isValidPhone(phone)) {
      return res
        .status(400)
        .json({ success: false, message: "رقم الهاتف غير صحيح" });
    }

    db.get(`SELECT id FROM users WHERE phone = ?`, [phone], (err, row) => {
      if (err) {
        return generateAndSend();
      }
      if (row) {
        return res
          .status(400)
          .json({ success: false, message: "رقم الهاتف مسجل مسبقاً!" });
      }
      generateAndSend();
    });
  } else {
    generateAndSend();
  }
});

// التحقق من الرمز (OTP)
app.post("/api/verify-otp", otpLimiter, (req, res) => {
  const email = normalizeText(req.body.email);
  const code = normalizeText(req.body.code);

  if (!email || !code) {
    return res
      .status(400)
      .json({ success: false, message: "البريد والرمز مطلوبان" });
  }

  const stored = otpStore[email];
  if (stored) {
    if (Date.now() > stored.expires) {
      delete otpStore[email];
      return res.status(400).json({
        success: false,
        message: "انتهت صلاحية الرمز، أرسل رمزاً جديداً",
      });
    }
    if (stored.code === code) {
      delete otpStore[email];
      db.run(`DELETE FROM otp_codes WHERE email = ? AND code = ?`, [
        email,
        code,
      ]);
      return persistOtpVerification(email, res);
    }
  }

  db.get(
    `SELECT code, expires_at FROM otp_codes WHERE email = ? ORDER BY id DESC LIMIT 1`,
    [email],
    (err, row) => {
      if (err || !row) {
        return res
          .status(400)
          .json({ success: false, message: "لم يتم إرسال رمز لهذا البريد" });
      }
      if (Number.isNaN(new Date(row.expires_at).getTime()) || Date.now() > new Date(row.expires_at).getTime()) {
        return res.status(400).json({
          success: false,
          message: "انتهت صلاحية الرمز، أرسل رمزاً جديداً",
        });
      }
      if (row.code !== code) {
        return res
          .status(400)
          .json({ success: false, message: "الرمز غير صحيح!" });
      }
      db.run(`DELETE FROM otp_codes WHERE email = ? AND code = ?`, [
        email,
        code,
      ]);
      return persistOtpVerification(email, res);
    },
  );
});

// 12. عرض/تحميل شهادة PDF (صفحة أنيقة قابلة للطباعة/الحفظ)
app.get("/api/certificate-pdf/:id", requireStudentAuth, (req, res) => {
  const certId = Number(req.params.id);
  if (!Number.isInteger(certId) || certId <= 0) return res.status(400).send("معرف الشهادة غير صالح");
  db.get(`SELECT * FROM certificates WHERE id = ? AND phone = ?`, [certId, req.studentPhone], (err, cert) => {
    if (err || !cert) {
      return res.status(404).send("الشهادة غير موجودة");
    }

    const issuedDate = new Date(cert.issued_at).toLocaleDateString("ar-EG", {
      year: "numeric",
      month: "long",
      day: "numeric",
    });

    const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8">
<title>شهادة - ${escapeHtmlServer(cert.name)}</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Segoe UI', Tahoma, Arial, sans-serif; background: #e2e8f0; display: flex; justify-content: center; align-items: center; min-height: 100vh; padding: 20px; }
  .certificate {
    width: 800px; max-width: 100%; background: #fff; border-radius: 20px; padding: 50px;
    text-align: center; border: 8px solid #f59e0b; box-shadow: 0 20px 50px rgba(0,0,0,0.2); position: relative;
  }
  .certificate:before { content: ''; position: absolute; top: 12px; left: 12px; right: 12px; bottom: 12px; border: 2px solid #f59e0b; border-radius: 12px; pointer-events: none; }
  .platform { color: #2563eb; font-weight: bold; font-size: 16px; margin-bottom: 10px; }
  .title { font-size: 40px; color: #f59e0b; font-weight: 800; margin: 10px 0; }
  .sub { color: #64748b; margin-bottom: 25px; }
  .name { font-size: 28px; color: #0f172a; font-weight: 800; margin: 15px 0; border-bottom: 3px solid #e2e8f0; display: inline-block; padding: 0 30px 10px; }
  .rank { font-size: 22px; color: #2563eb; font-weight: 700; margin: 15px 0; }
  .points { font-size: 16px; color: #334155; margin: 10px 0; }
  .footer { display: flex; justify-content: space-between; margin-top: 40px; font-size: 13px; color: #64748b; }
  .cert-num { font-size: 12px; color: #94a3b8; margin-top: 20px; }
  @media print { body { background: #fff; padding: 0; } .certificate { box-shadow: none; border-width: 6px; } }
</style>
</head>
<body>
  <div class="certificate">
 <div class="platform"> منصة دكتور مستقبلي</div>
    <div class="title">شهادة تقدير</div>
    <div class="sub">تُمنح هذه الشهادة إلى</div>
    <div class="name">${escapeHtmlServer(cert.name)}</div>
 <div class="rank"> ${escapeHtmlServer(cert.rank_title)}</div>
 <div class="points">بإجمالي نقاط: <strong>${escapeHtmlServer(cert.points)}</strong> </div>
    <div class="footer">
      <div>تاريخ الإصدار: ${escapeHtmlServer(issuedDate)}</div>
 <div>دكتور مستقبلي </div>
    </div>
    <div class="cert-num">رقم الشهادة: ${escapeHtmlServer(cert.cert_number)}</div>
  </div>
</body>
</html>`;

    res.send(html);
  });
});

// 13. المعلم الذكي (Chatbot) - من Backend آمن
// ========================================
// لا توجد مفاتيح AI في الـFrontend. المفتاح الوحيد المستخدم هو GEMINI_API_KEY
// من متغيرات البيئة. لو مش مضبوط، البوت بيرد من محتوى المنصة (المذكرات/الامتحانات) فقط.
// يبحث عن دروس/مذكرات حقيقية في قاعدة البيانات لها علاقة بسؤال الطالب
// عشان رد الشات بوت يكون مبني على محتوى المنصة الفعلي وليس رد عام فاضي
function findRelatedContent(question, branch) {
  return new Promise((resolve) => {
    const words = String(question)
      .replace(/[؟!\.\,\?]/g, " ")
      .split(/\s+/)
      .map((w) => w.trim())
      .filter((w) => w.length >= 3)
      .slice(0, 6);

    if (words.length === 0) return resolve({ notes: [], lessons: [] });

    const likeClauses = words.map(() => `title LIKE ?`).join(" OR ");
    const likeParams = words.map((w) => `%${w}%`);

    db.all(
      `SELECT title, subjectName, aiDraft FROM notes WHERE (branch = ? OR branch = 'مشترك') AND isDraft = 0 AND (${likeClauses}) LIMIT 3`,
      [branch, ...likeParams],
      (err, noteRows) => {
        const notes = err ? [] : noteRows || [];

        const lessonLikeClauses = words
          .map(() => `lessonTitle LIKE ?`)
          .join(" OR ");
        db.all(
          `SELECT lessonTitle, subjectName FROM exams WHERE (branch = ? OR branch = 'مشترك') AND (${lessonLikeClauses}) LIMIT 3`,
          [branch, ...likeParams],
          (err2, lessonRows) => {
            resolve({ notes, lessons: err2 ? [] : lessonRows || [] });
          },
        );
      },
    );
  });
}

// ====== بحث المنصة + استرجاع محتوى للمعلم الذكي ======
function searchTokens(text) {
  return String(text || "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 3)
    .slice(0, 8);
}

async function retrievePlatformContent(question, branch) {
  const userBranch = normalizeBranch(branch);
  const tokens = searchTokens(question);
  if (!tokens.length) return { notes: [], exams: [] };
  const noteScores = new Map();
  const examScores = new Map();
  const branchClause = "(branch = ? OR branch = 'مشترك' OR branch IS NULL OR branch = '')";
  for (const token of tokens) {
    const like = "%" + token + "%";
    const foundNotes = await pgAll(
      `SELECT id, title, subjectName, subjectKey, branch, size, fileUrl FROM notes
        WHERE (isDraft IS NULL OR isDraft = 0)
          AND ${branchClause}
          AND (title ILIKE ? OR subjectName ILIKE ? OR COALESCE(aiDraft, '') ILIKE ?)
        ORDER BY created_at DESC LIMIT 3`,
      [userBranch, like, like, like],
    );
    (foundNotes || []).forEach((row) => {
      const titleHit = String(row.title || "").toLowerCase().includes(token.toLowerCase()) ? 3 : 0;
      const subjectHit = String(row.subjectName || "").toLowerCase().includes(token.toLowerCase()) ? 2 : 0;
      const score = (noteScores.get(row.id)?.score || 0) + titleHit + subjectHit + 1 + (row.branch === userBranch ? 1 : 0);
      noteScores.set(row.id, { row, score });
    });
    const foundExams = await pgAll(
      `SELECT id, lessonTitle, subjectName, subjectKey, branch FROM exams
        WHERE ${branchClause}
          AND (lessonTitle ILIKE ? OR subjectName ILIKE ? OR COALESCE(content, '') ILIKE ?)
        ORDER BY created_at DESC LIMIT 3`,
      [userBranch, like, like, like],
    );
    (foundExams || []).forEach((row) => {
      const titleHit = String(row.lessonTitle || "").toLowerCase().includes(token.toLowerCase()) ? 3 : 0;
      const subjectHit = String(row.subjectName || "").toLowerCase().includes(token.toLowerCase()) ? 2 : 0;
      const score = (examScores.get(row.id)?.score || 0) + titleHit + subjectHit + 1 + (row.branch === userBranch ? 1 : 0);
      examScores.set(row.id, { row, score });
    });
  }
  const byScore = (a, b) => b.score - a.score;
  return {
    notes: [...noteScores.values()].sort(byScore).slice(0, 4).map((item) => item.row),
    exams: [...examScores.values()].sort(byScore).slice(0, 3).map((item) => item.row),
  };
}

// بحث عام في المذكرات والامتحانات المنشورة
app.get("/api/search", (req, res) => {
  const query = normalizeText(req.query.q || "").slice(0, 120);
  if (query.length < 2) {
    return res.status(200).json({ success: true, query, results: [] });
  }
  const like = "%" + query.replace(/[%_]/g, " ") + "%";
  const branch = normalizeBranch(req.query.branch);
  db.all(
    `SELECT id, title, subjectName, ownerName, size, fileUrl FROM notes
      WHERE (isDraft IS NULL OR isDraft = 0)
        AND (branch = ? OR branch = 'مشترك' OR branch IS NULL OR branch = '')
        AND (title ILIKE ? OR subjectName ILIKE ? OR COALESCE(aiDraft, '') ILIKE ? OR COALESCE(size, '') ILIKE ?)
      ORDER BY created_at DESC LIMIT 15`,
    [branch, like, like, like, like],
    (notesErr, notes) => {
      db.all(
        `SELECT id, lessonTitle, subjectName FROM exams
          WHERE (lessonTitle ILIKE ? OR subjectName ILIKE ? OR COALESCE(content, '') ILIKE ?)
            AND (branch = ? OR branch = 'مشترك' OR branch IS NULL OR branch = '')
          ORDER BY created_at DESC LIMIT 15`,
        [like, like, like, branch],
        (examsErr, exams) => {
          const results = [];
          (notes || []).forEach((note) => {
            results.push({
              type: "memo",
              title: note.title,
              subject: note.subjectName || "",
              meta: note.size || "",
              link: "notes.html",
              // رابط الملف الحقيقي متاح للطلاب المسجلين بس من /api/notes.
              url: "",
            });
          });
          (exams || []).forEach((exam) => {
            results.push({
              type: "exam",
              title: exam.lessonTitle,
              subject: exam.subjectName || "",
              meta: "امتحان تفاعلي",
              link: "exams.html",
              url: "",
            });
          });
          res.status(200).json({ success: true, query, results });
        },
      );
    },
  );
});

app.post("/api/chat", chatLimiter, async (req, res) => {
  const question = normalizeText(req.body.question);
  if (!question) {
    return res.status(400).json({ success: false, message: "السؤال مطلوب" });
  }
  if (question.length > 1500) {
    return res.status(400).json({ success: false, message: "السؤال طويل جداً، اختصره شوية" });
  }

  const userBranch = normalizeBranch(req.body.branch);
  const geminiKey = normalizeText(process.env.GEMINI_API_KEY);

  // سياق مختصر من نفس المحادثة (آخر ٦ رسائل) عشان أسئلة المتابعة زي «لخصه» تتفهم
  const history = (Array.isArray(req.body.history) ? req.body.history : [])
    .filter((turn) => turn && (turn.role === "user" || turn.role === "assistant") && normalizeText(turn.content))
    .slice(-6)
    .map((turn) => ({
      role: turn.role === "user" ? "الطالب" : "المعلم",
      content: normalizeText(turn.content).slice(0, 1200),
    }));
  const historyText = history.length
    ? `\n\nمحادثة سابقة مختصرة (للسياق فقط، لا تكررها):\n${history.map((turn) => `${turn.role}: ${turn.content}`).join("\n")}`
    : "";

  const buildSources = (found) => [
    ...found.notes.map((note) => ({
      type: "memo",
      title: note.title,
      subject: note.subjectName || "",
      // مش بنبعت رابط الملف الخام للزوار؛ صفحة المذكرات بتطلب تسجيل الدخول وتجيب الرابط.
      url: note.fileUrl ? "notes.html" : "",
      link: "notes.html",
    })),
    ...found.exams.map((exam) => {
      const examLink = exam.subjectKey ? `exams.html?subject=${encodeURIComponent(exam.subjectKey)}` : "exams.html";
      return {
        type: "exam",
        title: exam.lessonTitle,
        subject: exam.subjectName || "",
        url: examLink,
        link: examLink,
      };
    }),
  ];

  const sourcesToLines = (sources) =>
    sources.map((item) =>
      item.type === "memo"
        ? `• مذكرة: ${item.title}${item.subject ? " — " + item.subject : ""}${item.url ? "\n  " + item.url : ""}`
        : `• امتحان: ${item.title}${item.subject ? " — " + item.subject : ""}\n  ${item.url || "exams.html"}`,
    );

  // مفيش مفتاح: نرد من محتوى المنصة نفسه (المذكرات/الامتحانات) بس
  if (!geminiKey) {
    try {
      const found = await retrievePlatformContent(question, userBranch);
      const sources = buildSources(found);
      if (!sources.length) {
        return res.status(200).json({
          success: true,
          mode: "retrieval",
          reply: "مفيش مذكرة أو امتحان على المنصة فيه الكلام ده لحد الآن. جرّب تكتب اسم الدرس أو المادة (مثال: الغلاف الجوي، النحو).",
          sources: [],
        });
      }
      return res.status(200).json({
        success: true,
        mode: "retrieval",
        reply: `لقيت دي على المنصة:\n\n${sourcesToLines(sources).join("\n")}`,
        sources,
      });
    } catch (error) {
      return res.status(200).json({
        success: true,
        mode: "retrieval",
        reply: "مش قادر أوصل لمحتوى المنصة دلوقتي، جرّب تاني بعد شوية.",
        sources: [],
      });
    }
  }

  try {
    const related = await retrievePlatformContent(question, userBranch);
    const sources = buildSources(related);
    const contextText =
      related.notes.length || related.exams.length
        ? `محتوى منشور فعلياً على المنصة قد يفيد في الإجابة:\n${related.notes
            .map((note) => `- مذكرة: ${note.title} (${note.subjectName || ""})`)
            .join("\n")}\n${related.exams
            .map((lesson) => `- امتحان: ${lesson.lessonTitle} (${lesson.subjectName || ""})`)
            .join("\n")}`
        : "لا يوجد محتوى منشور مطابق مباشرة على المنصة لهذا السؤال.";

    const prompt = `أنت دكتور مستقبلي، معلم مصري خبير للمرحلة الثانوية. فرع الطالب: ${userBranch}.\n\n${contextText}${historyText}\n\nسؤال الطالب الحالي: ${question}\n\nأجب بالعربية ببساطة ودقة. استخدم نص عادي بدون رموز ماركداون (ممنوع ** أو ###). لو استخدمت محتوى من المنصة اذكر اسم المذكرة أو الدرس. لا تخترع مصادر غير موجودة. لو السؤال الحالي إشارة للي قبله (زي «لخصه» أو «اديني مثال») جاوب بناءً على المحادثة السابقة.`;
    const gemini = await callGeminiInteractions(geminiKey, prompt);

    if (gemini.ok && gemini.text) {
      return res.status(200).json({ success: true, mode: "ai", reply: gemini.text, sources });
    }

    const lines = sourcesToLines(sources);
    if (gemini.reason === "busy") {
      return res.status(200).json({
        success: true,
        mode: "busy",
        reply: lines.length
          ? `المعلم مشغول دلوقتي، جرّب تاني بعد لحظة.\n\nوفي أقرب حاجة على المنصة:\n${lines.join("\n")}`
          : "المعلم مشغول دلوقتي، جرّب تاني بعد لحظة.",
        sources,
      });
    }

    return res.status(200).json({
      success: true,
      mode: "retrieval",
      reply: lines.length
        ? `المعلم مشغول دلوقتي، جرّب تاني بعد لحظة.\n\nوفي أقرب حاجة على المنصة:\n${lines.join("\n")}`
        : "المعلم مشغول دلوقتي، جرّب تاني بعد لحظة.",
      sources,
    });
  } catch (error) {
    console.log("خطأ في المعلم الذكي:", error.message);
    return res.status(200).json({
      success: true,
      mode: "error",
      reply: "المعلم مشغول دلوقتي، جرّب تاني بعد لحظة.",
      sources: [],
    });
  }
});

// ========================================
// رسائل الدعم والملاحظات من الطلبة
// ========================================
const supportLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "بعثت رسائل كتير، حاول تاني بعد شوية" },
});

app.post("/api/support", supportLimiter, (req, res) => {
  const name = normalizeText(req.body && req.body.name).slice(0, 80);
  const message = normalizeText(req.body && req.body.message).slice(0, 2000);
  const contact = normalizeText(req.body && req.body.contact).slice(0, 120);
  const page = normalizeText(req.body && req.body.page).slice(0, 200);
  if (name.length < 2 || message.length < 5) {
    return res.status(400).json({ success: false, message: "اكتب اسمك والرسالة الأول" });
  }
  db.run(
    `INSERT INTO support_messages (name, message, contact, page) VALUES (?, ?, ?, ?)`,
    [name, message, contact, page],
    function (err) {
      if (err) {
        return res.status(500).json({ success: false, message: "تعذر إرسال الرسالة، حاول تاني" });
      }
      res.status(200).json({ success: true, id: this.lastID });
    },
  );
});

app.get("/api/admin/support", requireAdmin, (req, res) => {
  db.all(`SELECT * FROM support_messages ORDER BY created_at DESC LIMIT 300`, [], (err, rows) => {
    if (err) return res.status(500).json({ success: false, message: "تعذر جلب الرسائل" });
    res.status(200).json({ success: true, messages: rows || [] });
  });
});

app.post("/api/admin/support/status", requireAdmin, (req, res) => {
  const id = Number(req.body && req.body.id);
  const status = normalizeText(req.body && req.body.status) === "done" ? "done" : "new";
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ success: false, message: "معرف الرسالة غير صالح" });
  }
  db.run(`UPDATE support_messages SET status = ? WHERE id = ?`, [status, id], function (err) {
    if (err) return res.status(500).json({ success: false, message: "تعذر تحديث الرسالة" });
    res.status(200).json({ success: true });
  });
});


// ============================================================
// تصحيح المقالي بالـAI — يقيّم الفكرة مش يطابقها بنموذج
// الراوت محمي (طالب مسجّل) + rate-limited، ولو مفيش مفتاح AI بيرد برسالة واضحة
// التصحيح بيتخزن في قاعدة البيانات، فنفس الإجابة بترجع فوراً في المرة الجاية
// ============================================================
const essayGradeLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.studentPhone || req.ip || "anon"),
  message: { success: false, message: "طلبات كثيرة جداً، استنى شوية وجرّب تاني" },
});

// درجة السؤال المقالي الافتراضية في تقييمات العلوم (الجدول مفيهوش عمود درجات).
const ESSAY_DEFAULT_MAX = 5;
// لو غيّرنا شكل الطلب للموديل، بنغيّر النسخة دي عشان الكاش القديم ميتستخدمش.
const ESSAY_PROMPT_VERSION = "essay-v3";

// بنستخرج أول كائن JSON من رد الموديل (بيرجّع ساعات ```json ... ```)
function extractJsonObject(text) {
  const raw = String(text || "");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch (error) {
    return null;
  }
}

function extractJsonArray(text) {
  const raw = String(text || "");
  const start = raw.indexOf("[");
  const end = raw.lastIndexOf("]");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed : null;
  } catch (error) {
    return null;
  }
}

function clampScore(value, max) {
  const n = Number(value);
  const top = Math.max(1, Math.round(Number(max) || 100));
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(top, Math.round(n)));
}

function toLines(value) {
  const arr = Array.isArray(value) ? value : value ? [value] : [];
  return arr
    .map((item) => normalizeText(String(item || "")))
    .filter(Boolean)
    .slice(0, 8);
}

function essayCacheKey(parts) {
  return crypto.createHash("sha256").update(parts.map((part) => String(part || "")).join("\u0000")).digest("hex");
}

async function loadScienceQuestion(unit, number) {
  try {
    return await pgGet(`SELECT unit, number, text, answer, note FROM science_questions WHERE unit = ? AND number = ?`, [unit, number]);
  } catch (error) {
    return null;
  }
}

// آخر تصحيح محفوظ لسؤال معيّن للطالب نفسه (عشان يظهر تاني لما يرجع للسؤال).
app.get("/api/essay-grade", requireStudentAuth, async (req, res) => {
  const unit = Number(req.query.unit);
  const number = Number(req.query.number);
  if (!Number.isInteger(unit) || unit <= 0 || !Number.isInteger(number) || number <= 0) {
    return res.status(400).json({ success: false, message: "رقم الوحدة والسؤال مطلوبين" });
  }
  try {
    const row = await pgGet(
      `SELECT score, max_score, payload FROM ai_essay_grades
        WHERE phone = ? AND unit = ? AND number = ?
        ORDER BY created_at DESC LIMIT 1`,
      [req.studentPhone, unit, number],
    );
    if (!row || !row.payload) return res.status(200).json({ success: true, grade: null });
    return res.status(200).json({
      success: true,
      grade: Object.assign(
        { score: Number(row.score), maxScore: Number(row.max_score), cached: true },
        row.payload && typeof row.payload === "object" ? row.payload : {},
      ),
    });
  } catch (error) {
    return res.status(200).json({ success: true, grade: null });
  }
});

app.post("/api/essay-grade", requireStudentAuth, essayGradeLimiter, async (req, res) => {
  const unit = Number(req.body.unit);
  const number = Number(req.body.number);
  const answer = normalizeText(req.body.answer).slice(0, 6000);
  let question = normalizeText(req.body.question).slice(0, 2000);
  let modelAnswer = normalizeText(req.body.modelAnswer).slice(0, 3000);
  let subject = normalizeText(req.body.subject).slice(0, 80);
  let maxScore = clampScore(req.body.maxScore, 100);

  // لو المتصفح بعت رقم السؤال، السؤال ونموذج الإجابة بييجوا من قاعدة البيانات
  // (مش من المتصفح) عشان مفيش حد يعدّل النموذج ويجيب درجة أعلى.
  const hasQuestionRef = Number.isInteger(unit) && unit > 0 && Number.isInteger(number) && number > 0;
  const dbQuestion = hasQuestionRef ? await loadScienceQuestion(unit, number) : null;
  if (dbQuestion) {
    question = normalizeText(dbQuestion.text) || question;
    modelAnswer = normalizeText(dbQuestion.answer) || modelAnswer;
    if (!subject) subject = "علوم";
  }
  if (!maxScore) maxScore = dbQuestion ? ESSAY_DEFAULT_MAX : 100;

  if (!question) {
    return res.status(400).json({ success: false, message: "السؤال مطلوب" });
  }
  if (answer.length < 15) {
    return res.status(400).json({
      success: false,
      code: "ANSWER_TOO_SHORT",
      message: "اكتب إجابة أطول شوية (١٥ حرف على الأقل) عشان نقدر نقيّمها.",
    });
  }

  const cacheKey = essayCacheKey([
    ESSAY_PROMPT_VERSION,
    dbQuestion ? `q:${unit}:${number}` : `t:${question}`,
    modelAnswer,
    String(maxScore),
    answer,
  ]);

  let cached = null;
  try {
    cached = await pgGet(`SELECT score, max_score, payload FROM ai_essay_grades WHERE cache_key = ?`, [cacheKey]);
  } catch (cacheErr) {
    cached = null;
  }
  if (cached && cached.payload) {
    const cachedAward = dbQuestion
      ? await awardScienceEssayPoints(req.studentPhone, unit, number, Number(cached.score), Number(cached.max_score || maxScore))
      : { pointsAwarded: 0, newPoints: null };
    return res.status(200).json(
      Object.assign({ success: true, cached: true }, cached.payload, {
        score: Number(cached.score),
        maxScore: Number(cached.max_score || maxScore),
        outOf: Number(cached.max_score || maxScore),
        pointsAwarded: cachedAward.pointsAwarded,
        newPoints: cachedAward.newPoints,
      }),
    );
  }

  const geminiKey = normalizeText(process.env.GEMINI_API_KEY);
  if (!geminiKey) {
    return res.status(503).json({
      success: false,
      code: "AI_NOT_CONFIGURED",
      message:
        "التصحيح بالـAI مش مفعّل على المنصة دلوقتي (مفتاح الذكاء الاصطناعي مش مضبوط). راجع إجابتك بنفسك من النموذج، وجرّب تاني بعد شوية.",
    });
  }

  const prompt = [
    "انت مصحح أسئلة مقالية في مادة " + (subject || "علوم") + " لطالب أولى ثانوي في مصر.",
    "المطلوب: قيّم فكرة إجابة الطالب وفهمه، مش تطابق لفظي مع النموذج.",
    "لو الطالب قال نفس المعنى بكلمات تانية، اعتبرها صح. لو ناقص عنصر أساسي، قوله إيه الناقص.",
    "قبل ما تحكم إن عنصر ناقص، دوّر عليه بمعناه مش بلفظه: الماء = الغلاف المائي، الهواء = الغلاف الجوي، اليابس/التربة = الغلاف الصخري، الكائنات الحية = الغلاف الحيوي.",
    "لو فيه نموذج إجابة تحت، التزم بعناصره: أي عنصر أساسي في النموذج مش موجود في إجابة الطالب لازم يظهر في قائمة الناقص.",
    "متجاملش ومتقسّيش: الدرجة تعكس الفهم الحقيقي، والدرجة النهائية من " + maxScore + ".",
    "",
    "السؤال:",
    question,
    modelAnswer ? "\nالإجابة النموذجية (المرجع الأساسي):\n" + modelAnswer : "\nمفيش نموذج إجابة متاح — قيّم على أساس صحة المحتوى العلمي.",
    "",
    "إجابة الطالب:",
    answer,
    "",
    "رجّع JSON بس، من غير أي كلام قبله أو بعده، بالشكل ده بالظبط:",
    '{"score": رقم من 0 لـ ' + maxScore + ', "verdict": "جملة واحدة تقييم", "correct": ["نقاط صح في إجابة الطالب"], "missing": ["نقاط ناقصة أو غلط"], "improve": ["خطوات محددة يحسّن بيها الإجابة"]}',
    "خلي كل قائمة من ١ لـ ٤ عناصر، وبالعربي المصري البسيط.",
  ]
    .filter(Boolean)
    .join("\n");

  const result = await callGeminiInteractions(geminiKey, prompt);
  if (!result.ok) {
    return res.status(503).json({
      success: false,
      code: result.reason === "busy" ? "AI_BUSY" : "AI_ERROR",
      message: "المصحح الذكي مشغول دلوقتي، جرّب تاني بعد لحظات.",
    });
  }

  const parsed = extractJsonObject(result.text);
  const score = parsed ? clampScore(parsed.score, maxScore) : null;
  if (!parsed || score === null) {
    return res.status(200).json({
      success: true,
      degraded: true,
      score: null,
      maxScore,
      outOf: maxScore,
      verdict: normalizeText(result.text).slice(0, 800),
      correct: [],
      missing: [],
      improve: [],
      message: "المصحح رجّع ملاحظات مش منظمة، دي ملاحظاته الخام.",
    });
  }

  const payload = {
    verdict: normalizeText(String(parsed.verdict || "")).slice(0, 400),
    correct: toLines(parsed.correct),
    missing: toLines(parsed.missing),
    improve: toLines(parsed.improve),
    model: result.model || null,
  };

  // التخزين في الداتابيز: نفس الإجابة بترجع فوراً من غير استدعاء جديد للموديل.
  try {
    await pgRun(
      `INSERT INTO ai_essay_grades (cache_key, phone, unit, number, score, max_score, payload)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (cache_key) DO UPDATE
         SET score = EXCLUDED.score, max_score = EXCLUDED.max_score, payload = EXCLUDED.payload`,
      [cacheKey, req.studentPhone, dbQuestion ? unit : null, dbQuestion ? number : null, score, maxScore, JSON.stringify(payload)],
    );
  } catch (storeErr) {
    console.log("تعذر تخزين تصحيح المقالي:", storeErr && storeErr.message);
  }

  const award = dbQuestion
    ? await awardScienceEssayPoints(req.studentPhone, unit, number, score, maxScore)
    : { pointsAwarded: 0, newPoints: null };

  return res.status(200).json(
    Object.assign(
      { success: true, cached: false, score, maxScore, outOf: maxScore, pointsAwarded: award.pointsAwarded, newPoints: award.newPoints },
      payload,
    ),
  );
});

// ============================================================
// تقييمات العلوم التفاعلية (الوحدة الأولى والثانية)
// جدول الأسئلة: science_questions / تقدم الطالب: science_progress
// آخر مكان وقف عنده: science_state
// ============================================================
const scienceAnswerLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 400,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "طلبات كثيرة جداً، استنى شوية وجرّب تاني" },
});

const SCIENCE_UNITS = {
  1: { title: "الوحدة الأولى", weeks: "الأسابيع ١ – ٩" },
  2: { title: "الوحدة الثانية", weeks: "الأسابيع ١٠ – ١٣" },
};
const SCIENCE_POINTS_PER_CORRECT = 2;
// المقالي: ٣ نقاط مرة واحدة لكل سؤال لو الـAI اداه ٦٠٪ أو أكتر.
const SCIENCE_ESSAY_POINTS = 3;
const SCIENCE_ESSAY_PASS_RATIO = 0.6;

function scienceUnitLabel(unit) {
  return SCIENCE_UNITS[unit] ? SCIENCE_UNITS[unit].title : "وحدة " + unit;
}

function isScienceMcq(question) {
  const options = question && question.options;
  const keys = options && typeof options === "object" ? Object.keys(options) : [];
  return question && question.type === "mcq" && keys.length >= 2;
}

// الأسئلة اللي السيرفر بيبعتها للمتصفح: من غير الإجابة الصحيحة للاختيار.
function scienceQuestionForClient(question) {
  const mcq = isScienceMcq(question);
  return {
    n: Number(question.number),
    week: question.week === null || question.week === undefined ? null : Number(question.week),
    lesson: question.lesson || "",
    type: mcq ? "mcq" : "essay",
    text: question.text || "",
    options: mcq ? question.options : null,
    note: question.note || "",
    answer: mcq ? null : question.answer || "",
  };
}

// نقاط السؤال المقالي: ٣ نقاط مرة واحدة لكل سؤال لو الـAI اداه ٦٠٪ أو أكتر.
// بترجع { pointsAwarded, newPoints } — pointsAwarded = 0 لو اتاخدت قبل كده أو الدرجة أقل.
async function awardScienceEssayPoints(phone, unit, number, score, maxScore) {
  const max = Number(maxScore) || 0;
  const value = Number(score);
  if (!phone || !max || !Number.isFinite(value) || value / max < SCIENCE_ESSAY_PASS_RATIO) {
    return { pointsAwarded: 0, newPoints: null };
  }
  try {
    // لازم يكون فيه صف تقدم للسؤال (ممكن الطالب رفع صورة بس من غير نص).
    await pgRun(
      `INSERT INTO science_progress (phone, unit, number, selected, is_correct) VALUES (?, ?, ?, NULL, NULL) ON CONFLICT (phone, unit, number) DO NOTHING`,
      [phone, unit, number],
    );
    const marked = await pgGet(
      `UPDATE science_progress SET points_awarded = TRUE
        WHERE phone = ? AND unit = ? AND number = ? AND COALESCE(points_awarded, FALSE) = FALSE
        RETURNING number`,
      [phone, unit, number],
    );
    if (!marked) return { pointsAwarded: 0, newPoints: null };
    const updated = await pgGet(
      `UPDATE users SET points = COALESCE(points, 0) + ? WHERE phone = ? RETURNING points`,
      [SCIENCE_ESSAY_POINTS, phone],
    );
    return { pointsAwarded: SCIENCE_ESSAY_POINTS, newPoints: updated ? Number(updated.points) : null };
  } catch (error) {
    console.log("تعذر إضافة نقاط المقالي:", error && error.message);
    return { pointsAwarded: 0, newPoints: null };
  }
}

// ============================================================
// الأسئلة المقالية في الامتحانات: الطالب يكتب إجابته والـAI يصححها
// على الإجابة النموذجية المحفوظة في الامتحان (مش من المتصفح)،
// و٣ نقاط مرة واحدة لو الدرجة ≥ ٦٠٪.
// ============================================================
app.post("/api/exams/:examId/essay", requireStudentAuth, essayGradeLimiter, (req, res) => {
  const examId = Number(req.params.examId);
  const questionIndex = Number(req.body && req.body.questionIndex);
  const answer = normalizeText(req.body && req.body.answer).slice(0, 6000);
  if (!Number.isInteger(examId) || examId <= 0 || !Number.isInteger(questionIndex) || questionIndex < 0) {
    return res.status(400).json({ success: false, message: "بيانات السؤال غير صالحة" });
  }
  if (answer.length < 15) {
    return res.status(400).json({
      success: false,
      code: "ANSWER_TOO_SHORT",
      message: "اكتب إجابة أطول شوية (١٥ حرف على الأقل) عشان نقدر نقيّمها.",
    });
  }

  loadAssessmentExam(examId, async (loadErr, exam, questions) => {
    if (loadErr || !exam) return res.status(404).json({ success: false, message: "الامتحان غير موجود" });
    const question = questions[questionIndex];
    if (!question || question.type !== "essay") {
      return res.status(400).json({ success: false, message: "السؤال ده مش سؤال مقالي" });
    }
    const modelAnswer = normalizeText(question.modelAnswer).slice(0, 3000);
    const maxScore = Number.isFinite(Number(question.points))
      ? Math.max(1, Math.min(10, Math.round(Number(question.points))))
      : 5;

    const cacheKey = essayCacheKey([
      ESSAY_PROMPT_VERSION,
      `q:exam:${examId}:${questionIndex}`,
      modelAnswer,
      String(maxScore),
      answer,
    ]);

    const finish = async (payload, cached, score, effectiveMax) => {
      try {
        await pgRun(
          `INSERT INTO exam_essay_progress (exam_id, phone, question_index, answer_text, score, max_score, verdict, graded_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, NOW())
           ON CONFLICT (exam_id, phone, question_index) DO UPDATE
             SET answer_text = EXCLUDED.answer_text, score = EXCLUDED.score,
                 max_score = EXCLUDED.max_score, verdict = EXCLUDED.verdict, graded_at = NOW()`,
          [examId, req.studentPhone, questionIndex, answer, score, effectiveMax, String((payload && payload.verdict) || "").slice(0, 400)],
        );
      } catch (storeErr) {
        console.log("تعذر تخزين إجابة مقالية:", storeErr && storeErr.message);
      }
      awardExamEssayPoints(examId, req.studentPhone, questionIndex, score, effectiveMax, (award) => {
        return res.status(200).json(
          Object.assign({ success: true, cached }, payload, {
            score,
            maxScore: effectiveMax,
            outOf: effectiveMax,
            modelAnswer,
            pointsAwarded: award.pointsAwarded,
            newPoints: award.newPoints,
          }),
        );
      });
    };

    let cachedRow = null;
    try {
      cachedRow = await pgGet(`SELECT score, max_score, payload FROM ai_essay_grades WHERE cache_key = ?`, [cacheKey]);
    } catch (cacheErr) {
      cachedRow = null;
    }
    if (cachedRow && cachedRow.payload) {
      let cachedPayload = {};
      try {
        cachedPayload = typeof cachedRow.payload === "string" ? JSON.parse(cachedRow.payload) : cachedRow.payload;
      } catch {
        cachedPayload = {};
      }
      return finish(cachedPayload, true, Number(cachedRow.score), Number(cachedRow.max_score || maxScore));
    }

    const geminiKey = normalizeText(process.env.GEMINI_API_KEY);
    if (!geminiKey) {
      return res.status(503).json({
        success: false,
        code: "AI_NOT_CONFIGURED",
        message: "التصحيح بالـAI مش مفعّل على المنصة دلوقتي، راجع إجابتك من النموذج وجرّب بعد شوية.",
      });
    }

    const prompt = [
      "انت مصحح أسئلة مقالية في مادة " + (normalizeText(exam.subjectName) || "المادة") + " لطالب أولى ثانوي في مصر.",
      "المطلوب: قيّم فكرة إجابة الطالب وفهمه، مش تطابق لفظي مع النموذج.",
      "لو الطالب قال نفس المعنى بكلمات تانية، اعتبرها صح. لو ناقص عنصر أساسي، قوله إيه الناقص.",
      "التزم بعناصر الإجابة النموذجية: أي عنصر أساسي فيها مش موجود في إجابة الطالب لازم يظهر في قائمة الناقص.",
      "متجاملش ومتقسّيش: الدرجة تعكس الفهم الحقيقي، والدرجة النهائية من " + maxScore + ".",
      "",
      "السؤال:",
      String(question.q || ""),
      modelAnswer ? "\nالإجابة النموذجية (المرجع الأساسي):\n" + modelAnswer : "",
      "",
      "إجابة الطالب:",
      answer,
      "",
      "رجّع JSON بس، من غير أي كلام قبله أو بعده، بالشكل ده بالظبط:",
      '{"score": رقم من 0 لـ ' + maxScore + ', "verdict": "جملة واحدة تقييم", "correct": ["نقاط صح في إجابة الطالب"], "missing": ["نقاط ناقصة أو غلط"], "improve": ["خطوات محددة يحسّن بيها الإجابة"]}',
      "خلي كل قائمة من ١ لـ ٤ عناصر، وبالعربي المصري البسيط.",
    ]
      .filter(Boolean)
      .join("\n");

    const result = await callGeminiInteractions(geminiKey, prompt);
    if (!result.ok) {
      return res.status(503).json({
        success: false,
        code: result.reason === "busy" ? "AI_BUSY" : "AI_ERROR",
        message: "المصحح الذكي مشغول دلوقتي، جرّب تاني بعد لحظات.",
      });
    }
    const parsed = extractJsonObject(result.text);
    const score = parsed ? clampScore(parsed.score, maxScore) : null;
    if (!parsed || score === null) {
      return res.status(200).json({
        success: true,
        degraded: true,
        score: null,
        maxScore,
        outOf: maxScore,
        verdict: normalizeText(result.text).slice(0, 800),
        correct: [],
        missing: [],
        improve: [],
        modelAnswer,
        pointsAwarded: 0,
        newPoints: null,
        message: "المصحح رجّع ملاحظات مش منظمة، دي ملاحظاته الخام.",
      });
    }
    const payload = {
      verdict: normalizeText(String(parsed.verdict || "")).slice(0, 400),
      correct: toLines(parsed.correct),
      missing: toLines(parsed.missing),
      improve: toLines(parsed.improve),
      model: result.model || null,
    };
    try {
      await pgRun(
        `INSERT INTO ai_essay_grades (cache_key, phone, unit, number, score, max_score, payload)
         VALUES (?, ?, NULL, NULL, ?, ?, ?)
         ON CONFLICT (cache_key) DO UPDATE
           SET score = EXCLUDED.score, max_score = EXCLUDED.max_score, payload = EXCLUDED.payload`,
        [cacheKey, req.studentPhone, score, maxScore, JSON.stringify(payload)],
      );
    } catch (storeErr) {
      console.log("تعذر تخزين تصحيح مقالي الامتحان:", storeErr && storeErr.message);
    }
    return finish(payload, false, score, maxScore);
  });
});

app.get("/api/science/overview", requireStudentAuth, (req, res) => {
  const phone = req.studentPhone;
  db.all(
    `SELECT unit, number, type, options FROM science_questions ORDER BY unit, number`,
    [],
    (qErr, questionRows) => {
      if (qErr) {
        return res.status(500).json({ success: false, message: "تعذر تحميل تقييمات العلوم" });
      }
      db.all(
        `SELECT unit, number, selected, is_correct FROM science_progress WHERE phone = ? ORDER BY unit, number`,
        [phone],
        (pErr, progressRows) => {
          if (pErr) {
            return res.status(500).json({ success: false, message: "تعذر تحميل تقدمك في تقييمات العلوم" });
          }
          db.all(
            `SELECT unit, last_number FROM science_state WHERE phone = ?`,
            [phone],
            (sErr, stateRows) => {
              const states = sErr ? [] : stateRows || [];
              db.get(`SELECT points FROM users WHERE phone = ?`, [phone], (uErr, user) => {
                const answeredByUnit = new Map();
                (progressRows || []).forEach((row) => {
                  const unit = Number(row.unit);
                  if (!answeredByUnit.has(unit)) answeredByUnit.set(unit, new Map());
                  answeredByUnit.get(unit).set(Number(row.number), row);
                });

                const units = Object.keys(SCIENCE_UNITS).map((key) => {
                  const unit = Number(key);
                  const rows = (questionRows || []).filter((row) => Number(row.unit) === unit);
                  const answered = answeredByUnit.get(unit) || new Map();
                  let mcq = 0;
                  let essay = 0;
                  let correct = 0;
                  let firstUnanswered = null;
                  rows.forEach((row) => {
                    if (isScienceMcq(row)) mcq += 1;
                    else essay += 1;
                    const record = answered.get(Number(row.number));
                    if (record) {
                      if (record.is_correct === true) correct += 1;
                    } else if (firstUnanswered === null) {
                      firstUnanswered = Number(row.number);
                    }
                  });
                  const saved = states.find((state) => Number(state.unit) === unit);
                  return {
                    unit,
                    title: SCIENCE_UNITS[unit].title,
                    weeks: SCIENCE_UNITS[unit].weeks,
                    total: rows.length,
                    mcq,
                    essay,
                    answered: answered.size,
                    correct,
                    resumeNumber: firstUnanswered,
                    finished: rows.length > 0 && firstUnanswered === null,
                    lastNumber: saved ? Number(saved.last_number) : null,
                  };
                });

                res.status(200).json({
                  success: true,
                  points: uErr || !user ? null : Number(user.points),
                  pointsPerCorrect: SCIENCE_POINTS_PER_CORRECT,
                  units,
                });
              });
            },
          );
        },
      );
    },
  );
});

app.get("/api/science/unit/:unit", requireStudentAuth, (req, res) => {
  const unit = Number(req.params.unit);
  if (!SCIENCE_UNITS[unit]) {
    return res.status(404).json({ success: false, message: "الوحدة غير موجودة" });
  }
  db.all(
    `SELECT unit, number, week, lesson, type, text, options, correct, answer, note FROM science_questions WHERE unit = ? ORDER BY number`,
    [unit],
    (qErr, rows) => {
      if (qErr) {
        return res.status(500).json({ success: false, message: "تعذر تحميل أسئلة الوحدة" });
      }
      db.all(
        `SELECT number, selected, is_correct, essay_text FROM science_progress WHERE phone = ? AND unit = ? ORDER BY number`,
        [req.studentPhone, unit],
        (pErr, progressRows) => {
          if (pErr) {
            return res.status(500).json({ success: false, message: "تعذر تحميل تقدمك في الوحدة" });
          }
          const progress = {};
          (progressRows || []).forEach((row) => {
            progress[String(row.number)] = {
              selected: row.selected === null || row.selected === undefined ? null : String(row.selected),
              correct: row.is_correct === true,
              text: row.essay_text || "",
            };
          });
          res.status(200).json({
            success: true,
            unit,
            title: SCIENCE_UNITS[unit].title,
            weeks: SCIENCE_UNITS[unit].weeks,
            pointsPerCorrect: SCIENCE_POINTS_PER_CORRECT,
            questions: (rows || []).map(scienceQuestionForClient),
            progress,
          });
        },
      );
    },
  );
});

app.post("/api/science/answer", requireStudentAuth, scienceAnswerLimiter, (req, res) => {
  const phone = req.studentPhone;
  const unit = Number(req.body && req.body.unit);
  const number = Number(req.body && req.body.number);
  const rawChoice = req.body && req.body.choice;
  const choice = rawChoice === null || rawChoice === undefined || rawChoice === "" ? null : String(rawChoice);
  if (!SCIENCE_UNITS[unit] || !Number.isInteger(number) || number <= 0) {
    return res.status(400).json({ success: false, message: "بيانات السؤال غير صالحة" });
  }
  db.get(
    `SELECT unit, number, type, text, options, correct, answer FROM science_questions WHERE unit = ? AND number = ?`,
    [unit, number],
    (qErr, question) => {
      if (qErr) {
        return res.status(500).json({ success: false, message: "تعذر تحميل السؤال" });
      }
      if (!question || !String(question.text || "").trim()) {
        return res.status(404).json({ success: false, message: "السؤال غير متاح" });
      }
      const mcq = isScienceMcq(question);
      const touchState = () => {
        db.run(
          `INSERT INTO science_state (phone, unit, last_number, updated_at) VALUES (?, ?, ?, NOW()) ON CONFLICT (phone, unit) DO UPDATE SET last_number = EXCLUDED.last_number, updated_at = NOW()`,
          [phone, unit, number],
          () => {},
        );
      };

      if (!mcq) {
        const essayText =
          req.body && typeof req.body.text === "string" ? req.body.text.slice(0, 4000) : "";
        db.run(
          `INSERT INTO science_progress (phone, unit, number, selected, is_correct, essay_text) VALUES (?, ?, ?, NULL, NULL, ?) ON CONFLICT (phone, unit, number) DO UPDATE SET essay_text = COALESCE(NULLIF(EXCLUDED.essay_text, ''), science_progress.essay_text)`,
          [phone, unit, number, essayText],
          function (insertErr) {
            if (insertErr) {
              return res.status(500).json({ success: false, message: "تعذر تسجيل الإجابة" });
            }
            touchState();
            res.status(200).json({
              success: true,
              kind: "essay",
              correct: null,
              answer: question.answer || "",
              firstTime: this.changes === 1,
            });
          },
        );
        return;
      }

      const optionKeys = Object.keys(question.options || {});
      if (!choice || !optionKeys.includes(choice)) {
        return res.status(400).json({ success: false, message: "اختر إجابة من الاختيارات المتاحة" });
      }
      db.run(
        `INSERT INTO science_progress (phone, unit, number, selected, is_correct) VALUES (?, ?, ?, ?, ?) ON CONFLICT (phone, unit, number) DO NOTHING`,
        [phone, unit, number, choice, choice === question.correct],
        function (insertErr) {
          if (insertErr) {
            return res.status(500).json({ success: false, message: "تعذر تسجيل الإجابة" });
          }
          const firstTime = this.changes === 1;
          touchState();
          db.get(
            `SELECT selected, is_correct FROM science_progress WHERE phone = ? AND unit = ? AND number = ?`,
            [phone, unit, number],
            (readErr, record) => {
              if (readErr || !record) {
                return res.status(500).json({ success: false, message: "تعذر تسجيل الإجابة" });
              }
              const recorded = record.selected === null || record.selected === undefined ? null : String(record.selected);
              const correct = record.is_correct === true;
              const payload = {
                success: true,
                kind: "mcq",
                correct,
                correctKey: String(question.correct || ""),
                selected: recorded,
                firstTime,
                pointsAwarded: 0,
                newPoints: null,
              };
              if (!firstTime || !correct) {
                return res.status(200).json(payload);
              }
              db.get(
                `UPDATE users SET points = COALESCE(points, 0) + ? WHERE phone = ? RETURNING points`,
                [SCIENCE_POINTS_PER_CORRECT, phone],
                (updateErr, updated) => {
                  payload.pointsAwarded = SCIENCE_POINTS_PER_CORRECT;
                  payload.newPoints = updateErr || !updated ? null : Number(updated.points);
                  res.status(200).json(payload);
                },
              );
            },
          );
        },
      );
    },
  );
});

app.post("/api/science/pause", requireStudentAuth, (req, res) => {
  const phone = req.studentPhone;
  const unit = Number(req.body && req.body.unit);
  const number = Number(req.body && req.body.number);
  if (!SCIENCE_UNITS[unit]) {
    return res.status(400).json({ success: false, message: "الوحدة غير صالحة" });
  }
  const lastNumber = Number.isInteger(number) && number > 0 ? number : 1;
  db.run(
    `INSERT INTO science_state (phone, unit, last_number, updated_at) VALUES (?, ?, ?, NOW()) ON CONFLICT (phone, unit) DO UPDATE SET last_number = EXCLUDED.last_number, updated_at = NOW()`,
    [phone, unit, lastNumber],
    (stateErr) => {
      if (stateErr) {
        return res.status(500).json({ success: false, message: "تعذر حفظ مكانك" });
      }
      db.get(
        `SELECT count(*)::int AS answered, count(*) FILTER (WHERE is_correct)::int AS correct FROM science_progress WHERE phone = ? AND unit = ?`,
        [phone, unit],
        (statsErr, stats) => {
          if (statsErr || !stats) {
            return res.status(200).json({ success: true, saved: { answered: null, correct: null } });
          }
          res.status(200).json({
            success: true,
            saved: { answered: Number(stats.answered), correct: Number(stats.correct) },
          });
        },
      );
    },
  );
});

// ========================================
// المعرّف العام لكل حساب (زي omar#4821) + تحدّي الامتحان بين صاحبين
// ========================================
const PUBLIC_ID_NICKNAMES = [
  "doctor", "hero", "star", "tiger", "falcon", "lion", "moon",
  "rocket", "champ", "smart", "brave", "eagle", "wolf", "nova",
];

// أرقام عربي/فارسي → أرقام إنجليزي، عشان البحث بالـ ID يشتغل بأي كيبورد.
function toLatinDigits(value) {
  return String(value ?? "")
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

// الجزء اللي قبل الـ # : من الاسم لو إنجليزي، أو لقب قصير لو الاسم عربي.
function publicIdBaseFromName(name) {
  const latin = toLatinDigits(name)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/^[0-9]+/, "")
    .slice(0, 12);
  if (latin.length >= 3) return latin;
  return PUBLIC_ID_NICKNAMES[crypto.randomInt(0, PUBLIC_ID_NICKNAMES.length)];
}

function normalizePublicId(value) {
  const id = toLatinDigits(value).trim().toLowerCase().replace(/\s+/g, "");
  if (!id) return "";
  if (id.includes("#")) {
    const parts = id.split("#");
    const cleanBase = String(parts[0] || "").replace(/[^a-z0-9]/g, "");
    const cleanDigits = String(parts[1] || "").replace(/[^0-9]/g, "");
    return cleanBase && cleanDigits ? cleanBase + "#" + cleanDigits : "";
  }
  const glued = id.match(/^([a-z][a-z0-9]{1,20}?)([0-9]{4})$/);
  if (glued) return glued[1] + "#" + glued[2];
  return id.replace(/[^a-z0-9#]/g, "");
}

// بيدور على معرّف فاضي: لو الرقم مكرر مع نفس الاسم بيجرب رقم تاني تلقائيًا.
async function generateUniquePublicId(name) {
  const base = publicIdBaseFromName(name);
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const candidate = base + "#" + crypto.randomInt(1000, 10000);
    const taken = await pgGet(`SELECT phone FROM users WHERE public_id = ?`, [candidate]);
    if (!taken) return candidate;
  }
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const candidate = base + crypto.randomInt(10, 100) + "#" + crypto.randomInt(1000, 10000);
    const taken = await pgGet(`SELECT phone FROM users WHERE public_id = ?`, [candidate]);
    if (!taken) return candidate;
  }
  throw new Error("PUBLIC_ID_EXHAUSTED");
}

// بيرجع معرّف الحساب، وبيعمله لو مش موجود (الحسابات القديمة)، ويثبت بعد كده.
async function ensurePublicId(phone, name) {
  const row = await pgGet(`SELECT public_id, name FROM users WHERE phone = ?`, [phone]);
  if (!row) return "";
  if (row.public_id) return row.public_id;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const candidate = await generateUniquePublicId(name || row.name);
    try {
      const updated = await pgGet(
        `UPDATE users SET public_id = ? WHERE phone = ? AND public_id IS NULL RETURNING public_id`,
        [candidate, phone],
      );
      if (updated && updated.public_id) return updated.public_id;
    } catch (err) {
      if (!/unique|duplicate/i.test(String(err && err.message))) throw err;
    }
    const again = await pgGet(`SELECT public_id FROM users WHERE phone = ?`, [phone]);
    if (again && again.public_id) return again.public_id;
  }
  return "";
}

async function findStudentByPublicId(publicId) {
  const id = normalizePublicId(publicId);
  if (!id) return null;
  return pgGet(
    `SELECT name, phone, points, branch, public_id FROM users WHERE public_id = ? LIMIT 1`,
    [id],
  );
}

// ---------- أدوات التحدي ----------
const CHALLENGE_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function makeChallengeCode() {
  let out = "";
  for (let i = 0; i < 6; i += 1) out += CHALLENGE_CODE_ALPHABET[crypto.randomInt(0, CHALLENGE_CODE_ALPHABET.length)];
  return out;
}
async function uniqueChallengeCode() {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const code = makeChallengeCode();
    const taken = await pgGet(`SELECT id FROM challenges WHERE code = ?`, [code]);
    if (!taken) return code;
  }
  throw new Error("CHALLENGE_CODE_EXHAUSTED");
}

function examQuestionsFromRow(exam) {
  try {
    const parsed = JSON.parse((exam && exam.content) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
function questionPoints(question) {
  return Number.isFinite(Number(question && question.points))
    ? Math.max(1, Math.min(10, Math.round(Number(question.points))))
    : 2;
}

// ============================================================
// أسئلة العلوم في تحدي الامتحان بين صاحبين
// الأسئلة بتتسحب من نفس أسئلة تقييمات العلوم (كتاب الامتحان) الموجودة في
// جدول science_questions، فمفيش نسخة تانية منها في الكود.
// ============================================================
const SCIENCE_CHALLENGE_QUESTION_COUNT = 15;

// بنحوّل السؤال من شكل تقييمات العلوم (options ككائن حروف + correct حرف)
// لشكل أسئلة الامتحان (options مصفوفة + correct رقم).
function scienceChallengeQuestion(question) {
  const text = String((question && question.text) || "").trim();
  const options = question && question.options;
  if (!text || !options || typeof options !== "object") return null;
  const keys = Object.keys(options);
  if (keys.length < 2) return null;
  const correctIndex = keys.indexOf(String(question.correct || ""));
  if (correctIndex < 0) return null;
  const values = keys.map((key) => String(options[key] || "").trim());
  if (values.some((value) => !value)) return null;
  return {
    q: text,
    options: values,
    correct: correctIndex,
    exp: question.note ? String(question.note).trim() : "",
    points: 2,
  };
}

// اختيار عشوائي لكل تحدي: نفس الأسئلة بتتحفظ مع التحدي، فاللاعبين بيلعبوا نفس المجموعة.
async function scienceChallengeQuestions(unit, limit) {
  const count = Math.max(1, Math.min(50, Number(limit) || SCIENCE_CHALLENGE_QUESTION_COUNT));
  const rows = await pgAll(
    `SELECT number, text, options, correct, note FROM science_questions
      WHERE unit = ? AND type = 'mcq'
      ORDER BY random()
      LIMIT ?`,
    [Number(unit), count],
  );
  return (rows || []).map(scienceChallengeQuestion).filter(Boolean);
}

function scienceChallengeTitle(unit) {
  return "العلوم المتكاملة — " + scienceUnitLabel(Number(unit));
}

// أسئلة التحدي: المحفوظة مع التحدي أولاً، وإلا أسئلة العلوم، وإلا أسئلة الامتحان.
async function challengeQuestionsFromRow(challenge) {
  if (challenge && challenge.questions_json) {
    try {
      const parsed = JSON.parse(challenge.questions_json);
      if (Array.isArray(parsed) && parsed.length) return parsed;
    } catch {
      // محتوى تالف: نكمل بالطرق التانية بدل ما نكسر التحدي.
    }
  }
  if (challenge && Number(challenge.science_unit) > 0) {
    return scienceChallengeQuestions(Number(challenge.science_unit), SCIENCE_CHALLENGE_QUESTION_COUNT);
  }
  const exam = await pgGet(`SELECT * FROM exams WHERE id = ?`, [challenge.exam_id]);
  return examQuestionsFromRow(exam);
}

// درجة اللاعب بتتحسب على السيرفر من الإجابات المسجلة، مش من المتصفح.
async function challengePlayerScore(challengeId, phone, questions) {
  const rows = await pgAll(
    `SELECT question_index, answer FROM challenge_answers WHERE challenge_id = ? AND phone = ?`,
    [challengeId, phone],
  );
  const byIndex = new Map(rows.map((row) => [Number(row.question_index), row.answer]));
  let score = 0;
  let total = 0;
  let correct = 0;
  questions.forEach((question, index) => {
    const pts = questionPoints(question);
    total += pts;
    const answer = byIndex.has(index) ? byIndex.get(index) : null;
    if (answer !== null && answer !== undefined && Number(answer) === Number(question.correct)) {
      score += pts;
      correct += 1;
    }
  });
  return { score, total, correct };
}

// عدد مباريات التحدي اللي أخد فيها اللاعب نقاط النهارده (لمنع تكرار المكافأة).
const CHALLENGE_DAILY_REWARD_LIMIT = 8;
async function challengeDailyRewards(phone) {
  const row = await pgGet(
    `SELECT count(*)::int AS count FROM challenges
      WHERE status = 'finished' AND finished_at >= CURRENT_DATE
        AND ((creator_phone = ? AND creator_points > 0) OR (opponent_phone = ? AND opponent_points > 0))`,
    [phone, phone],
  );
  return Number((row && row.count) || 0);
}

// نقاط التحدي بتتحسب في نفس جدول نقاط المنصة.
async function awardChallengePoints(phone, amount) {
  const value = Math.max(0, Math.round(Number(amount) || 0));
  if (!value) return null;
  const updated = await pgGet(
    `UPDATE users SET points = COALESCE(points, 0) + ? WHERE phone = ? RETURNING points, name, email`,
    [value, phone],
  );
  if (updated) {
    try {
      checkAndIssueCertificates(phone, { name: updated.name, email: updated.email }, Number(updated.points));
    } catch (certErr) {
      console.log("تعذر فحص الشهادات بعد التحدي:", certErr && certErr.message);
    }
  }
  return updated ? Number(updated.points) : null;
}

async function loadChallengeByCode(code) {
  const clean = String(code || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
  if (!clean) return null;
  return pgGet(`SELECT * FROM challenges WHERE code = ?`, [clean]);
}

// التحدي بيسقط لوحده: ساعة من بداية المباراة، أو ٢٤ ساعة وهو مستني حد يدخل.
function isChallengeExpired(challenge) {
  if (!challenge || challenge.status === "finished") return false;
  const created = new Date(challenge.created_at).getTime();
  const started = challenge.started_at ? new Date(challenge.started_at).getTime() : null;
  if (!Number.isFinite(created)) return false;
  const limit = started ? 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  return Date.now() - (Number.isFinite(started) ? started : created) > limit;
}

function publicStudentRow(row) {
  if (!row) return null;
  return {
    name: row.name || "طالب",
    publicId: row.public_id || "",
    points: Number(row.points || 0),
    branch: row.branch || "عام",
  };
}

// حالة التحدي اللي بتتبعت للمتصفح: الأسئلة بتروح بدون الإجابة الصح.
async function buildChallengeState(challenge, viewerPhone) {
  const scienceUnit = Number(challenge.science_unit) > 0 ? Number(challenge.science_unit) : 0;
  const exam = scienceUnit ? null : await pgGet(`SELECT * FROM exams WHERE id = ?`, [challenge.exam_id]);
  const questions = await challengeQuestionsFromRow(challenge);
  const creatorRow = await pgGet(`SELECT name, phone, points, branch, public_id FROM users WHERE phone = ?`, [challenge.creator_phone]);
  const opponentRow = challenge.opponent_phone
    ? await pgGet(`SELECT name, phone, points, branch, public_id FROM users WHERE phone = ?`, [challenge.opponent_phone])
    : null;
  const isCreator = challenge.creator_phone === viewerPhone;
  const isOpponent = Boolean(challenge.opponent_phone) && challenge.opponent_phone === viewerPhone;
  const isPlayer = isCreator || isOpponent;
  const status = isChallengeExpired(challenge) ? "expired" : challenge.status;
  const startedAt = challenge.started_at ? new Date(challenge.started_at).getTime() : null;

  const state = {
    code: challenge.code,
    status,
    examId: challenge.exam_id,
    examTitle: scienceUnit ? scienceChallengeTitle(scienceUnit) : (exam && exam.lessonTitle) || "امتحان",
    subjectName: scienceUnit ? "العلوم المتكاملة" : (exam && exam.subjectName) || "",
    branch: challenge.branch || "عام",
    questionsCount: questions.length,
    totalPoints: Number(challenge.total_points || 0),
    isCreator,
    isOpponent,
    isPlayer,
    myReady: isCreator ? Number(challenge.creator_ready) === 1 : Number(challenge.opponent_ready) === 1,
    creator: creatorRow
      ? {
          name: creatorRow.name || "طالب",
          publicId: creatorRow.public_id || "",
          points: Number(creatorRow.points || 0),
          ready: Number(challenge.creator_ready) === 1,
          finished: Boolean(challenge.creator_finished_at),
          score: challenge.creator_score === null || challenge.creator_score === undefined ? null : Number(challenge.creator_score),
          ms: challenge.creator_ms === null || challenge.creator_ms === undefined ? null : Number(challenge.creator_ms),
        }
      : null,
    opponent: opponentRow
      ? {
          name: opponentRow.name || "طالب",
          publicId: opponentRow.public_id || "",
          points: Number(opponentRow.points || 0),
          ready: Number(challenge.opponent_ready) === 1,
          finished: Boolean(challenge.opponent_finished_at),
          score: challenge.opponent_score === null || challenge.opponent_score === undefined ? null : Number(challenge.opponent_score),
          ms: challenge.opponent_ms === null || challenge.opponent_ms === undefined ? null : Number(challenge.opponent_ms),
        }
      : null,
    startedAt,
    elapsedMs: startedAt ? Math.max(0, Date.now() - startedAt) : 0,
    finishedAt: challenge.finished_at ? new Date(challenge.finished_at).getTime() : null,
    isDraw: Number(challenge.is_draw) === 1,
    winnerPublicId: "",
    myPoints: 0,
    theirPoints: 0,
  };

  if (challenge.winner_phone) {
    const winner = [creatorRow, opponentRow].find((row) => row && row.phone === challenge.winner_phone);
    state.winnerPublicId = winner ? winner.public_id || "" : "";
  }
  if (isCreator) {
    state.myPoints = Number(challenge.creator_points || 0);
    state.theirPoints = Number(challenge.opponent_points || 0);
  } else if (isOpponent) {
    state.myPoints = Number(challenge.opponent_points || 0);
    state.theirPoints = Number(challenge.creator_points || 0);
  }

  // الأسئلة بتوصل بس للمشتركين وفي وقت المباراة فقط.
  if (status === "active" && isPlayer) {
    state.questions = publicExamQuestions(JSON.stringify(questions || []));
    const mine = await pgAll(
      `SELECT question_index, answer, answer_ms FROM challenge_answers WHERE challenge_id = ? AND phone = ?`,
      [challenge.id, viewerPhone],
    );
    state.myAnswers = mine.map((row) => ({
      index: Number(row.question_index),
      answer: row.answer === null || row.answer === undefined ? null : Number(row.answer),
      ms: row.answer_ms === null || row.answer_ms === undefined ? null : Number(row.answer_ms),
    }));
  }
  return state;
}

const challengeLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 400,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "طلبات كثيرة جداً، استنى شوية وجرب تاني" },
});

// بحث بالـ ID: بيرجع صاحب واحد بالظبط.
// ====== أدوات أدمن لتعديل أسئلة العلوم ======
// كل المسارات هنا محمية بـ requireAdmin (x-admin-token) وبتمس جداول العلوم بس.
const SCIENCE_EDITABLE_FIELDS = new Set(["text", "answer", "note", "lesson", "week"]);
const SCIENCE_SHIFT_BUFFER = 1000;

function cleanScienceValue(field, raw) {
  if (field === "week") {
    if (raw === null || raw === "") return { value: null };
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 60) return { error: "رقم الأسبوع لازم يكون من ١ لـ ٦٠" };
    return { value: n };
  }
  if (raw === null || raw === undefined) return { value: null };
  const value = typeof raw === "string" ? raw.trim() : String(raw);
  if (value.length > 8000) return { error: "النص أطول من الحد (٨٠٠٠ حرف)" };
  return { value };
}

function readScienceUnitNumber(source) {
  const unit = Number(source && source.unit);
  const number = Number(source && source.number);
  if (!Number.isInteger(unit) || unit <= 0) return { error: "unit لازم يكون رقم صحيح" };
  if (!Number.isInteger(number) || number <= 0) return { error: "number لازم يكون رقم صحيح" };
  return { unit, number };
}

app.get("/api/admin/science/rows", requireAdmin, async (req, res) => {
  const unit = Number(req.query.unit);
  if (!Number.isInteger(unit) || unit <= 0) {
    return res.status(400).json({ success: false, message: "unit لازم يكون رقم صحيح" });
  }
  try {
    const rows = await pgAll(
      `SELECT unit, number, week, lesson, type, text, options, correct, answer, note
         FROM science_questions WHERE unit = ? ORDER BY number`,
      [unit],
    );
    return res.json({ success: true, unit, count: rows.length, rows });
  } catch (err) {
    return res.status(500).json({ success: false, message: "تعذر تحميل أسئلة الوحدة" });
  }
});

app.get("/api/admin/science/progress", requireAdmin, async (req, res) => {
  const unit = Number(req.query.unit);
  if (!Number.isInteger(unit) || unit <= 0) {
    return res.status(400).json({ success: false, message: "unit لازم يكون رقم صحيح" });
  }
  try {
    const refKey = "sci:" + unit;
    const [progressRows, essayRows, submissionRows] = await Promise.all([
      pgAll(`SELECT number, COUNT(*)::int AS c FROM science_progress WHERE unit = ? GROUP BY number`, [unit]),
      pgAll(`SELECT number, COUNT(*)::int AS c FROM ai_essay_grades WHERE unit = ? GROUP BY number`, [unit]),
      pgAll(
        `SELECT question_index AS number, COUNT(*)::int AS c FROM answer_submissions WHERE ref_key = ? GROUP BY question_index`,
        [refKey],
      ),
    ]);
    const byNumber = {};
    const bump = (rows, key) => {
      (rows || []).forEach((row) => {
        const n = Number(row.number);
        if (!byNumber[n]) byNumber[n] = { number: n, progress: 0, essay_grades: 0, submissions: 0 };
        byNumber[n][key] = Number(row.c) || 0;
      });
    };
    bump(progressRows, "progress");
    bump(essayRows, "essay_grades");
    bump(submissionRows, "submissions");
    const counts = Object.keys(byNumber)
      .map((k) => byNumber[k])
      .sort((a, b) => a.number - b.number);
    return res.json({ success: true, unit, refKey, counts });
  } catch (err) {
    return res.status(500).json({ success: false, message: "تعذر تحميل أعداد الإجابات" });
  }
});

app.post("/api/admin/science/update", requireAdmin, async (req, res) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const target = readScienceUnitNumber(body);
  if (target.error) return res.status(400).json({ success: false, message: target.error });
  try {
    const row = await pgGet(`SELECT * FROM science_questions WHERE unit = ? AND number = ?`, [target.unit, target.number]);
    if (!row) return res.status(404).json({ success: false, message: "السؤال مش موجود" });
    const sets = [];
    const params = [];
    const changed = {};
    for (const field of SCIENCE_EDITABLE_FIELDS) {
      if (!Object.prototype.hasOwnProperty.call(body, field)) continue;
      const cleaned = cleanScienceValue(field, body[field]);
      if (cleaned.error) return res.status(400).json({ success: false, message: cleaned.error + " — " + field });
      const before = row[field] === undefined ? null : row[field];
      if (before !== cleaned.value) {
        changed[field] = { from: before, to: cleaned.value };
        sets.push(field + " = ?");
        params.push(cleaned.value);
      }
    }
    if (!sets.length) {
      return res.json({ success: true, unit: target.unit, number: target.number, changed: {} });
    }
    params.push(target.unit, target.number);
    await pgRun(`UPDATE science_questions SET ${sets.join(", ")} WHERE unit = ? AND number = ?`, params);
    return res.json({ success: true, unit: target.unit, number: target.number, changed });
  } catch (err) {
    return res.status(500).json({ success: false, message: "تعذر تحديث السؤال" });
  }
});

app.post("/api/admin/science/create", requireAdmin, async (req, res) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const target = readScienceUnitNumber(body);
  if (target.error) return res.status(400).json({ success: false, message: target.error });
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) return res.status(400).json({ success: false, message: "نص السؤال مطلوب" });
  const type = body.type === "essay" ? "essay" : "mcq";
  const week = body.week === null || body.week === undefined || body.week === "" ? null : Number(body.week);
  if (week !== null && (!Number.isInteger(week) || week < 1 || week > 60)) {
    return res.status(400).json({ success: false, message: "رقم الأسبوع لازم يكون من ١ لـ ٦٠" });
  }
  const options = body.options && typeof body.options === "object" ? body.options : null;
  try {
    const existing = await pgGet(`SELECT 1 AS found FROM science_questions WHERE unit = ? AND number = ?`, [
      target.unit,
      target.number,
    ]);
    if (existing) return res.status(409).json({ success: false, message: "في سؤال بنفس الرقم — استخدم shift أو رقم تاني" });
    await pgRun(
      `INSERT INTO science_questions (unit, number, week, lesson, type, text, options, correct, answer, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        target.unit,
        target.number,
        week,
        typeof body.lesson === "string" ? body.lesson.trim() : null,
        type,
        text,
        options ? JSON.stringify(options) : null,
        typeof body.correct === "string" ? body.correct.trim() : null,
        typeof body.answer === "string" ? body.answer.trim() : null,
        typeof body.note === "string" ? body.note.trim() : null,
      ],
    );
    return res.status(201).json({ success: true, unit: target.unit, number: target.number });
  } catch (err) {
    return res.status(500).json({ success: false, message: "تعذر إضافة السؤال" });
  }
});

app.post("/api/admin/science/delete", requireAdmin, async (req, res) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const target = readScienceUnitNumber(body);
  if (target.error) return res.status(400).json({ success: false, message: target.error });
  try {
    const result = await pgRun(`DELETE FROM science_questions WHERE unit = ? AND number = ?`, [target.unit, target.number]);
    if (!result.changes) return res.status(404).json({ success: false, message: "السؤال مش موجود" });
    return res.json({ success: true, unit: target.unit, number: target.number, deleted: result.changes });
  } catch (err) {
    return res.status(500).json({ success: false, message: "تعذر حذف السؤال" });
  }
});

app.post("/api/admin/science/shift", requireAdmin, async (req, res) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const unit = Number(body.unit);
  const fromNumber = Number(body.fromNumber);
  const delta = Number(body.delta);
  if (!Number.isInteger(unit) || unit <= 0) return res.status(400).json({ success: false, message: "unit لازم يكون رقم صحيح" });
  if (!Number.isInteger(fromNumber) || fromNumber <= 0) {
    return res.status(400).json({ success: false, message: "fromNumber لازم يكون رقم صحيح" });
  }
  if (!Number.isInteger(delta) || delta === 0) {
    return res.status(400).json({ success: false, message: "delta لازم يكون رقم صحيح مش صفر" });
  }
  const refKey = "sci:" + unit;
  const buffer = SCIENCE_SHIFT_BUFFER;
  const moveUp = delta > 0;
  try {
    if (!moveUp) {
      const clash = await pgGet(
        `SELECT number FROM science_questions WHERE unit = ? AND number >= ? AND number < ? LIMIT 1`,
        [unit, fromNumber + delta, fromNumber],
      );
      if (clash) {
        return res.status(409).json({ success: false, message: "النزول هيتعارض مع سؤال موجود رقم " + clash.number });
      }
    }
    const step1 = buffer;
    const step2 = delta - buffer;
    const out = { questions: 0, progress: 0, essay_grades: 0, submissions: 0 };
    const runPhase = async (table, column, extraWhere, extraParams, step, minValue) => {
      const sql = `UPDATE ${table} SET ${column} = ${column} + ? WHERE ${extraWhere} AND ${column} >= ?`;
      const result = await pgRun(sql, [step, ...extraParams, minValue]);
      return result.changes || 0;
    };
    // المرحلة ١: بعّد الصفوف اللي هتتحرك لمسافة أمان. المرحلة ٢: رجّعها للمكان الجديد.
    await runPhase("science_questions", "number", "unit = ?", [unit], step1, fromNumber);
    await runPhase("science_questions", "number", "unit = ?", [unit], step2, fromNumber + step1);
    await runPhase("science_progress", "number", "unit = ?", [unit], step1, fromNumber);
    await runPhase("science_progress", "number", "unit = ?", [unit], step2, fromNumber + step1);
    await runPhase("ai_essay_grades", "number", "unit = ?", [unit], step1, fromNumber);
    await runPhase("ai_essay_grades", "number", "unit = ?", [unit], step2, fromNumber + step1);
    await runPhase("answer_submissions", "question_index", "ref_key = ?", [refKey], step1, fromNumber);
    await runPhase("answer_submissions", "question_index", "ref_key = ?", [refKey], step2, fromNumber + step1);
    const counts = await Promise.all([
      pgGet(`SELECT COUNT(*)::int AS c FROM science_questions WHERE unit = ? AND number >= ?`, [unit, fromNumber + delta]),
      pgGet(`SELECT COUNT(*)::int AS c FROM science_progress WHERE unit = ? AND number >= ?`, [unit, fromNumber + delta]),
      pgGet(`SELECT COUNT(*)::int AS c FROM ai_essay_grades WHERE unit = ? AND number >= ?`, [unit, fromNumber + delta]),
      pgGet(`SELECT COUNT(*)::int AS c FROM answer_submissions WHERE ref_key = ? AND question_index >= ?`, [refKey, fromNumber + delta]),
    ]);
    out.questions = Number(counts[0] && counts[0].c) || 0;
    out.progress = Number(counts[1] && counts[1].c) || 0;
    out.essay_grades = Number(counts[2] && counts[2].c) || 0;
    out.submissions = Number(counts[3] && counts[3].c) || 0;
    return res.json({ success: true, unit, fromNumber, delta, moved: out });
  } catch (err) {
    return res.status(500).json({ success: false, message: "تعذر تحريك الأرقام — اتأكد إن مفيش تعارض ورجّع المحاولة" });
  }
});

app.get("/api/students/search", requireStudentAuth, challengeLimiter, async (req, res) => {
  const id = normalizePublicId(req.query.id || req.query.publicId || "");
  if (!id) {
    return res.status(400).json({ success: false, message: "اكتب الـ ID بالشكل ده: omar#4821" });
  }
  try {
    const student = await findStudentByPublicId(id);
    if (!student) return res.status(404).json({ success: false, message: "مفيش طالب بالـ ID ده" });
    if (Number(student.disabled) === 1) return res.status(404).json({ success: false, message: "مفيش طالب بالـ ID ده" });
    return res.status(200).json({ success: true, student: publicStudentRow(student) });
  } catch (err) {
    console.log("خطأ في البحث بالـ ID:", err && err.message);
    return res.status(500).json({ success: false, message: "تعذر البحث، جرب تاني" });
  }
});

// قائمة أصحابي + عدد المباريات ومين كسب أكتر.
app.get("/api/challenge/friends", requireStudentAuth, challengeLimiter, async (req, res) => {
  const phone = req.studentPhone;
  try {
    const friends = await pgAll(
      `SELECT f.friend_phone, u.name, u.points, u.public_id
         FROM challenge_friends f
         LEFT JOIN users u ON u.phone = f.friend_phone
        WHERE f.phone = ?
        ORDER BY f.created_at DESC`,
      [phone],
    );
    const matches = await pgAll(
      `SELECT * FROM challenges
        WHERE status = 'finished' AND (creator_phone = ? OR opponent_phone = ?)
        ORDER BY finished_at ASC`,
      [phone, phone],
    );
    const stats = new Map();
    matches.forEach((match) => {
      const other = match.creator_phone === phone ? match.opponent_phone : match.creator_phone;
      if (!other) return;
      const rec = stats.get(other) || { matches: 0, myWins: 0, theirWins: 0, draws: 0, streak: 0, bestStreak: 0 };
      rec.matches += 1;
      const iAmCreator = match.creator_phone === phone;
      const myPoints = Number((iAmCreator ? match.creator_points : match.opponent_points) || 0);
      const theirPoints = Number((iAmCreator ? match.opponent_points : match.creator_points) || 0);
      if (Number(match.is_draw) === 1) {
        rec.draws += 1;
        rec.streak = 0;
      } else if (match.winner_phone === phone) {
        rec.myWins += 1;
        rec.streak += 1;
        rec.bestStreak = Math.max(rec.bestStreak, rec.streak);
      } else {
        rec.theirWins += 1;
        rec.streak = 0;
      }
      rec.myPoints = (rec.myPoints || 0) + myPoints;
      rec.theirPoints = (rec.theirPoints || 0) + theirPoints;
      stats.set(other, rec);
    });
    const list = friends
      .filter((friend) => friend.friend_phone)
      .map((friend) => {
        const rec = stats.get(friend.friend_phone) || { matches: 0, myWins: 0, theirWins: 0, draws: 0, bestStreak: 0 };
        return {
          name: friend.name || "طالب",
          publicId: friend.public_id || "",
          points: Number(friend.points || 0),
          matches: rec.matches,
          myWins: rec.myWins,
          theirWins: rec.theirWins,
          draws: rec.draws,
          bestStreak: rec.bestStreak || 0,
        };
      })
      .filter((friend) => friend.publicId);
    return res.status(200).json({ success: true, friends: list });
  } catch (err) {
    console.log("خطأ في تحميل الأصحاب:", err && err.message);
    return res.status(500).json({ success: false, message: "تعذر تحميل قائمة الأصحاب" });
  }
});

// ضيف صاحب بالـ ID (الصداقة بتتسجل في الاتجاهين).
app.post("/api/challenge/friends", requireStudentAuth, challengeLimiter, async (req, res) => {
  const id = normalizePublicId(req.body.publicId || req.body.id || "");
  if (!id) return res.status(400).json({ success: false, message: "اكتب الـ ID بالشكل ده: omar#4821" });
  try {
    const friend = await findStudentByPublicId(id);
    if (!friend) return res.status(404).json({ success: false, message: "مفيش طالب بالـ ID ده" });
    if (friend.phone === req.studentPhone) {
      return res.status(400).json({ success: false, message: "ده الـ ID بتاعك، اكتب ID صاحبك" });
    }
    await pgRun(`INSERT INTO challenge_friends (phone, friend_phone) VALUES (?, ?) ON CONFLICT DO NOTHING`, [req.studentPhone, friend.phone]);
    await pgRun(`INSERT INTO challenge_friends (phone, friend_phone) VALUES (?, ?) ON CONFLICT DO NOTHING`, [friend.phone, req.studentPhone]);
    return res.status(200).json({ success: true, friend: publicStudentRow(friend) });
  } catch (err) {
    console.log("خطأ في إضافة صاحب:", err && err.message);
    return res.status(500).json({ success: false, message: "تعذر إضافة الصاحب، جرب تاني" });
  }
});

// شيل صاحب من القائمة (بيشيل الاتجاهين).
app.delete("/api/challenge/friends/:publicId", requireStudentAuth, challengeLimiter, async (req, res) => {
  try {
    const friend = await findStudentByPublicId(req.params.publicId);
    if (!friend) return res.status(404).json({ success: false, message: "مفيش طالب بالـ ID ده" });
    await pgRun(`DELETE FROM challenge_friends WHERE (phone = ? AND friend_phone = ?) OR (phone = ? AND friend_phone = ?)`, [
      req.studentPhone,
      friend.phone,
      friend.phone,
      req.studentPhone,
    ]);
    return res.status(200).json({ success: true });
  } catch (err) {
    console.log("خطأ في حذف صاحب:", err && err.message);
    return res.status(500).json({ success: false, message: "تعذر حذف الصاحب" });
  }
});

// عمل تحدي جديد: بنسجل كود ولينك، والمباراة مش بتبدأ غير لما الاتنين يدوسوا «أنا جاهز».
app.post("/api/challenge/create", requireStudentAuth, challengeLimiter, async (req, res) => {
  const examId = Number(req.body.examId);
  const scienceUnit = Number(req.body.scienceUnit);
  const wantsScience = Number.isInteger(scienceUnit) && scienceUnit > 0;
  if (!wantsScience && (!Number.isInteger(examId) || examId <= 0)) {
    return res.status(400).json({ success: false, message: "اختار الامتحان الأول" });
  }
  try {
    const user = await pgGet(`SELECT name, branch, disabled FROM users WHERE phone = ?`, [req.studentPhone]);
    if (!user || Number(user.disabled) === 1) {
      return res.status(401).json({ success: false, message: "حساب الطالب غير صالح" });
    }
    const branch = normalizeBranch(user.branch);

    // تحدي أسئلة العلوم: من تقييمات العلوم (كتاب الامتحان)، نفس الأسئلة بتتحفظ مع التحدي.
    if (wantsScience) {
      if (!SCIENCE_UNITS[scienceUnit]) {
        return res.status(404).json({ success: false, message: "الوحدة مش موجودة" });
      }
      const scienceQuestions = await scienceChallengeQuestions(
        scienceUnit,
        requestedChallengeCount(req.body.questionCount, SCIENCE_CHALLENGE_QUESTION_COUNT),
      );
      if (!scienceQuestions.length) {
        return res.status(400).json({ success: false, message: "أسئلة العلوم مش متاحة دلوقتي، جرب تاني" });
      }
      const totalPoints = scienceQuestions.reduce((sum, question) => sum + questionPoints(question), 0);
      const code = await uniqueChallengeCode();
      const creatorName = await challengePartyName(req.studentPhone);
      await pgRun(
        `INSERT INTO challenges (code, exam_id, branch, creator_phone, creator_name, status, total_points, questions_count, science_unit, questions_json)
         VALUES (?, 0, ?, ?, ?, 'waiting', ?, ?, ?, ?)`,
        [code, branch, req.studentPhone, creatorName, totalPoints, scienceQuestions.length, scienceUnit, JSON.stringify(scienceQuestions)],
      );
      const challenge = await loadChallengeByCode(code);
      const state = await buildChallengeState(challenge, req.studentPhone);
      return res.status(200).json({ success: true, challenge: state });
    }

    const exam = await pgGet(`SELECT * FROM exams WHERE id = ?`, [examId]);
    if (!exam) return res.status(404).json({ success: false, message: "الامتحان غير موجود" });
    const allQuestions = examQuestionsFromRow(exam);
    if (!allQuestions.length) return res.status(400).json({ success: false, message: "الامتحان ده مفيهوش أسئلة" });
    if (exam.branch !== "مشترك" && normalizeBranch(exam.branch) !== branch) {
      return res.status(403).json({ success: false, message: "الامتحان ده مش متاح لفرعك" });
    }
    // عدد الأسئلة اللي الطالب اختاره — بناخد أول N سؤال بنفس الترتيب،
    // والأسئلة نفسها بتتحفظ مع التحدي عشان الطرفين يلعبوا نفس الحاجة بالظبط
    // حتى لو الامتحان اتعدّل بعد كده.
    const requestedCount = requestedChallengeCount(req.body.questionCount, allQuestions.length);
    const questions = allQuestions.slice(0, Math.min(requestedCount, allQuestions.length));
    const totalPoints = questions.reduce((sum, question) => sum + questionPoints(question), 0);
    const code = await uniqueChallengeCode();
    const creatorName = await challengePartyName(req.studentPhone);
    await pgRun(
      `INSERT INTO challenges (code, exam_id, branch, creator_phone, creator_name, status, total_points, questions_count, questions_json)
       VALUES (?, ?, ?, ?, ?, 'waiting', ?, ?, ?)`,
      [
        code,
        examId,
        exam.branch || branch,
        req.studentPhone,
        creatorName,
        totalPoints,
        questions.length,
        JSON.stringify(questions),
      ],
    );
    const challenge = await loadChallengeByCode(code);
    const state = await buildChallengeState(challenge, req.studentPhone);
    return res.status(200).json({ success: true, challenge: state });
  } catch (err) {
    console.log("خطأ في عمل تحدي:", err && err.message);
    return res.status(500).json({ success: false, message: "تعذر عمل التحدي، جرب تاني" });
  }
});

// حالة التحدي (المتصفح بيسأل عليها كل شوية وهو مستني).
app.get("/api/challenge/state/:code", requireStudentAuth, challengeLimiter, async (req, res) => {
  try {
    const challenge = await loadChallengeByCode(req.params.code);
    if (!challenge) return res.status(404).json({ success: false, message: "التحدي مش موجود أو الكود غلط" });
    const state = await buildChallengeState(challenge, req.studentPhone);
    return res.status(200).json({ success: true, challenge: state });
  } catch (err) {
    console.log("خطأ في تحميل التحدي:", err && err.message);
    return res.status(500).json({ success: false, message: "تعذر تحميل التحدي" });
  }
});

// صاحبك بيدخل التحدي من اللينك.
app.post("/api/challenge/join", requireStudentAuth, challengeLimiter, async (req, res) => {
  try {
    const challenge = await loadChallengeByCode(req.body.code);
    if (!challenge) return res.status(404).json({ success: false, message: "التحدي مش موجود أو الكود غلط" });
    if (isChallengeExpired(challenge)) return res.status(410).json({ success: false, message: "التحدي ده انتهت صلاحيته" });
    if (challenge.creator_phone === req.studentPhone) {
      return res.status(400).json({ success: false, message: "ده تحديك انت، ابعت اللينك لصاحبك" });
    }
    if (challenge.status !== "waiting" && challenge.status !== "ready" && challenge.status !== "active") {
      return res.status(409).json({ success: false, message: "التحدي ده انتهى" });
    }
    if (challenge.opponent_phone && challenge.opponent_phone !== req.studentPhone) {
      return res.status(409).json({ success: false, message: "حد تاني دخل التحدي ده قبلك" });
    }
    if (!challenge.opponent_phone) {
      const opponentName = await challengePartyName(req.studentPhone);
      await pgRun(
        `UPDATE challenges SET opponent_phone = ?, opponent_name = ?, status = 'ready' WHERE id = ? AND opponent_phone IS NULL`,
        [req.studentPhone, opponentName, challenge.id],
      );
    }
    const fresh = await loadChallengeByCode(challenge.code);
    const state = await buildChallengeState(fresh, req.studentPhone);
    return res.status(200).json({ success: true, challenge: state });
  } catch (err) {
    console.log("خطأ في دخول التحدي:", err && err.message);
    return res.status(500).json({ success: false, message: "تعذر دخول التحدي" });
  }
});

// «أنا جاهز» — المباراة بتبدأ لما الاتنين يكونوا جاهزين.
app.post("/api/challenge/ready", requireStudentAuth, challengeLimiter, async (req, res) => {
  try {
    const challenge = await loadChallengeByCode(req.body.code);
    if (!challenge) return res.status(404).json({ success: false, message: "التحدي مش موجود أو الكود غلط" });
    if (isChallengeExpired(challenge)) return res.status(410).json({ success: false, message: "التحدي ده انتهت صلاحيته" });
    if (challenge.status === "finished") return res.status(409).json({ success: false, message: "التحدي ده انتهى" });
    const isCreator = challenge.creator_phone === req.studentPhone;
    const isOpponent = challenge.opponent_phone === req.studentPhone;
    if (!isCreator && !isOpponent) return res.status(403).json({ success: false, message: "انت مش في التحدي ده" });
    if (isOpponent && !challenge.opponent_phone) return res.status(409).json({ success: false, message: "ادخل التحدي الأول" });

    await pgRun(
      isCreator
        ? `UPDATE challenges SET creator_ready = 1 WHERE id = ?`
        : `UPDATE challenges SET opponent_ready = 1 WHERE id = ?`,
      [challenge.id],
    );
    const after = await loadChallengeByCode(challenge.code);
    if (
      Number(after.creator_ready) === 1 &&
      Number(after.opponent_ready) === 1 &&
      after.status !== "active" &&
      after.status !== "finished"
    ) {
      await pgRun(`UPDATE challenges SET status = 'active', started_at = NOW() WHERE id = ? AND status <> 'finished'`, [after.id]);
    }
    const fresh = await loadChallengeByCode(challenge.code);
    const state = await buildChallengeState(fresh, req.studentPhone);
    return res.status(200).json({ success: true, challenge: state });
  } catch (err) {
    console.log("خطأ في تسجيل الجاهزية:", err && err.message);
    return res.status(500).json({ success: false, message: "تعذر تسجيل الجاهزية" });
  }
});

// تسجيل إجابة: الطالب يقدر يغيّر إجابته قبل ما يسلّم، وآخر إجابة هي اللي بتتحسب.
app.post("/api/challenge/answer", requireStudentAuth, challengeLimiter, async (req, res) => {
  const index = Number(req.body.index);
  const answer = Number(req.body.answer);
  try {
    const challenge = await loadChallengeByCode(req.body.code);
    if (!challenge) return res.status(404).json({ success: false, message: "التحدي مش موجود" });
    if (challenge.status !== "active") return res.status(409).json({ success: false, message: "المباراة مش شغالة" });
    if (isChallengeExpired(challenge)) return res.status(410).json({ success: false, message: "وقت المباراة خلص" });
    const isCreator = challenge.creator_phone === req.studentPhone;
    const isOpponent = Boolean(challenge.opponent_phone) && challenge.opponent_phone === req.studentPhone;
    if (!isCreator && !isOpponent) return res.status(403).json({ success: false, message: "انت مش في التحدي ده" });
    // بعد التسليم مفيش تغيير: الدرجة بتتحسب وقت التسليم وخلاص.
    const myFinishedAt = isCreator ? challenge.creator_finished_at : challenge.opponent_finished_at;
    if (myFinishedAt) {
      return res.status(409).json({ success: false, message: "سلّمت التحدي خلاص، مش هينفع تغيّر إجابتك" });
    }
    if (!Number.isInteger(index) || index < 0) return res.status(400).json({ success: false, message: "رقم السؤال غير صالح" });
    const questions = await challengeQuestionsFromRow(challenge);
    if (index >= questions.length) return res.status(400).json({ success: false, message: "رقم السؤال غير صالح" });
    const optionCount = Array.isArray(questions[index] && questions[index].options) ? questions[index].options.length : 0;
    if (!Number.isInteger(answer) || answer < 0 || answer >= optionCount) {
      return res.status(400).json({ success: false, message: "الإجابة غير صالحة" });
    }
    const ms = Number.isFinite(Number(req.body.ms)) ? Math.max(0, Math.min(600000, Math.round(Number(req.body.ms)))) : null;
    // التغيير قبل التسليم بيحدّث نفس الصف، فالدرجة بتتحسب من آخر إجابة.
    await pgRun(
      `INSERT INTO challenge_answers (challenge_id, phone, question_index, answer, answer_ms)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (challenge_id, phone, question_index)
       DO UPDATE SET answer = EXCLUDED.answer, answer_ms = EXCLUDED.answer_ms`,
      [challenge.id, req.studentPhone, index, Number.isFinite(answer) ? answer : null, ms],
    );
    return res.status(200).json({ success: true });
  } catch (err) {
    console.log("خطأ في تسجيل إجابة التحدي:", err && err.message);
    return res.status(500).json({ success: false, message: "تعذر تسجيل الإجابة" });
  }
});

// خلاص المباراة: الدرجة والوقت بيتحسبوا من السيرفر، والفايز بياخد ٥٠ والخسران ٢٥.
app.post("/api/challenge/finish", requireStudentAuth, challengeLimiter, async (req, res) => {
  try {
    const challenge = await loadChallengeByCode(req.body.code);
    if (!challenge) return res.status(404).json({ success: false, message: "التحدي مش موجود" });
    const isCreator = challenge.creator_phone === req.studentPhone;
    const isOpponent = challenge.opponent_phone === req.studentPhone;
    if (!isCreator && !isOpponent) return res.status(403).json({ success: false, message: "انت مش في التحدي ده" });
    if (challenge.status === "finished") {
      const state = await buildChallengeState(challenge, req.studentPhone);
      return res.status(200).json({ success: true, challenge: state, alreadyFinished: true });
    }
    if (challenge.status !== "active") return res.status(409).json({ success: false, message: "المباراة لسه مبدأتش" });
    if (isChallengeExpired(challenge)) return res.status(410).json({ success: false, message: "وقت المباراة خلص" });

    const questions = await challengeQuestionsFromRow(challenge);
    const result = await challengePlayerScore(challenge.id, req.studentPhone, questions);
    const startedAt = challenge.started_at ? new Date(challenge.started_at).getTime() : Date.now();
    const ms = Math.max(0, Date.now() - startedAt);

    await pgRun(
      isCreator
        ? `UPDATE challenges SET creator_score = ?, creator_ms = ?, creator_finished_at = NOW() WHERE id = ?`
        : `UPDATE challenges SET opponent_score = ?, opponent_ms = ?, opponent_finished_at = NOW() WHERE id = ?`,
      [result.score, ms, challenge.id],
    );

    let after = await loadChallengeByCode(challenge.code);
    if (after.creator_finished_at && after.opponent_finished_at && after.status !== "finished") {
      const creatorScore = Number(after.creator_score || 0);
      const opponentScore = Number(after.opponent_score || 0);
      const creatorMs = Number(after.creator_ms || 0);
      const opponentMs = Number(after.opponent_ms || 0);
      let winnerPhone = null;
      let isDraw = false;
      if (creatorScore > opponentScore) winnerPhone = after.creator_phone;
      else if (opponentScore > creatorScore) winnerPhone = after.opponent_phone;
      else if (creatorMs < opponentMs) winnerPhone = after.creator_phone;
      else if (opponentMs < creatorMs) winnerPhone = after.opponent_phone;
      else isDraw = true;

      const creatorPoints = isDraw ? 25 : winnerPhone === after.creator_phone ? 50 : 25;
      const opponentPoints = isDraw ? 25 : winnerPhone === after.opponent_phone ? 50 : 25;

      // الحماية من احتساب النقاط مرتين: التحديث بيتم مرة واحدة بس والحالة لسه active.
      const closed = await pgRun(
        `UPDATE challenges
            SET status = 'finished', winner_phone = ?, is_draw = ?, creator_points = ?, opponent_points = ?, finished_at = NOW()
          WHERE id = ? AND status = 'active'`,
        [winnerPhone, isDraw ? 1 : 0, creatorPoints, opponentPoints, after.id],
      );
      if (closed.changes > 0) {
        try {
          // حماية من مزارع النقاط: مفيش نقاط لو اللاعب جاوب صح على ولا سؤال،
          // وفيه حد أقصى للمباريات اللي بتدي نقاط في اليوم الواحد.
          const award = async (phone, pts, score) => {
            if (!phone || !pts || Number(score) <= 0) return;
            if ((await challengeDailyRewards(phone)) >= CHALLENGE_DAILY_REWARD_LIMIT) return;
            await awardChallengePoints(phone, pts);
          };
          await award(after.creator_phone, creatorPoints, creatorScore);
          await award(after.opponent_phone, opponentPoints, opponentScore);
        } catch (pointsErr) {
          console.log("تعذر إضافة نقاط التحدي:", pointsErr && pointsErr.message);
        }
      }
      after = await loadChallengeByCode(challenge.code);
    }

    const state = await buildChallengeState(after, req.studentPhone);
    return res.status(200).json({ success: true, challenge: state });
  } catch (err) {
    console.log("خطأ في إنهاء التحدي:", err && err.message);
    return res.status(500).json({ success: false, message: "تعذر إنهاء التحدي" });
  }
});

// ============================================================
// مراجعة إجابات التحدي بعد التسليم
// بتفتح للاعب بعد ما يسلّم بس (مش قبلها)، وبتتخزن في الداتابيز عشان
// متتحسبش تاني ولا تتبعت للموديل أكتر من مرة.
// ============================================================
const CHALLENGE_REVIEW_VERSION = "review-v2";

// الشرح بيتكلم عن نص الإجابات، مش عن ترتيبها: أي كلام عن (الأولى/التانية…)
// معناه إن الموديل بيتخيل ترتيب مش موجود، فبنعتبره شرح مش آمن وبنعيده مرة.
function explanationLooksUnsafe(text) {
  return /(الأولى|التانية|الثانية|التالتة|الثالثة|الرابعة|الخامسة)/.test(String(text || ""));
}

// شرح قصير لكل سؤال: ليه الإجابة الصح صح، ولو اللاعب اختار غلط يبقى غلطه فين.
// الأسئلة اللي عندها شرح جاهز في الداتابيز مش بتبعت للموديل أصلاً.
async function aiExplainChallengeQuestions(items, strict) {
  const geminiKey = normalizeText(process.env.GEMINI_API_KEY);
  if (!geminiKey || !items.length) return {};
  const lines = items
    .map((item, index) => {
      const options = item.options.map((option, i) => `${i + 1}) ${option}`).join(" | ");
      const verdict =
        item.myIndex === null || item.myIndex === undefined || item.myIndex < 0
          ? "مسيبتوش"
          : item.myIndex === item.correctIndex
            ? "صح"
            : "غلط";
      const mine =
        verdict === "غلط"
          ? `\nاختار الطالب: ${item.options[item.myIndex] || ""}`
          : verdict === "مسيبتوش"
            ? "\nالطالب مسابش إجابة"
            : "";
      return `س${index + 1}: ${item.text}\nالاختيارات: ${options}\nالصح: ${item.options[item.correctIndex] || ""}\nتقييم الطالب: ${verdict}${mine}`;
    })
    .join("\n\n");
  const prompt = [
    "انت مدرس علوم أولى ثانوي في مصر، بتراجع مع طالب إجاباته في تحدي بعد ما سلّم.",
    "لكل سؤال اكتب سطرين بالكتير بالعربي المصري البسيط.",
    "اتكلم عن الإجابات بنصها اللي مكتوب تحت. ممنوع خالص تكتب (الأولى/التانية/التالتة/الرابعة) أو أرقام اختيارات، وممنوع تقول إن الطالب اختار حاجة مش مكتوبة.",
    "لو تقييم الطالب (صح): اشرح ليه الإجابة الصح صح، ومتقولش إنه اختار حاجة غلط.",
    "لو (غلط): قول ليه اختياره غلط، وليه الإجابة الصح هي الصح.",
    "لو (مسيبتوش): اشرح ليه الإجابة الصح صح بس.",
    "متكتبش مقدمات ولا تلخيص، ومتكررش نص السؤال، ومتتكلمش عن النتيجة أو الدرجة.",
    strict ? "تنبيه: الشرح اللي قبله كان فيه كلام عن ترتيب الاختيارات، وده مرفوض. اكتب الشرح بالاعتماد على نص الإجابات بس." : "",
    "",
    lines,
    "",
    "رجّع JSON بس بالشكل ده:",
    '[{"i": 1, "why": "الشرح"}]',
    "بحيث i هو رقم السؤال زي ما هو مكتوب فوق.",
  ]
    .filter(Boolean)
    .join("\n");
  const result = await callGeminiInteractions(geminiKey, prompt);
  if (!result.ok) return {};
  const parsed = extractJsonArray(result.text);
  if (!parsed) return {};
  const out = {};
  parsed.forEach((row) => {
    const index = Number(row && row.i) - 1;
    const why = normalizeText(String((row && row.why) || "")).slice(0, 600);
    if (Number.isInteger(index) && index >= 0 && index < items.length && why) out[index] = why;
  });
  return out;
}

app.get("/api/challenge/review/:code", requireStudentAuth, challengeLimiter, async (req, res) => {
  try {
    const challenge = await loadChallengeByCode(req.params.code);
    if (!challenge) return res.status(404).json({ success: false, message: "التحدي مش موجود" });
    const isCreator = challenge.creator_phone === req.studentPhone;
    const isOpponent = Boolean(challenge.opponent_phone) && challenge.opponent_phone === req.studentPhone;
    if (!isCreator && !isOpponent) {
      return res.status(403).json({ success: false, message: "انت مش في التحدي ده" });
    }
    // المراجعة بعد التسليم بس: قبل كده الإجابات الصح متاحة لأي حد يفتحها.
    const submittedAt = isCreator ? challenge.creator_finished_at : challenge.opponent_finished_at;
    if (!submittedAt) {
      return res.status(403).json({
        success: false,
        code: "NOT_SUBMITTED",
        message: "المراجعة بتفتح بعد ما تسلّم التحدي.",
      });
    }

    let cached = null;
    try {
      cached = await pgGet(`SELECT payload FROM challenge_reviews WHERE challenge_id = ? AND phone = ?`, [challenge.id, req.studentPhone]);
    } catch (cacheErr) {
      cached = null;
    }
    // النسخة جزء من الكاش: لو حسّنّا الشرح، المراجعة القديمة بتتحسب من جديد.
    if (cached && cached.payload && cached.payload.version === CHALLENGE_REVIEW_VERSION) {
      return res.status(200).json({ success: true, review: cached.payload, cached: true });
    }

    const questions = await challengeQuestionsFromRow(challenge);
    const answerRows = await pgAll(
      `SELECT question_index, answer FROM challenge_answers WHERE challenge_id = ? AND phone = ?`,
      [challenge.id, req.studentPhone],
    );
    const answersByIndex = new Map(
      answerRows.map((row) => [
        Number(row.question_index),
        row.answer === null || row.answer === undefined ? null : Number(row.answer),
      ]),
    );

    const items = questions.map((question, index) => {
      const options = Array.isArray(question.options) ? question.options.map((option) => String(option)) : [];
      const correctIndex = Number.isFinite(Number(question.correct)) ? Number(question.correct) : -1;
      const myIndex = answersByIndex.has(index) ? answersByIndex.get(index) : null;
      return {
        n: index + 1,
        text: String(question.q || ""),
        options,
        correctIndex,
        correctText: options[correctIndex] || "",
        myIndex,
        myText: myIndex !== null && options[myIndex] ? options[myIndex] : "",
        isCorrect: myIndex !== null && myIndex === correctIndex,
        points: questionPoints(question),
        explanation: String(question.exp || "").trim(),
        aiExplanation: false,
      };
    });

    const needAi = items
      .map((item, index) => ({ item, index }))
      .filter((entry) => !entry.item.explanation);
    const toAiPayload = (entry) => ({
      text: entry.item.text,
      options: entry.item.options,
      correctIndex: entry.item.correctIndex,
      myIndex: entry.item.myIndex,
    });
    if (needAi.length) {
      const generated = await aiExplainChallengeQuestions(needAi.map(toAiPayload));
      Object.keys(generated).forEach((key) => {
        const entry = needAi[Number(key)];
        if (entry && generated[key]) {
          entry.item.explanation = generated[key];
          entry.item.aiExplanation = true;
        }
      });
      // شرح اتكلم عن ترتيب الاختيارات = بيتخيل حاجة مش موجودة، فبنعيده مرة واحدة.
      const unsafe = needAi.filter((entry) => explanationLooksUnsafe(entry.item.explanation));
      if (unsafe.length) {
        const retried = await aiExplainChallengeQuestions(unsafe.map(toAiPayload), true);
        unsafe.forEach((entry, position) => {
          const why = retried[position];
          entry.item.explanation = why && !explanationLooksUnsafe(why) ? why : "";
        });
      }
    }

    const review = {
      version: CHALLENGE_REVIEW_VERSION,
      code: challenge.code,
      total: items.length,
      correctCount: items.filter((item) => item.isCorrect).length,
      aiUsed: items.some((item) => item.aiExplanation),
      items,
    };

    try {
      await pgRun(
        `INSERT INTO challenge_reviews (challenge_id, phone, payload) VALUES (?, ?, ?)
         ON CONFLICT (challenge_id, phone) DO UPDATE SET payload = EXCLUDED.payload`,
        [challenge.id, req.studentPhone, JSON.stringify(review)],
      );
    } catch (storeErr) {
      console.log("تعذر تخزين مراجعة التحدي:", storeErr && storeErr.message);
    }

    return res.status(200).json({ success: true, review, cached: false });
  } catch (err) {
    console.log("خطأ في مراجعة التحدي:", err && err.message);
    return res.status(500).json({ success: false, message: "تعذر تحميل المراجعة دلوقتي" });
  }
});

// تاريخ مبارياتي مع الإجماليات وأطول سلسلة فوز.
// اسم صاحب الحساب وقت إنشاء/دخول التحدي — بيتحفظ كـsnapshot مع التحدي.
// عدد أسئلة التحدي المطلوب: ١..٥٠، ولو مش مبعوت أو غلط بنرجع للافتراضي.
function requestedChallengeCount(value, fallback) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) return Math.max(1, Math.min(50, Number(fallback) || 10));
  return Math.max(1, Math.min(50, n));
}

async function challengePartyName(phone) {
  try {
    const user = await pgGet(`SELECT name FROM users WHERE phone = ?`, [phone]);
    return user && user.name ? String(user.name).slice(0, 80) : null;
  } catch (error) {
    return null;
  }
}

app.get("/api/challenge/history", requireStudentAuth, challengeLimiter, async (req, res) => {
  const phone = req.studentPhone;
  try {
    const rows = await pgAll(
      `SELECT * FROM challenges
        WHERE status = 'finished' AND (creator_phone = ? OR opponent_phone = ?)
        ORDER BY finished_at DESC
        LIMIT 30`,
      [phone, phone],
    );
    const phones = new Set();
    rows.forEach((row) => {
      phones.add(row.creator_phone);
      phones.add(row.opponent_phone);
    });
    const users = phones.size
      ? await pgAll(
          `SELECT name, phone, public_id FROM users WHERE phone IN (${Array.from(phones).map(() => "?").join(",")})`,
          Array.from(phones),
        )
      : [];
    const byPhone = new Map(users.map((user) => [user.phone, user]));
    const matches = rows.map((row) => {
      const iAmCreator = row.creator_phone === phone;
      const otherPhone = iAmCreator ? row.opponent_phone : row.creator_phone;
      const other = byPhone.get(otherPhone) || {};
      const myScore = Number((iAmCreator ? row.creator_score : row.opponent_score) || 0);
      const theirScore = Number((iAmCreator ? row.opponent_score : row.creator_score) || 0);
      const myMs = Number((iAmCreator ? row.creator_ms : row.opponent_ms) || 0);
      const theirMs = Number((iAmCreator ? row.opponent_ms : row.creator_ms) || 0);
      let result = "draw";
      if (Number(row.is_draw) !== 1) result = row.winner_phone === phone ? "win" : "lose";
      return {
        code: row.code,
        examId: row.exam_id,
        opponentName:
          other.name ||
          (iAmCreator ? row.opponent_name : row.creator_name) ||
          "طالب",
        opponentPublicId: other.public_id || "",
        questionsCount: Number(row.questions_count || 0),
        myScore,
        theirScore,
        myMs,
        theirMs,
        result,
        myPoints: Number((iAmCreator ? row.creator_points : row.opponent_points) || 0),
        finishedAt: row.finished_at ? new Date(row.finished_at).getTime() : null,
      };
    });
    const totals = { matches: matches.length, wins: 0, losses: 0, draws: 0, bestStreak: 0 };
    let streak = 0;
    matches
      .slice()
      .reverse()
      .forEach((match) => {
        if (match.result === "win") {
          totals.wins += 1;
          streak += 1;
          totals.bestStreak = Math.max(totals.bestStreak, streak);
        } else if (match.result === "lose") {
          totals.losses += 1;
          streak = 0;
        } else {
          totals.draws += 1;
          streak = 0;
        }
      });
    return res.status(200).json({ success: true, matches, totals });
  } catch (err) {
    console.log("خطأ في تاريخ المباريات:", err && err.message);
    return res.status(500).json({ success: false, message: "تعذر تحميل تاريخ المباريات" });
  }
});

require("./ai-admin")(app, { requireAdmin, rateLimit, geminiModelChain, callAICompletion });
// تصحيح إجابات الطلاب بالصورة أو النص (الأسئلة المقالية) — مسارات جديدة بس.
require("./answer-grading")(app, {
  requireAdmin,
  requireStudentAuth,
  rateLimit,
  normalizeText,
  normalizeBranch,
  callGeminiInteractions,
  callAICompletion,
  runtimeUploadDir,
});
require("./agent-api")(app, { db, requireStudentAuth, rateLimit });

// أي مسار API غير معروف يرجع JSON موحّد بدل صفحة HTML.
app.use("/api", (req, res) => {
  res.status(404).json({ success: false, code: "NOT_FOUND", message: "المسار غير موجود" });
});

// التقاط أي أخطاء غير متوقعة في أي راوت (مثل ملفات كبيرة جداً عبر multer)
app.use((err, req, res, next) => {
  console.log("خطأ غير متوقع:", err && err.message);
  if (res.headersSent) return next(err);
  if (err?.code === "INVALID_FILE_TYPE") {
    return res.status(400).json({ success: false, message: "نوع الملف غير مدعوم. استخدم PDF أو DOCX أو TXT أو صورة." });
  }
  if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
    return res.status(400).json({ success: false, message: "حجم الملف أكبر من الحد المسموح (20 ميجابايت)." });
  }
  if (err?.type === "entity.too.large" || err?.status === 413) {
    return res.status(413).json({ success: false, code: "PAYLOAD_TOO_LARGE", message: "البيانات المرسلة أكبر من الحد المسموح" });
  }
  if (err instanceof SyntaxError && err?.status === 400 && "body" in err) {
    return res.status(400).json({ success: false, code: "INVALID_JSON", message: "صيغة البيانات غير صالحة" });
  }
  res
    .status(500)
    .json({ success: false, message: "حدث خطأ غير متوقع في السيرفر" });
});

// التشغيل المحلي فقط؛ Netlify يستورد app عبر netlify/functions/api.js
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, "0.0.0.0", () => {
    console.log(
`السيرفر شغال بتميز على البورت ${PORT} http://localhost:${PORT}`,
    );
  });
}

// تصدير التطبيق لمحول Netlify Functions
module.exports = app;
PUBLIC_PAGE_FILES.add("science.html");


app.get("/api/admin/notes/:id/file", requireAdmin, async (req, res) => {
  const noteId = Number.parseInt(req.params.id, 10);
  if (!Number.isFinite(noteId) || noteId <= 0) return res.status(400).json({ success: false, message: "رقم المذكرة غير صحيح" });
  let row = null;
  try {row = await noteRowById(noteId);
      } catch (err) {
    return res.status(500).json({ success: false, message: "تعذر جلب المذكرة" });
  }
  if (!row) return res.status(404).json({ success: false, message: "المذكرة غير موجودة" });
  const fileRef = String(row.fileUrl || "").trim();if (!fileRef) return res.status(404).json({ success: false, message: "مفيش ملف مرفوع للمذكرة دي" });
  if (isDriveLink(fileRef) || /^https?:\/\//i.test(fileRef)) return res.redirect(fileRef);
  const signed = await getSignedFileUrl(fileRef, 3600);
  return res.redirect(signed);
});
