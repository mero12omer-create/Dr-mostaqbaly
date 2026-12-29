# تقرير التحصين الأمني — منصة دكتور مستقبلي

الفرع: `security-hardening` (مبني على `origin/main` = `de95a78`).
الفرع القديم `fix/security-batch-1` كان مدموج بالكامل في `main` بالفعل (تم التأكد بـ `git merge-base --is-ancestor`).

## 1) إيه اللي اتصلح في الكود

### طبقة حماية مشتركة جديدة: `security.js`
- **هيدرز أمان لكل الصفحات والـ API**: `Content-Security-Policy` مضبوطة، `Strict-Transport-Security`، `X-Frame-Options: SAMEORIGIN`، `X-Content-Type-Options: nosniff`، `Referrer-Policy: strict-origin-when-cross-origin`، `Permissions-Policy`، `Cross-Origin-Opener-Policy`، `Cross-Origin-Resource-Policy`، وإخفاء `X-Powered-By`.
- **قفل CORS**: مفيش أي `Access-Control-Allow-Origin`، وأي طلب `Origin`/`Referer` من نطاق تاني بيترفض 403 (`CORS_BLOCKED`)، وكمان طلبات preflight من نطاق غريب بترفض.
- **حماية CSRF**: أي طلب يعدّل بيانات لازم يكون JSON أو معاه توكن، وأي POST بنموذج HTML بدون توكن بيترفض 403 (`CSRF_BLOCKED`).
- **تنقية المدخلات**: منع prototype pollution (`__proto__`/`constructor`/`prototype`) في الـ body والـ query، رفض المسارات اللي فيها `..`/`%00`، وحد أقصى لطول قيم الاستعلام.
- **حد عام للطلبات**: 600 طلب في الدقيقة على `/api` لكل IP (بالإضافة للحدود الموجودة لكل مسار).
- **ردود أخطاء موحّدة**: أي مسار `/api` غير موجود يرجّع JSON 404، والأخطاء غير المتوقعة بترجع رسالة عامة بدون تفاصيل داخلية.

### تعديلات `server.js`
- **جسم الطلب**: الحد العام اتخفض من 25 ميجا لـ 1 ميجا (8 ميجا لشات الأدمن اللي بيبعت ملفات base64). ده بيقلل هجمات الإغراق.
- **دخول الأدمن**: مقارنة كلمة السر بقت ثابتة الزمن (`safeEqual`) بدل `!==`، مع حد لطول كلمة السر.
- **`/api/exams/:examId/check`**: بقى يتحقق إن الحساب مش معطل وإن الامتحان يخص فرع الطالب (قبل كده كان أي طالب مسجل يقدر يصحح أسئلة امتحان فرع تاني).
- **`requireStudentSession` (المحتوى العام)**: بقى مش يثق في `phone` اللي يبعته العميل؛ الفرع بييجي من اختيار الواجهة أو من جلسة الطالب الموثقة بس.
- **`/api/search` والمصادر في `/api/chat`**: وقف إرجاع روابط الملفات الخام للمذكرات للزوار؛ الرابط الحقيقي بيجي بس من `/api/notes` بجلسة طالب مسجل.
- **`/api/challenge/answer`**: التحقق إن الإجابة رقم صحيح جوه عدد اختيارات السؤال (قبل كده أي رقم كان بيتسجل).
- **مكافآت التحدي (`/api/challenge/finish`)**: مفيش نقاط لو اللاعب جاوب صح على ولا سؤال، وحد أقصى 8 مباريات مكافأة في اليوم لكل حساب — لمنع مزارع النقاط بإنشاء تحديات فاضية وتسليمها فورًا.
- **`/api/register`**: حدود أقصى لطول الاسم والهاتف والإيميل وكلمة السر.
- **`/api/chat`**: حد أقصى 1500 حرف للسؤال.
- **إيميل الترحيب**: اسم الطالب بيتعمله escape قبل ما يدخل في HTML الإيميل.
- **`/api/update-points`**: كان مقفول بالفعل (410) واتأكدنا إنه مش بيقبل أي طلب.

### ثغرات كانت مسدودة من قبل (اتأكدنا منها بالاختبار)
- تسريب إجابات الامتحانات في `GET /api/exams` (الأسئلة بترجع بدون `correct`/`exp`).
- التصحيح النهائي بيتم من الإجابات المسجلة على السيرفر مش من إجابات المتصفح، ومفيش إعادة تسليم لنفس الامتحان.
- أسئلة العلوم MCQ بترجع بدون الإجابة الصحيحة.
- `/api/admin/*` كلها محتاجة توكن أدمن، وتوكن الطالب مش شغال عليها.
- `/api/agent/*` محتاجة `AGENT_API_TOKEN` بمقارنة ثابتة الزمن.
- تسجيل الخروج/تعطيل الحساب/تغيير كلمة السر بيلغي الجلسات.

## 2) الاختبار الهجومي

ملف الاختبار: `../security-test.js` (خارج الريبو) — بيشغّل `server.js` الحقيقي على قاعدة بيانات وهمية في الذاكرة (pg-mem).
النتيجة: **67 اختبار ناجح، 0 فاشل**.

اللي اتغطى: كل الصفحات 200 + الهيدرز، منع قراءة `.env`/`server.js`/`db.js`/`package.json`، منع path traversal، SQLi في الدخول، XSS في الشات، prototype pollution، توكن طالب مزوّر، توكن طالب على مسارات الأدمن، تخمين كلمة سر الأدمن (حظر 429)، IDOR في الملف الشخصي/الملفات/الشهادات/التحدي، تزوير إجابات الامتحان، تسريب إجابات الامتحانات والعلوم، التلاعب بالنقاط وزراعة نقاط التحدي، CSRF/CORS من نطاق غريب، جسم كبير (413)، JSON تالف (400)، المسارات غير الموجودة (404 JSON)، وكل الميزات الشغالة (تسجيل، دخول، بروفايل، صدارة، مذكرات، مواد، مذاكرة، علوم، تحديات، شات، دعم، تسجيل خروج).

