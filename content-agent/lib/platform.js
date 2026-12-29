// lib/platform.js — عميل HTTP لواجهة وكيل المحتوى على المنصة (/api/agent/*)

class PlatformClient {
  constructor(baseUrl, token) {
    this.baseUrl = String(baseUrl || "").trim().replace(/\/$/, "");
    this.token = String(token || "").trim();
    if (!this.baseUrl) throw new Error("PLATFORM_URL غير مضبوط (رابط الموقع، مثل https://your-site.vercel.app)");
    if (!this.token) throw new Error("AGENT_API_TOKEN غير مضبوط");
  }

  async request(method, path, body) {
    let res;
    try {
      res = await fetch(this.baseUrl + path, {
        method,
        headers: {
          "Content-Type": "application/json",
          "x-agent-token": this.token,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(120000),
      });
    } catch (error) {
      throw new Error(`تعذر الاتصال بالمنصة (${this.baseUrl}): ${error.message}`);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) {
      const err = new Error(data.message || `المنصة ردت بكود ${res.status}`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  status() {
    return this.request("GET", "/api/agent/status");
  }
  content(query = {}) {
    const qs = new URLSearchParams();
    Object.entries(query).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return this.request("GET", `/api/agent/content${suffix}`);
  }
  publishNote(payload) {
    return this.request("POST", "/api/agent/notes", payload);
  }
  publishExam(payload) {
    return this.request("POST", "/api/agent/exams", payload);
  }
  updateExam(id, questions) {
    return this.request("POST", `/api/agent/exams/${Number(id)}/update`, { questions });
  }
  deleteExam(id) {
    return this.request("POST", `/api/agent/exams/${Number(id)}/delete`, {});
  }
  saveReport(payload) {
    return this.request("POST", "/api/agent/reports", payload);
  }
  listReports(limit = 10, includeDetails = false) {
    return this.request(
      "GET",
      `/api/agent/reports?limit=${Number(limit)}${includeDetails ? "&includeDetails=1" : ""}`,
    );
  }
}

module.exports = { PlatformClient };
