/* ==========================================================
   theme-v2.js — مراجعة خارجية، باتش 1
   8) توحيد الأرقام على العربي-الهندي في كل المنصة
   2) حد أدنى 12px لأي نص (احتياطي بعد الـCSS)
   مش بيلمس أي منطق أو بيانات — عرض بس.
   ========================================================== */
(function () {
  "use strict";

  var AR = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
  var SKIP = /^(SCRIPT|STYLE|NOSCRIPT|CODE|PRE|INPUT|TEXTAREA|SELECT|OPTION|svg|SVG)$/;

  function toArabic(text) {
    return text.replace(/[0-9]/g, function (d) {
      return AR[+d];
    });
  }

  function convertNode(node) {
    var parent = node.parentNode;
    if (!parent) return;
    var tag = (parent.tagName || "").toUpperCase();
    if (SKIP.test(tag)) return;
    if (parent.closest && parent.closest("[data-no-ar-num], input, textarea, select")) return;
    if (node.nodeValue && /[0-9]/.test(node.nodeValue)) {
      node.nodeValue = toArabic(node.nodeValue);
    }
  }

  function walk(root) {
    if (!root) return;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var node;
    var batch = [];
    while ((node = walker.nextNode())) batch.push(node);
    for (var i = 0; i < batch.length; i++) convertNode(batch[i]);
  }

  function clampFont(root) {
    if (!root || !root.querySelectorAll) return;
    var els = root.querySelectorAll("*");
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.dataset && el.dataset.fsClamped) continue;
      if (!el.textContent || !el.textContent.trim()) continue;
      var size = parseFloat(getComputedStyle(el).fontSize);
      if (size && size < 12) {
        el.style.fontSize = "12px";
      }
      if (el.dataset) el.dataset.fsClamped = "1";
    }
  }

  function run() {
    try {
      walk(document.body);
      clampFont(document.body);
    } catch (e) {}
  }

  var pending = null;
  function schedule() {
    if (pending) return;
    pending = setTimeout(function () {
      pending = null;
      run();
    }, 120);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", run);
  } else {
    run();
  }
  window.addEventListener("load", run);

  try {
    new MutationObserver(schedule).observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true
    });
  } catch (e) {}
})();