**تحذير بخصوص الاختبار**: الاختبار اتعمل على قاعدة بيانات وهمية (pg-mem) مش Supabase الحقيقية، ومفيش متصفح حقيقي اتفتح. يعني المنطق والـ API والهيدرز اتأكدوا، لكن **لازم تجربة يدوية سريعة على Vercel بعد النشر** (سجل دخول، امتحان، تحدي، شات).

## 3) حاجات لازم صاحب المنصة يعملها بنفسه (مش كود)

### أ) Supabase — تشغيل RLS (مهم جدًا)
دلوقتي السيرفر بيتصل بقاعدة البيانات بمستخدم `postgres` (owner) فبيتخطى RLS. لو مفتاح Supabase اتسرب يومًا، أي حد هيعرف يقرأ/يكتب كل الجداول. اعمل الآتي:
1. من Supabase Dashboard → Authentication → Revoke/تدوير أي `service_role` أو `anon` key قديم كان مستخدم، وحدّث `SUPABASE_SERVICE_KEY` في Vercel.
2. غيّر كلمة سر قاعدة البيانات (`DATABASE_URL`) لو أي حد شافها قبل كده.
3. شغّل RLS على كل الجداول (SQL Editor):
```sql
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE certificates ENABLE ROW LEVEL SECURITY;
ALTER TABLE exam_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE exam_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE exam_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE otp_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE otp_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE active_study_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE gamification ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_badges ENABLE ROW LEVEL SECURITY;
ALTER TABLE science_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE science_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE science_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE challenge_friends ENABLE ROW LEVEL SECURITY;
ALTER TABLE challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE challenge_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE challenge_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_essay_grades ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_reports ENABLE ROW LEVEL SECURITY;
```
من غير policies، أي وصول بمفتاح anon هيتقفل خالص. السيرفر (Postgres owner) هيفضل شغال عادي. **اختبر الموقع بعدها**.
4. خلي الـ Bucket (`notes-files`) **Private** في Supabase Storage (الكود بيعتمد على Signed URLs).

### ب) متغيرات بيئة في Vercel (Project Settings → Environment Variables)
- `ADMIN_PASSWORD`: كلمة سر قوية جديدة (24 حرف+)، ولو كانت قديمة اتغيرت.
- `AGENT_API_TOKEN`: توكن طويل عشوائي جديد (32 حرف+).
- `DATABASE_CA_CERT`: شهادة CA بتاعة Supabase (Database → Settings → SSL) عشان يتشغّل التحقق الكامل من TLS بدل `rejectUnauthorized:false`.
- `SUPABASE_SERVICE_KEY` / `DATABASE_URL` / `GEMINI_API_KEY` / `AI_API_KEY` / `EMAIL_PASS`: لو أي واحد فيهم ظهر في شات أو لوج أو ملف قديم، **اعمله rotate**.
- اتأكد إن `.env` مش مرفوع على GitHub (موجود في `.gitignore`) وإن مفيش أسرار في history الريبو.

### ج) إعدادات Vercel
- Deployments → Production: تأكد إن HTTPS إجباري (Vercel بيعمل redirect HTTPS افتراضيًا)، وهيدرز الأمان بقت بتيجي من السيرفر.
- لو فيه Custom Domain، تأكد إن `www` و non-www بيودّوا لنفس النطاق (عشان فحص الـ Origin).
- فعّل Deployment Protection/2FA على حساب Vercel وحساب GitHub.
- Vercel Functions → Max Duration ثابت على 120 ثانية من `vercel.json` (مش مشكلة أمنية لكن بيربط بحد الطلبات).

### د) حاجات متعمولة عمدًا ومحتاجة قرار منك (مش اتغيرتش عشان متكسرش الميزات)
- **CSP فيها `'unsafe-inline'`** للسكريبتات والستايلات لأن أغلب الصفحات فيها `<script>`/`style` inline. أي XSS في صفحة هيبقى أخطر شوية. الحل الصح مستقبلًا: نقل السكريبتات لملفات خارجية واستخدام nonces. كود الواجهة الحالي بيعمل escape للأسماء والرسائل في كل مكان فحصته (الصدارة، التحدي، الشات، المذكرات، العلوم، لوحة الأدمن، الدعم).
- **التوكنات متخزنة في `localStorage`** (طالب/أدمن). ده أسهل في XSS. الحل الأقوى: HttpOnly cookies مع CSRF token، لكنه تغيير كبير في كل الصفحات.
- **تعداد الحسابات**: `/api/register` بيقول "رقم الهاتف مسجل مسبقًا" (وسابقًا `/api/check-phone` اتقفل). ده مقصود لتحسين تجربة المستخدم.
- **`/api/essay-grade`** بيسمح بتصحيح مقالي لأي سؤال حتى لو مش موجود في جدول أسئلة العلوم، وده ممكن يُستخدم كبروكسي AI مجاني بحد 15 طلب/10 دقايق/طالب.
- **`/api/chat`** بدون تسجيل دخول (بحد 30 طلب/5 دقايق/IP) — مقصود عشان الزوار.
- **RP: الصلاحيات على مستوى Supabase** — لازم تعملها انت (فوق).

## 4) الرفع على GitHub
مفيش توكن GitHub متاح في بيئة الشغل، فالـ commit اتعمل محليًا بس على فرع `security-hardening`.
لرفعه:
```bash
git push origin security-hardening:main
```
أو افتح PR من `security-hardening` على `main` من GitHub.
