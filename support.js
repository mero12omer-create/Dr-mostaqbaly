// زر «كلّم الدعم» — بيتحمّل في كل صفحة من السيرفر، وبيبعث الرسالة على /api/support
(function () {
  if (window.__supportWidgetLoaded) return;
  window.__supportWidgetLoaded = true;
  if (document.body) boot();
  else document.addEventListener("DOMContentLoaded", boot);

  function boot() {
  var path = String(location.pathname || "/");
  var isAdminPage = /admin(-support)?\.html$/i.test(path);

  var style = document.createElement("style");
  style.textContent = [
    "#supportWidgetBtn{position:fixed;left:16px;bottom:16px;z-index:9990;display:inline-flex;align-items:center;gap:8px;",
    "padding:11px 16px;border:0;border-radius:999px;cursor:pointer;font-family:inherit;font-size:14px;font-weight:700;",
    "color:#fff;background:linear-gradient(135deg,var(--primary,#2563eb),var(--primary-dark,#1d4ed8));",
    "box-shadow:0 8px 22px rgba(15,23,42,.22)}",
    "#supportWidgetBtn .support-emoji{font-size:18px;line-height:1}",
    "#supportWidgetBtn.support-lift{bottom:88px}",
    "@media (max-width:640px){",
    "#supportWidgetBtn{padding:0;width:54px;height:54px;justify-content:center;left:12px;bottom:12px}",
    "#supportWidgetBtn .support-emoji{font-size:24px}",
    "#supportWidgetBtn .support-label{display:none}",
    "#supportWidgetBtn.support-lift{bottom:12px}",
    ".container{padding-bottom:110px}",
    "}",
    "#supportWidgetBtn:hover{filter:brightness(1.06)}",
    "#supportAdminLink{position:fixed;left:16px;bottom:16px;z-index:9998;display:inline-flex;align-items:center;gap:8px;",
    "padding:11px 16px;border-radius:999px;text-decoration:none;font-family:inherit;font-size:14px;font-weight:700;",
    "color:#fff;background:#0f172a;box-shadow:0 8px 22px rgba(15,23,42,.22)}",
    "#supportOverlay{position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,.55);display:flex;align-items:center;",
    "justify-content:center;padding:16px;direction:rtl;font-family:inherit}",
    "#supportCard{width:100%;max-width:440px;background:var(--card-bg,#fff);color:var(--text,#0f172a);",
    "border-radius:18px;padding:20px;box-shadow:0 24px 60px rgba(15,23,42,.35);max-height:92vh;overflow:auto}",
    "#supportCard h3{margin:0 0 6px;font-size:19px}",
    "#supportCard p.supportHint{margin:0 0 14px;font-size:13px;color:var(--text-light,#64748b);line-height:1.6}",
    ".supportField{display:block;margin-bottom:12px;font-size:13px;font-weight:700}",
    ".supportField span{display:block;margin-bottom:6px}",
    ".supportField input,.supportField textarea{width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;",
    "border:1px solid var(--border,#e2e8f0);background:var(--bg,#f8fafc);color:inherit;font-family:inherit;font-size:14px}",
    ".supportField textarea{min-height:110px;resize:vertical}",
    ".supportActions{display:flex;gap:10px;margin-top:4px}",
    ".supportActions button{flex:1;padding:11px;border-radius:10px;border:0;cursor:pointer;font-family:inherit;",
    "font-size:14px;font-weight:700}",
    "#supportSend{background:var(--primary,#2563eb);color:#fff}",
    "#supportCancel{background:transparent;color:inherit;border:1px solid var(--border,#e2e8f0)}",
    "#supportStatus{margin-top:10px;font-size:13px;font-weight:700;min-height:18px}",
    "#supportStatus.ok{color:#16a34a}#supportStatus.err{color:#dc2626}",
    "#supportInlineLink{display:block;width:100%;margin:10px 0 0;padding:9px 12px;border-radius:10px;cursor:pointer;",
    "border:1px dashed var(--border,#cbd5e1);background:transparent;color:var(--text-light,#64748b);",
    "font-family:inherit;font-size:12.5px;font-weight:700;text-align:center}",
    "#supportInlineLink:hover{color:var(--primary,#2563eb);border-color:var(--primary,#2563eb)}",
  ].join("");
  document.head.appendChild(style);

  if (isAdminPage) {
    var adminLink = document.createElement("a");
    adminLink.id = "supportAdminLink";
    adminLink.href = "/admin-support.html";
    adminLink.textContent = "📨 رسائل الدعم";
    document.body.appendChild(adminLink);
    return;
  }

  // صفحة الشات: مفيش زرار عايم خالص (كان بيغطي زرار الإرسال).
  // بدله سطر ثابت فوق مربع الكتابة.
  var composer = document.querySelector(".chat-input-area");
  if (composer && composer.parentNode) {
    var inlineLink = document.createElement("button");
    inlineLink.type = "button";
    inlineLink.id = "supportInlineLink";
    inlineLink.textContent = "الإجابة مش واضحة؟ كلّم الدعم 💬";
    inlineLink.addEventListener("click", openModal);
    composer.parentNode.insertBefore(inlineLink, composer);
    return;
  }

  var btn = document.createElement("button");
  btn.id = "supportWidgetBtn";
  btn.type = "button";
  btn.setAttribute("aria-label", "كلّم الدعم");
  btn.innerHTML = '<span class="support-emoji">💬</span><span class="support-label">كلّم الدعم</span>';
  document.body.appendChild(btn);

  // على الموبايل الزرار بيبقى دايرة صغيرة، وبيطلع فوق أي شريط إدخال ثابت
  // (زي شات المعلم) عشان ما يغطيش زرار الإرسال
  function applySupportLayout() {
    var hasBottomBar = !!document.querySelector(".chat-input-area, .exam-bottom-bar, .fixed-bottom-bar");
    btn.classList.toggle("support-lift", hasBottomBar);
  }
  applySupportLayout();
  window.addEventListener("resize", applySupportLayout);

  var overlay = null;

  function closeModal() {
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    overlay = null;
  }

  function openModal() {
    if (overlay) return;
    overlay = document.createElement("div");
    overlay.id = "supportOverlay";
    overlay.innerHTML = [
      '<div id="supportCard" role="dialog" aria-modal="true" aria-labelledby="supportTitle">',
      '<h3 id="supportTitle">كلّم الدعم 💬</h3>',
      '<p class="supportHint">اكتب اسمك وإيه اللي حصل أو إيه اللي محتاج يتحسن، والرسالة بتوصل لإدارة المنصة.</p>',
      '<label class="supportField"><span>اسمك</span><input id="supportName" type="text" maxlength="80" autocomplete="name"></label>',
      '<label class="supportField"><span>الرسالة</span><textarea id="supportMessage" maxlength="2000" placeholder="إيه المشكلة أو الاقتراح؟"></textarea></label>',
      '<label class="supportField"><span>وسيلة تواصل (اختياري)</span><input id="supportContact" type="text" maxlength="120" placeholder="رقم أو إيميل لو عايز رد"></label>',
      '<div class="supportActions"><button id="supportSend" type="button">إرسال</button><button id="supportCancel" type="button">إلغاء</button></div>',
      '<div id="supportStatus"></div>',
      "</div>",
    ].join("");
    document.body.appendChild(overlay);

    var savedName = "";
    try { savedName = localStorage.getItem("userName") || ""; } catch (e) { savedName = ""; }
    var nameInput = overlay.querySelector("#supportName");
    if (savedName) nameInput.value = savedName;
    overlay.querySelector("#supportCancel").addEventListener("click", closeModal);
    overlay.addEventListener("click", function (event) {
      if (event.target === overlay) closeModal();
    });
    overlay.querySelector("#supportSend").addEventListener("click", send);
    setTimeout(function () { nameInput.focus(); }, 30);
  }

  function setStatus(text, kind) {
    var el = overlay && overlay.querySelector("#supportStatus");
    if (!el) return;
    el.textContent = text;
    el.className = kind || "";
  }

  function send() {
    if (!overlay) return;
    var name = overlay.querySelector("#supportName").value.trim();
    var message = overlay.querySelector("#supportMessage").value.trim();
    var contact = overlay.querySelector("#supportContact").value.trim();
    var sendBtn = overlay.querySelector("#supportSend");

    if (name.length < 2) return setStatus("اكتب اسمك الأول", "err");
    if (message.length < 5) return setStatus("اكتب الرسالة الأول", "err");

    sendBtn.disabled = true;
    setStatus("بنبعث…", "");

    fetch("/api/support", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name, message: message, contact: contact, page: path }),
    })
      .then(function (res) { return res.json().then(function (data) { return { ok: res.ok, data: data }; }); })
      .then(function (result) {
        if (!result.ok || !result.data || !result.data.success) {
          throw new Error((result.data && result.data.message) || "تعذر إرسال الرسالة");
        }
        overlay.querySelector("#supportMessage").value = "";
        overlay.querySelector("#supportContact").value = "";
        setStatus("وصلت الرسالة، شكراً لك ✅", "ok");
        setTimeout(closeModal, 1800);
      })
      .catch(function (error) {
        sendBtn.disabled = false;
        setStatus(error.message || "تعذر إرسال الرسالة، حاول تاني", "err");
      });
  }

  btn.addEventListener("click", openModal);
}
})();
