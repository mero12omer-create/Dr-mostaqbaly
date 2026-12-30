// security.js
// طبقة حماية مشتركة لكل مسارات /api + هيدرز أمان لكل الصفحات.
// بتشتغل مع Express ومحتاجة express-rate-limit الموجود أصلاً في المشروع.

const crypto = require("crypto");
const rateLimit = require("express-rate-limit");

// مقارنة ثابتة الزمن للنصوص (توكنات/هاشات) عشان ما تتسربش بالتوقيت.
function safeEqual(a, b) {
  const ha = crypto.createHash("sha256").update(String(a ?? "")).digest();
  const hb = crypto.createHash("sha256").update(String(b ?? "")).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// رد خطأ موحّد لكل مسارات الـ API.
function errorResponse(res, status, code, message) {
  return res.status(status).json({ success: false, code, message });
}

// نص نظيف: من غير حروف تحكم، وبحد أقصى للطول.
function cleanText(value, maxLength = 500) {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim()
    .slice(0, maxLength);
}

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

// إزالة أي مفاتيح خطرة (prototype pollution) من جسم الطلب.
function sanitizeValue(value, depth = 0) {
  if (depth > 12 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.slice(0, 500).map((item) => sanitizeValue(item, depth + 1));
  }
  const out = {};
  for (const key of Object.keys(value)) {
    if (DANGEROUS_KEYS.has(key)) continue;
    out[key] = sanitizeValue(value[key], depth + 1);
  }
  return out;
}

function requestHost(req) {
  return String(req.headers["x-forwarded-host"] || req.headers.host || "")
    .split(",")[0]
    .trim()
    .toLowerCase();
}

// هل العنوان (Origin/Referer) تابع لنفس نطاق الموقع؟
function isSameOrigin(value, req) {
  try {
    const url = new URL(String(value));
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    return url.host.toLowerCase() === requestHost(req);
  } catch (_) {
    return false;
  }
}

// نطاقات التخزين المسموح للصفحات تتصل بيها مباشرة (Supabase Storage).
// عارض المذكرات بيجيب ملف الـPDF من تخزين المنصة بـ fetch، فلازم النطاق ده
// يكون مسموح في connect-src؛ من غيره المتصفح بيمنع الطلب وبيظهر للطالب
// «الملف مش متاح دلوقتي» مع إن الملف موجود.
function storageConnectSources() {
  const sources = [];
  const raw = String(process.env.SUPABASE_URL || "").trim();
  if (raw) {
    try {
      const url = new URL(raw);
      if (url.protocol === "https:" || url.protocol === "http:") sources.push(url.origin);
    } catch (_) {
      /* قيمة غير صالحة — هنرجع للاحتياطي تحت */
    }
  }
  // لو المتغير مش متاح وقت التشغيل، نسمح بنطاقات Supabase بس.
  if (!sources.length) sources.push("https://*.supabase.co");
  return sources;
}

// هيدرز الأمان لكل الاستجابات
function securityHeaders(req, res, next) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
  res.setHeader("X-DNS-Prefetch-Control", "off");
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' data: https:",
      "connect-src " + ["'self'"].concat(storageConnectSources()).join(" "),
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'self'",
      "upgrade-insecure-requests",
    ].join("; "),
  );
  if (String(req.path || "").startsWith("/api/")) {
    res.setHeader("Cache-Control", "no-store");
  }
  next();
}

// حماية CORS + CSRF لمسارات الـ API:
// - مفيش سماح لأي نطاق خارجي (مش بنبعت Access-Control-Allow-Origin).
// - أي طلب من Origin/Referer مختلف بيترفض.
// - أي طلب معدّل للبيانات (POST/PUT/PATCH/DELETE) لازم يكون JSON أو معاه توكن.
function apiGuard(req, res, next) {
  const origin = req.headers.origin;
  if (String(req.path || "").includes("..")) {
    return errorResponse(res, 400, "BAD_REQUEST", "طلب غير صالح");
  }
  if (origin) {
    if (!isSameOrigin(origin, req)) {
      return errorResponse(res, 403, "CORS_BLOCKED", "الطلبات من نطاق آخر ممنوعة");
    }
    if (req.method === "OPTIONS") {
      res.setHeader("Allow", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
      return res.status(204).end();
    }
  } else if (req.method === "OPTIONS") {
    return errorResponse(res, 403, "CORS_BLOCKED", "الطلبات من نطاق آخر ممنوعة");
  }
  if (req.headers.referer && !isSameOrigin(req.headers.referer, req)) {
    return errorResponse(res, 403, "CORS_BLOCKED", "الطلبات من نطاق آخر ممنوعة");
  }
  const unsafeMethod = !["GET", "HEAD", "OPTIONS"].includes(req.method);
  if (unsafeMethod) {
    const contentType = String(req.headers["content-type"] || "").toLowerCase();
    const hasToken = Boolean(
      req.headers["x-student-token"] ||
        req.headers["x-admin-token"] ||
        req.headers["x-agent-token"] ||
        req.headers.authorization,
    );
    const isJson = contentType.startsWith("application/json");
    // النماذج القديمة (form/urlencoded/multipart) من غير توكن ومن غير Origin = محاولة CSRF.
    if (!hasToken && !isJson && !origin && !req.headers.referer) {
      return errorResponse(res, 403, "CSRF_BLOCKED", "طلب غير مسموح");
    }
  }
  next();
}

// تنقية المدخلات: منع prototype pollution، ورفض المسارات/الاستعلامات المشبوهة.
function inputGuard(req, res, next) {
  const rawUrl = String(req.originalUrl || "");
  if (/%2e%2e|%2f%2e|%00/i.test(rawUrl)) {
    return errorResponse(res, 400, "BAD_REQUEST", "طلب غير صالح");
  }
  if (req.body && typeof req.body === "object") {
    if (Array.isArray(req.body)) {
      return errorResponse(res, 400, "BAD_REQUEST", "صيغة البيانات غير صالحة");
    }
    req.body = sanitizeValue(req.body);
  }
  const query = req.query || {};
  for (const key of Object.keys(query)) {
    if (DANGEROUS_KEYS.has(key)) {
      return errorResponse(res, 400, "BAD_REQUEST", "طلب غير صالح");
    }
    const value = query[key];
    if (typeof value === "string" && value.length > 1000) {
      return errorResponse(res, 400, "BAD_REQUEST", "المدخل أطول من المسموح");
    }
  }
  next();
}

// تركيب طبقة الحماية على التطبيق. لازم تتنادى قبل تعريف أي راوت.
function applySecurity(app, options = {}) {
  app.disable("x-powered-by");

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: Number(options.apiRequestsPerMinute) || 600,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, code: "RATE_LIMITED", message: "طلبات كثيرة جداً، استنى شوية" },
  });
  const authLimiterFactory = (windowMs, max, message) =>
    rateLimit({
      windowMs,
      max,
      standardHeaders: true,
      legacyHeaders: false,
      message: { success: false, code: "RATE_LIMITED", message },
    });

  app.use(securityHeaders);
  app.use("/api", apiLimiter);
  app.use("/api", apiGuard);

  return { apiLimiter, authLimiterFactory, errorResponse, cleanText, safeEqual };
}

module.exports = {
  applySecurity,
  securityHeaders,
  apiGuard,
  inputGuard,
  safeEqual,
  errorResponse,
  cleanText,
  sanitizeValue,
  isSameOrigin,
  storageConnectSources,
};
