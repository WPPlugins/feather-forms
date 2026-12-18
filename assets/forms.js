(() => {
  "use strict";
  let captchaAPI;
  function randomToken() {
    if (typeof crypto !== "undefined") {
      if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
      if (typeof crypto.getRandomValues === "function") {
        const bytes = new Uint8Array(16);
        crypto.getRandomValues(bytes);
        return Array.from(bytes, (byte) =>
          byte.toString(16).padStart(2, "0"),
        ).join("");
      }
    }
    return Date.now().toString(36) + Math.random().toString(36).slice(2);
  }
  function loadCaptcha(key) {
    if (window.grecaptcha?.execute) return Promise.resolve(window.grecaptcha);
    if (captchaAPI) return captchaAPI;
    captchaAPI = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      let timer;
      window.noesisFormsCaptchaReady = () => {
        clearTimeout(timer);
        resolve(window.grecaptcha);
      };
      script.src =
        "https://www.google.com/recaptcha/api.js?onload=noesisFormsCaptchaReady&render=" +
        encodeURIComponent(key);
      script.async = true;
      script.defer = true;
      const fail = () => {
        clearTimeout(timer);
        script.remove();
        captchaAPI = null;
        reject(
          new Error(
            "The spam check could not load. Please check your connection and try again.",
          ),
        );
      };
      script.onerror = fail;
      timer = setTimeout(fail, 15000);
      document.head.append(script);
    });
    return captchaAPI;
  }
  const textValue = (v) => (Array.isArray(v) ? v.join(" ") : String(v ?? ""));
  function matches(conditions, values) {
    if (!conditions?.rules?.length) return true;
    const tests = conditions.rules.map((r) => {
      const a = values[r.field] ?? "",
        list = Array.isArray(a) ? a.map(String) : [String(a)],
        t = list.join(" "),
        v = String(r.value);
      switch (r.operator) {
        case "equals":
          return list.includes(v);
        case "not_equals":
          return !list.includes(v);
        case "contains":
          return t.toLowerCase().includes(v.toLowerCase());
        case "is_empty":
          return t === "";
        case "is_not_empty":
          return t !== "";
        case "greater":
          return (
            t !== "" &&
            v !== "" &&
            Number.isFinite(Number(t)) &&
            Number(t) > Number(v)
          );
        case "less":
          return (
            t !== "" &&
            v !== "" &&
            Number.isFinite(Number(t)) &&
            Number(t) < Number(v)
          );
        default:
          return false;
      }
    });
    return conditions.mode === "any"
      ? tests.some(Boolean)
      : tests.every(Boolean);
  }
  function calculate(expression) {
    const s = expression.replace(/\s/g, ""),
      tokens = s.match(/\d+(?:\.\d+)?|\.\d+|[()+*\/-]/g) || [];
    if (!s || tokens.join("") !== s) return null;
    let i = 0;
    const factor = () => {
      let t = tokens[i];
      if (t === "+" || t === "-") {
        i++;
        const v = factor();
        return v === null ? null : t === "-" ? -v : v;
      }
      if (t === "(") {
        i++;
        const v = sum();
        if (tokens[i++] !== ")") return null;
        return v;
      }
      if (t === undefined || !/^\d|^\.\d/.test(t)) return null;
      i++;
      return Number(t);
    };
    const term = () => {
      let a = factor();
      if (a === null) return null;
      while (["*", "/"].includes(tokens[i])) {
        const op = tokens[i++],
          b = factor();
        if (b === null || (op === "/" && b === 0)) return null;
        a = op === "*" ? a * b : a / b;
      }
      return a;
    };
    const sum = () => {
      let a = term();
      if (a === null) return null;
      while (["+", "-"].includes(tokens[i])) {
        const op = tokens[i++],
          b = term();
        if (b === null) return null;
        a = op === "+" ? a + b : a - b;
      }
      return a;
    };
    const v = sum();
    return i === tokens.length &&
      v !== null &&
      Number.isFinite(v) &&
      Math.abs(v) <= 1e12
      ? v
      : null;
  }
  const conversionReferences = new Set();
  async function trackSuccess(config, result, wrap) {
    let remembered = [];
    try {
      remembered = JSON.parse(
        sessionStorage.getItem("noesis-form-conversions") || "[]",
      );
    } catch {}
    if (!Array.isArray(remembered)) remembered = [];
    if (
      conversionReferences.has(result.reference) ||
      remembered.includes(result.reference)
    )
      return;
    conversionReferences.add(result.reference);
    try {
      sessionStorage.setItem(
        "noesis-form-conversions",
        JSON.stringify([...remembered, result.reference].slice(-100)),
      );
    } catch {}
    const s = config.conversions || {},
      detail = { form_id: config.id, reference: result.reference },
      base = { form_id: String(config.id), event_id: result.reference };
    wrap.dispatchEvent(
      new CustomEvent("noesis:form-success", { bubbles: true, detail }),
    );
    if (s.conversion_gtm) {
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({ event: "noesis_form_success", ...detail });
    }
    const pending = [];
    const google = (event, params) => {
      if (typeof window.gtag !== "function") return;
      pending.push(
        new Promise((resolve) => {
          const timer = setTimeout(resolve, 1200);
          window.gtag("event", event, {
            ...params,
            event_callback: () => {
              clearTimeout(timer);
              resolve();
            },
            event_timeout: 1000,
          });
        }),
      );
    };
    if (s.conversion_ga4)
      google(s.conversion_ga4_event || "generate_lead", base);
    const money =
      s.conversion_value !== "" && s.conversion_value !== undefined
        ? {
            value: Number(s.conversion_value),
            currency: s.conversion_currency || "INR",
          }
        : {};
    if (s.conversion_ads)
      google("conversion", {
        send_to: s.conversion_ads,
        transaction_id: result.reference,
        ...money,
      });
    if (s.conversion_meta && typeof window.fbq === "function")
      window.fbq("track", "Lead", money, { eventID: result.reference });
    if (result.redirect && pending.length) await Promise.all(pending);
  }
  document.querySelectorAll("[data-nf-wrap]").forEach((wrap) => {
    if (wrap.dataset.nfReady) return;
    wrap.dataset.nfReady = "1";
    const config = JSON.parse(
        wrap.querySelector("[data-nf-config]").textContent,
      ),
      form = wrap.querySelector("form"),
      pages = [...form.querySelectorAll("[data-nf-page]")],
      errorBox = form.querySelector("[data-nf-errors]"),
      status = form.querySelector("[data-nf-status]"),
      back = form.querySelector("[data-nf-back]"),
      next = form.querySelector("[data-nf-next]"),
      send = form.querySelector("[data-nf-submit]"),
      progress = form.querySelector("[data-nf-progress]");
    const fields = config.schema.pages.flatMap((p) => p.fields),
      fieldMap = new Map(fields.map((f) => [f.id, f])),
      nodes = new Map(
        [...form.querySelectorAll("[data-nf-field]")].map((n) => [
          n.dataset.nfField,
          n,
        ]),
      );
    let current = 0,
      values = {},
      visiblePages = [],
      sending = false,
      tokenRefreshing = false;
    form.noValidate = true;
    const controls = (node) => [
      ...node.querySelectorAll("input,select,textarea"),
    ];
    function valueOf(f) {
      const node = nodes.get(f.id),
        inputs = controls(node);
      if (f.type === "checkbox" || f.type === "consent")
        return inputs[0]?.checked ? "yes" : "";
      if (f.type === "checkboxes")
        return inputs.filter((x) => x.checked).map((x) => x.value);
      if (f.type === "radio" || f.type === "rating")
        return inputs.find((x) => x.checked)?.value || "";
      if (f.type === "multiselect")
        return [...(inputs[0]?.selectedOptions || [])].map((x) => x.value);
      if (f.type === "file")
        return [...(inputs[0]?.files || [])].map((x) => x.name);
      if (f.type === "repeater")
        return [...node.querySelectorAll(".nf-repeater-row")]
          .map((row) =>
            Object.fromEntries(
              [...row.querySelectorAll("input")].map((x) => [
                x.dataset.column,
                x.value,
              ]),
            ),
          )
          .filter((r) => Object.values(r).some(Boolean));
      return inputs[0]?.value || "";
    }
    function update() {
      values = {};
      visiblePages = [];
      config.schema.pages.forEach((page, index) => {
        const showPage = matches(page.conditions, values);
        if (showPage) visiblePages.push(index);
        page.fields.forEach((f) => {
          const node = nodes.get(f.id),
            show = showPage && matches(f.conditions, values);
          node.hidden = !show || f.type === "hidden";
          node.dataset.nfVisible = show ? "1" : "0";
          controls(node).forEach((input) => (input.disabled = !show));
          if (show) {
            if (f.type === "calculation") {
              const expression = f.formula.replace(
                  /\{([a-z0-9_-]+)\}/g,
                  (_, id) =>
                    "(" +
                    (Number.isFinite(Number(values[id]))
                      ? Number(values[id])
                      : 0) +
                    ")",
                ),
                n = calculate(expression);
              controls(node)[0].value = n === null ? "" : n.toFixed(f.decimals);
            }
            values[f.id] = valueOf(f);
          }
          if (f.type === "range")
            node.querySelector("output").textContent = valueOf(f);
        });
      });
      if (!visiblePages.includes(current)) current = visiblePages[0] ?? 0;
      showCurrent(false);
    }
    function showCurrent(focus) {
      pages.forEach((page, index) => {
        page.hidden = index !== current || !visiblePages.includes(index);
      });
      const position = visiblePages.indexOf(current),
        total = visiblePages.length;
      back.hidden = position <= 0;
      next.hidden = position >= total - 1;
      send.hidden = position < total - 1;
      if (progress) {
        progress.hidden = total < 2;
        progress.querySelector("[data-nf-step-label]").textContent =
          config.schema.pages[current]?.title || "";
        progress.querySelector("[data-nf-step-count]").textContent =
          `${position + 1} of ${total}`;
        const percent = Math.round(((position + 1) / Math.max(1, total)) * 100);
        progress
          .querySelector("[role=progressbar]")
          .setAttribute("aria-valuenow", percent);
        progress.querySelector(".nf-progress-track span").style.width =
          percent + "%";
      }
      if (focus) {
        const legend = pages[current].querySelector("legend");
        legend.tabIndex = -1;
        legend.focus();
        pages[current].scrollIntoView({ block: "start", behavior: "auto" });
      }
    }
    function clearErrors() {
      errorBox.hidden = true;
      errorBox.replaceChildren();
      nodes.forEach((node) => {
        node.querySelector("[data-nf-field-error]")?.replaceChildren();
        controls(node).forEach((x) => {
          x.removeAttribute("aria-invalid");
          x.setCustomValidity("");
        });
      });
    }
    function showErrors(message, errors = {}) {
      errorBox.replaceChildren();
      const intro = document.createElement("strong");
      intro.textContent = message;
      errorBox.append(intro);
      const list = document.createElement("ul");
      Object.entries(errors).forEach(([id, error]) => {
        const node = nodes.get(id),
          f = fieldMap.get(id);
        if (!node || !f) return;
        const span = node.querySelector("[data-nf-field-error]");
        if (span) span.textContent = error;
        controls(node).forEach((x) => x.setAttribute("aria-invalid", "true"));
        const li = document.createElement("li"),
          link = document.createElement("a");
        const input = controls(node)[0];
        link.href = "#" + (input?.id || node.id || "");
        link.textContent = `${f.label}: ${error}`;
        link.addEventListener("click", (event) => {
          event.preventDefault();
          const index = pages.findIndex((p) => p.contains(node));
          if (index >= 0) {
            current = index;
            showCurrent(false);
          }
          input?.focus();
          node.scrollIntoView({ block: "center" });
        });
        li.append(link);
        list.append(li);
      });
      if (list.childNodes.length) errorBox.append(list);
      errorBox.hidden = false;
      errorBox.focus();
    }
    function validatePage(index) {
      const errors = {};
      config.schema.pages[index].fields.forEach((f) => {
        const node = nodes.get(f.id);
        if (
          node.dataset.nfVisible !== "1" ||
          ["heading", "paragraph", "divider", "hidden", "calculation"].includes(
            f.type,
          )
        )
          return;
        const val = valueOf(f),
          empty = Array.isArray(val) ? !val.length : val === "";
        if (f.required && empty) errors[f.id] = "Please complete this field.";
        const inputs = controls(node);
        for (const input of inputs) {
          if (input.disabled) continue;
          if (!input.checkValidity()) {
            errors[f.id] = input.validationMessage;
            break;
          }
        }
        if (f.type === "file") {
          const files = [...(inputs[0]?.files || [])];
          if (files.length > f.max_files)
            errors[f.id] = `Choose no more than ${f.max_files} files.`;
          if (files.some((x) => x.size > f.max_mb * 1024 * 1024))
            errors[f.id] = `Each file must be smaller than ${f.max_mb} MB.`;
        }
      });
      return errors;
    }
    function addRow(f) {
      const target = nodes.get(f.id).querySelector("[data-nf-rows]");
      if (target.children.length >= f.max_rows) return;
      const row = document.createElement("div");
      row.className = "nf-repeater-row";
      const cells = document.createElement("div");
      cells.className = "nf-repeater-cells";
      f.columns.forEach((c) => {
        const label = document.createElement("label");
        label.textContent = c.label;
        const input = document.createElement("input");
        input.type = c.type;
        input.className = config.frameworkClasses?.input || "";
        if (c.type === "number") input.step = "any";
        label.className = config.frameworkClasses?.label || "";
        input.dataset.column = c.id;
        input.maxLength = 500;
        input.name = `fields[${f.id}][${randomToken()}][${c.id}]`;
        label.append(input);
        cells.append(label);
      });
      // The entire row shares one key, so columns stay together in submitted data.
      const rowKey = randomToken();
      cells
        .querySelectorAll("input")
        .forEach(
          (x) => (x.name = `fields[${f.id}][${rowKey}][${x.dataset.column}]`),
        );
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className =
        "nf-remove-row " + (config.frameworkClasses?.back || "");
      remove.textContent = "Remove row";
      remove.addEventListener("click", () => {
        row.remove();
        update();
        nodes.get(f.id).querySelector("[data-nf-add]").disabled = false;
      });
      row.append(cells, remove);
      target.append(row);
      nodes.get(f.id).querySelector("[data-nf-add]").disabled =
        target.children.length >= f.max_rows;
      update();
      cells.querySelector("input")?.focus();
    }
    fields
      .filter((f) => f.type === "repeater")
      .forEach((f) =>
        nodes
          .get(f.id)
          .querySelector("[data-nf-add]")
          .addEventListener("click", () => addRow(f)),
      );
    form.addEventListener("input", () => {
      if (!sending) update();
    });
    form.addEventListener("change", () => {
      if (!sending) update();
    });
    next.addEventListener("click", () => {
      clearErrors();
      update();
      const errors = validatePage(current);
      if (Object.keys(errors).length)
        return showErrors("Please check these answers.", errors);
      current = visiblePages[visiblePages.indexOf(current) + 1];
      showCurrent(true);
    });
    back.addEventListener("click", () => {
      clearErrors();
      current = visiblePages[visiblePages.indexOf(current) - 1];
      showCurrent(true);
    });
    const warmCaptcha = () => {
      if (config.captcha.required && config.captcha.siteKey)
        loadCaptcha(config.captcha.siteKey).catch(() => {});
    };
    form.addEventListener("focusin", warmCaptcha, { once: true });
    form.addEventListener("pointerdown", warmCaptcha, {
      once: true,
      passive: true,
    });
    async function refreshToken() {
      if (tokenRefreshing) return;
      tokenRefreshing = true;
      try {
        const r = await fetch(config.tokenEndpoint, {
            credentials: "same-origin",
            cache: "no-store",
            headers: config.restNonce ? { "X-WP-Nonce": config.restNonce } : {},
          }),
          data = await r.json();
        if (!r.ok) throw new Error("Refresh the page to use this form.");
        form.elements.nf_nonce.value = data.nonce;
        form.elements.nf_started.value = data.started;
      } finally {
        tokenRefreshing = false;
      }
    }
    form.addEventListener(
      "submit",
      async (event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (sending) return;
        clearErrors();
        update();
        if (visiblePages.indexOf(current) < visiblePages.length - 1) { next.click(); return; }
        for (const index of visiblePages) {
          const errors = validatePage(index);
          if (Object.keys(errors).length) {
            current = index;
            showCurrent(false);
            return showErrors("Please check these answers.", errors);
          }
        }
        if (config.preview) {
          status.textContent = "Preview only. No response was sent.";
          return;
        }
        sending = true;
        send.disabled = true;
        next.disabled = true;
        back.disabled = true;
        status.textContent = "Sending your message…";
        form.setAttribute("aria-busy", "true");
        try {
          const data = new FormData(form);
        // One JSON answer envelope avoids PHP max_input_vars truncating repeating rows.
        for (const key of [...data.keys()]) if (key.startsWith('fields[')) data.delete(key);
        data.set('nf_answers', JSON.stringify(values));
          if (config.captcha.required) {
            if (!config.captcha.siteKey)
              throw new Error(
                "The spam check is unavailable. Please contact us using the email address on this website.",
              );
            const api = await loadCaptcha(config.captcha.siteKey);
            await new Promise((resolve) => api.ready(resolve));
            const token = await api.execute(config.captcha.siteKey, {
              action: "enquiry",
            });
            if (!token)
              throw new Error(
                "The spam check could not complete. Please try again.",
              );
            data.set("g-recaptcha-response", token);
          }
          const response = await fetch(config.endpoint, {
            method: "POST",
            body: data,
            credentials: "same-origin",
            headers: {
              Accept: "application/json",
              ...(config.restNonce ? { "X-WP-Nonce": config.restNonce } : {}),
            },
          });
          let result;
          try {
            result = await response.json();
          } catch {
            throw new Error(
              "We could not confirm your message. Please try again. Your request reference will prevent a duplicate.",
            );
          }
          if (!response.ok) {
            showErrors(
              result.message || "Your message could not be sent.",
              result.data?.fields || {},
            );
            if (result.data?.refresh) await refreshToken();
            return;
          }
          await trackSuccess(config, result, wrap).catch(() => {});
          if (result.redirect) {
            location.assign(result.redirect);
            return;
          }
          const success = wrap.querySelector("[data-nf-success]"),
            title = document.createElement("h2"),
            message = document.createElement("p");
          title.textContent = result.title;
          message.textContent = result.message;
          success.replaceChildren(title, message);
          form.hidden = true;
          success.hidden = false;
          success.focus();
        } catch (error) {
          showErrors(
            error.message || "Please check your connection and try again.",
          );
        } finally {
          sending = false;
          send.disabled = false;
          next.disabled = false;
          back.disabled = false;
          status.textContent = "";
          form.removeAttribute("aria-busy");
        }
      },
      true,
    );
    update();
  });
})();
