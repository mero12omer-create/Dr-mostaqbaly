/* analytics.js — تسجيل بسيط لأحداث المذكرات (فتح/تحميل) عشان لوحة معلومات الأدمن.
   مفيش أي بيانات شخصية بتتبعت: المسار + رقم المذكرة + توكن الطالب لو موجود. */
(function () {
  "use strict";
  function studentToken() {
    try {
      return localStorage.getItem("studentAuthToken") || "";
    } catch (e) {
      return "";
    }
  }
  window.DM_track = function (kind, data) {
    try {
      var payload = { kind: kind, path: String(location.pathname || "").replace(/^\/+/, "") };
      if (data && data.noteId) payload.noteId = Number(data.noteId) || null;
      var headers = { "Content-Type": "application/json" };
      var t = studentToken();
      if (t) headers["x-student-token"] = t;
      fetch("/api/track", { method: "POST", headers: headers, body: JSON.stringify(payload), keepalive: true }).catch(function () {});
    } catch (e) {
      /* التتبّع عمره ما يعطّل الصفحة */
    }
  };
})();
