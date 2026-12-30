/* ==========================================================
   admin-dashboard.js — تبويب "لوحة المعلومات" في لوحة الأدمن
   بيقرأ من /api/admin/dashboard (محمي بتوكن الأدمن) وبيعرض
   الإحصائيات وجدول الطلاب. مفيش أي كتابة على البيانات من هنا.
   ========================================================== */
(function () {
  "use strict";

  var state = { days: 7, metric: "views", page: 1, search: "", loading: false };

  var METRICS = {
    views: { label: "المشاهدات", key: "views", color: "#7657FF" },
    signups: { label: "التسجيلات", key: "signups", color: "#34D399" },
    memoOpens: { label: "فتحات المذكرات", key: "memoOpens", color: "#F59E0B" },
  };

  function token() {
    return localStorage.getItem("adminToken") || "";
  }

  function num(value) {
    var n = Number(value || 0);
    try {
      return n.toLocaleString("en-US");
    } catch (e) {
      return String(n);
    }
  }

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function dateOnly(value) {
    if (!value) return "—";
    var d = new Date(value);
    if (isNaN(d.getTime())) return "—";
    try {
      return d.toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric" });
    } catch (e) {
      return d.toISOString().slice(0, 10);
    }
  }

  function dateTime(value) {
    if (!value) return "—";
    var d = new Date(value);
    if (isNaN(d.getTime())) return "—";
    try {
      return d.toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
    } catch (e) {
      return d.toISOString().slice(0, 16).replace("T", " ");
    }
  }

  // صيغة مختصرة عشان عمود "آخر دخول" يبقى ضيق: 5د / 3س / 2ي
  function since(value) {
    if (!value) return "—";
    var d = new Date(value);
    if (isNaN(d.getTime())) return "—";
    var mins = Math.round((Date.now() - d.getTime()) / 60000);
    if (mins < 1) return "الآن";
    if (mins < 60) return num(mins) + "د";
    var hours = Math.round(mins / 60);
    if (hours < 24) return num(hours) + "س";
    var days = Math.round(hours / 24);
    if (days < 30) return num(days) + "ي";
    return dateOnly(value);
  }

  function dayLabel(iso) {
    var parts = String(iso || "").split("-");
    if (parts.length !== 3) return iso;
    return parts[2] + "/" + parts[1];
  }

  async function api(path) {
    var res = await fetch(path, { headers: { "x-admin-token": token() }, cache: "no-store" });
    if (res.status === 401) throw new Error("expired");
    var data = await res.json();
    if (!data || !data.success) throw new Error((data && data.message) || "فشل تحميل البيانات");
    return data;
  }

  function statCard(opts) {
    return (
      '<div class="dash-stat' + (opts.accent ? " is-accent" : "") + '">' +
      '<span class="dash-ic">' + opts.icon + "</span>" +
      '<span class="dash-num">' + num(opts.value) + "</span>" +
      '<span class="dash-lbl">' + esc(opts.label) + "</span>" +
      (opts.sub ? '<span class="dash-sub">' + esc(opts.sub) + "</span>" : "") +
      "</div>"
    );
  }

  function renderStats(totals) {
    var box = document.getElementById("dashStats");
    if (!box) return;
    box.innerHTML = [
      statCard({ icon: '<svg viewBox="0 0 24 24" fill="none" stroke="#7657FF" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8.4" r="3.2"/><path d="M3.4 20c1.3-3.2 3.5-4.8 5.6-4.8s4.3 1.6 5.6 4.8"/><path d="M16 6.2a3 3 0 0 1 0 5.6"/><path d="M17.6 15.6c1.6.5 2.7 2 3.4 4.4"/></svg>', label: "إجمالي الطلاب", value: totals.students, sub: "متعطل: " + num(totals.disabled_students), accent: true }),
      statCard({ icon: '<svg viewBox="0 0 24 24" fill="none" stroke="#16A34A" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.4"/><path d="M12 8.2v7.6M8.2 12h7.6"/></svg>', label: "مسجلين النهاردة", value: totals.students_today, sub: "آخر ٧ أيام: " + num(totals.students_new_7) }),
      statCard({ icon: '<svg viewBox="0 0 24 24" fill="none" stroke="#0EA5E9" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 13.4h3.4l2.2-6.2 3.4 11 2.4-7.4 1.8 2.6H21"/></svg>', label: "طلاب نشطين", value: totals.active_7, sub: "آخر ٢٤ ساعة: " + num(totals.active_today) }),
      statCard({ icon: '<svg viewBox="0 0 24 24" fill="none" stroke="#7657FF" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M2.8 12s3.4-6 9.2-6 9.2 6 9.2 6-3.4 6-9.2 6-9.2-6-9.2-6z"/><circle cx="12" cy="12" r="2.6"/></svg>', label: "مشاهدات الصفحات", value: totals.views_total, sub: "النهاردة: " + num(totals.views_today) }),
      statCard({ icon: '<svg viewBox="0 0 24 24" fill="none" stroke="#F59E0B" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.4h7l5 5v12.2H6z"/><path d="M13 3.4v5h5"/><path d="M9 13h6M9 16.4h6"/></svg>', label: "فتحات المذكرات", value: totals.memo_opens, sub: "النهاردة: " + num(totals.memo_opens_today) }),
      statCard({ icon: '<svg viewBox="0 0 24 24" fill="none" stroke="#2563EB" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.6v10.2"/><path d="m7.8 9.8 4.2 4.2 4.2-4.2"/><path d="M4.6 19.4h14.8"/></svg>', label: "تحميلات المذكرات", value: totals.memo_downloads, sub: "النهاردة: " + num(totals.memo_downloads_today) }),
      statCard({ icon: '<svg viewBox="0 0 24 24" fill="none" stroke="#7C3AED" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3.4h6"/><path d="M10.4 3.4v5.2L6.2 17a2.4 2.4 0 0 0 2.1 3.6h7.4a2.4 2.4 0 0 0 2.1-3.6l-4.2-8.4V3.4"/><path d="M8 14.4h8"/></svg>', label: "امتحانات متسلمة", value: totals.exams_taken, sub: "النهاردة: " + num(totals.exams_today) }),
      statCard({ icon: '<svg viewBox="0 0 24 24" fill="none" stroke="#0F766E" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14.6 3.6H6v16.8h8.6"/><path d="M12 12h8"/><path d="m17.4 8.6 3.4 3.4-3.4 3.4"/></svg>', label: "دخول النهاردة", value: totals.logins_today, sub: "زوار النهاردة: " + num(totals.visitors_today) }),
    ].join("");
  }

  function renderChart(series) {
    var box = document.getElementById("dashChart");
    if (!box) return;
    var metric = METRICS[state.metric] || METRICS.views;
    var rows = series || [];
    if (!rows.length) {
      box.innerHTML = '<p class="dash-empty">مفيش بيانات لسه.</p>';
      return;
    }
    var max = 1;
    rows.forEach(function (row) {
      max = Math.max(max, Number(row[metric.key] || 0));
    });
    var maxBar = 140;
    var html = rows
      .map(function (row, i) {
        var value = Number(row[metric.key] || 0);
        var h = value > 0 ? Math.max(3, Math.round((value / max) * maxBar)) : 3;
        var showValue = rows.length <= 10 || i === rows.length - 1;
        var showDay = rows.length <= 10 || i % 5 === 0 || i === rows.length - 1;
        return (
          '<div class="dash-col" title="' + esc(row.date) + ": " + num(value) + '">' +
          (showValue ? '<span class="dash-bval">' + num(value) + "</span>" : "") +
          '<div class="dash-bar' + (value > 0 ? "" : " is-zero") + '" style="height:' + h + 'px"></div>' +
          '<span class="dash-bday">' + (showDay ? esc(dayLabel(row.date)) : "") + "</span>" +
          "</div>"
        );
      })
      .join("");
    box.innerHTML = '<div class="dash-bars">' + html + "</div>";
  }

  function renderTopMemos(list) {
    var box = document.getElementById("dashTopMemos");
    if (!box) return;
    if (!list || !list.length) {
      box.innerHTML = '<p class="dash-empty">لسه مفيش فتح أو تحميل لمذكرة. أول ما الطلاب يفتحوا المذكرات هتظهر هنا.</p>';
      return;
    }
    box.innerHTML =
      '<ul class="dash-top-list">' +
      list
        .map(function (item, i) {
          return (
            '<li><span class="dash-rank">' + num(i + 1) + "</span>" +
            '<span class="dash-title">' + esc(item.title || "مذكرة") + "</span>" +
            '<span class="dash-count">' + num(item.opens) + " فتح · " + num(item.downloads) + " تحميل</span></li>"
          );
        })
        .join("") +
      "</ul>";
  }

  function statusPill(student) {
    if (Number(student.disabled) === 1) return '<span class="dash-pill is-off">معطل</span>';
    var seen = student.last_seen_at ? new Date(student.last_seen_at).getTime() : 0;
    if (seen && Date.now() - seen < 7 * 86400000) return '<span class="dash-pill">نشط</span>';
    var created = student.created_at ? new Date(student.created_at).getTime() : 0;
    if (created && Date.now() - created < 3 * 86400000) return '<span class="dash-pill is-new">جديد</span>';
    return '<span class="dash-pill is-off">غايب</span>';
  }

  function renderStudents(data) {
    var box = document.getElementById("dashStudents");
    if (!box) return;
    var rows = data.students || [];
    if (!rows.length) {
      box.innerHTML = '<p class="dash-empty">' + (state.search ? "مفيش طالب بالاسم أو الرقم ده." : "لسه مفيش طلاب مسجلين.") + "</p>";
      var pagerEmpty = document.getElementById("dashPager");
      if (pagerEmpty) pagerEmpty.innerHTML = "";
      return;
    }
    box.innerHTML =
      '<div class="dash-table-wrap"><table class="dash-table"><thead><tr>' +
      "<th>الطالب</th><th>التليفون</th><th class=\"dash-opt\">الفرع</th><th class=\"dash-opt\">تاريخ التسجيل</th><th>آخر دخول</th>" +
      "<th>امتحانات</th><th>مذكرات</th><th class=\"dash-opt\">الحالة</th>" +
      "</tr></thead><tbody>" +
      rows
        .map(function (s) {
          return (
            "<tr><td>" + esc(s.name || "—") + "</td>" +
            '<td dir="ltr">' + esc(s.phone || "—") + "</td>" +
            "<td class=\"dash-opt\">" + esc(s.branch || "عام") + "</td>" +
            "<td class=\"dash-opt\">" + dateOnly(s.created_at) + "</td>" +
            "<td>" + (s.last_login_at ? since(s.last_login_at) : "—") + "</td>" +
            "<td>" + num(s.exams_taken) + "</td>" +
            "<td>" + num(s.memos_opened) + "</td>" +
            "<td class=\"dash-opt\">" + statusPill(s) + "</td></tr>"
          );
        })
        .join("") +
      "</tbody></table></div>";

    var pages = Math.max(1, Math.ceil(Number(data.total || 0) / Number(data.limit || 20)));
    var pager = document.getElementById("dashPager");
    if (pager) {
      pager.innerHTML =
        '<button type="button" data-dash-page="prev"' + (state.page <= 1 ? " disabled" : "") + ">السابق</button>" +
        "<span>صفحة " + num(state.page) + " من " + num(pages) + " · " + num(data.total) + " طالب</span>" +
        '<button type="button" data-dash-page="next"' + (state.page >= pages ? " disabled" : "") + ">التالي</button>";
    }
  }

  function showError(message) {
    var box = document.getElementById("dashStats");
    if (box) box.innerHTML = '<p class="dash-empty">' + esc(message) + "</p>";
  }

  async function loadDashboard() {
    if (!token() || !document.getElementById("dashTab")) return;
    state.loading = true;
    var stamp = document.getElementById("dashStamp");
    if (stamp) stamp.textContent = "جاري التحديث…";
    try {
      var data = await api("/api/admin/dashboard?days=" + state.days);
      renderStats(data.totals || {});
      state.lastSeries = data.series || [];
      renderChart(state.lastSeries);
      renderTopMemos(data.topMemos || []);
      if (stamp) stamp.textContent = "آخر تحديث: " + dateTime(new Date().toISOString());
    } catch (err) {
      showError(err && err.message === "expired" ? "انتهت جلسة الأدمن، سجّل دخول من جديد." : "تعذر تحميل الإحصائيات، جرّب التحديث.");
      if (stamp) stamp.textContent = "";
    } finally {
      state.loading = false;
    }
  }

  async function loadDashboardStudents() {
    if (!token() || !document.getElementById("dashStudents")) return;
    try {
      var query = "/api/admin/dashboard/students?limit=15&page=" + state.page + "&q=" + encodeURIComponent(state.search);
      var data = await api(query);
      renderStudents(data);
    } catch (err) {
      var box = document.getElementById("dashStudents");
      if (box) box.innerHTML = '<p class="dash-empty">تعذر تحميل جدول الطلاب.</p>';
    }
  }

  function syncChips() {
    document.querySelectorAll("[data-dash-days]").forEach(function (btn) {
      btn.classList.toggle("is-on", Number(btn.getAttribute("data-dash-days")) === state.days);
    });
    document.querySelectorAll("[data-dash-metric]").forEach(function (btn) {
      btn.classList.toggle("is-on", btn.getAttribute("data-dash-metric") === state.metric);
    });
  }

  function bind() {
    var root = document.getElementById("dashTab");
    if (!root || root.getAttribute("data-dash-bound") === "1") return;
    root.setAttribute("data-dash-bound", "1");
    root.addEventListener("click", function (event) {
      var target = event.target.closest("[data-dash-days],[data-dash-metric],[data-dash-page],[data-dash-refresh]");
      if (!target) return;
      if (target.hasAttribute("data-dash-days")) {
        state.days = Number(target.getAttribute("data-dash-days")) === 30 ? 30 : 7;
        syncChips();
        loadDashboard();
      } else if (target.hasAttribute("data-dash-metric")) {
        state.metric = target.getAttribute("data-dash-metric");
        syncChips();
        if (state.lastSeries) renderChart(state.lastSeries);
      } else if (target.hasAttribute("data-dash-refresh")) {
        loadDashboard();
        loadDashboardStudents();
      } else if (target.hasAttribute("data-dash-page")) {
        state.page += target.getAttribute("data-dash-page") === "next" ? 1 : -1;
        if (state.page < 1) state.page = 1;
        loadDashboardStudents();
      }
    });
    var search = document.getElementById("dashStudentSearch");
    if (search) {
      var timer = null;
      search.addEventListener("input", function () {
        clearTimeout(timer);
        timer = setTimeout(function () {
          state.search = search.value.trim();
          state.page = 1;
          loadDashboardStudents();
        }, 350);
      });
    }
    syncChips();
  }

  window.loadDashboard = loadDashboard;
  window.loadDashboardStudents = loadDashboardStudents;

  document.addEventListener("DOMContentLoaded", function () {
    if (!document.getElementById("dashTab")) return;
    bind();
    if (token()) {
      loadDashboard();
      loadDashboardStudents();
    }
  });
})();
