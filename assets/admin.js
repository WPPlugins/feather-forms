(() => {
  "use strict";
  const { createElement: h, useState, useEffect, useRef } = wp.element,
    C = window.NF_ADMIN,
    root = document.getElementById("noesis-forms-admin");
  const randomToken = () => {
      if (typeof crypto !== "undefined") {
        if (typeof crypto.randomUUID === "function") {
          return crypto.randomUUID().replaceAll("-", "");
        }
        if (typeof crypto.getRandomValues === "function") {
          const bytes = new Uint8Array(10);
          crypto.getRandomValues(bytes);
          return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
        }
      }
      return Date.now().toString(36) + Math.random().toString(36).slice(2);
    },
    clone = (o) => JSON.parse(JSON.stringify(o)),
    uid = (p) => p + "_" + randomToken().slice(0, 10),
    cls = (...a) => a.filter(Boolean).join(" ");
  async function api(path, method = "GET", body) {
    const response = await fetch(C.root + path, {
      method,
      credentials: "same-origin",
      headers: { "X-WP-Nonce": C.nonce, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error(
        "The server did not return a valid response. Please try again.",
      );
    }
    if (!response.ok)
      throw new Error(data.message || "The request could not be completed.");
    return data;
  }
  const Button = ({ children, primary = false, danger = false, ...props }) =>
    h(
      "button",
      {
        type: "button",
        className: cls(
          "nf-a-button",
          primary && "nf-a-primary",
          danger && "nf-a-danger",
        ),
        ...props,
      },
      children,
    );
  function Input({
    label,
    value,
    onChange,
    type = "text",
    help,
    options,
    rows = 3,
    readOnly = false,
    ...props
  }) {
    const id = useRef(uid("control")).current;
    return h(
      "div",
      { className: "nf-a-control" },
      h("label", { htmlFor: id }, label),
      options
        ? h(
            "select",
            {
              id,
              value: value ?? "",
              onChange: (e) => onChange(e.target.value),
              ...props,
            },
            options.map((o) =>
              h(
                "option",
                {
                  key: typeof o === "string" ? o : o.value,
                  value: typeof o === "string" ? o : o.value,
                },
                typeof o === "string" ? o : o.label,
              ),
            ),
          )
        : type === "textarea"
          ? h("textarea", {
              id,
              rows,
              value: value ?? "",
              onChange: (e) => onChange(e.target.value),
              readOnly,
              ...props,
            })
          : h("input", {
              id,
              type,
              value: value ?? "",
              onChange: (e) => onChange(e.target.value),
              readOnly,
              ...props,
            }),
      help && h("small", null, help),
    );
  }
  function Toggle({ label, value, onChange, help }) {
    return h(
      "label",
      { className: "nf-a-toggle" },
      h("input", {
        type: "checkbox",
        checked: !!value,
        onChange: (e) => onChange(e.target.checked),
      }),
      h("span", null, h("strong", null, label), help && h("small", null, help)),
    );
  }
  function MigrationCenter({ onError, onComplete }) {
    const [sources, setSources] = useState([]),
      [source, setSource] = useState(""),
      [formId, setFormId] = useState(""),
      [preview, setPreview] = useState(null),
      [mapping, setMapping] = useState({}),
      [store, setStore] = useState(""),
      [includeEntries, setIncludeEntries] = useState(true),
      [loading, setLoading] = useState(true),
      [running, setRunning] = useState(false),
      [progress, setProgress] = useState(null),
      [result, setResult] = useState(null);
    const selectedSource = sources.find((item) => item.key === source),
      selectedForm = selectedSource?.forms.find(
        (item) => String(item.id) === String(formId),
      );
    useEffect(() => {
      api("migration/sources")
        .then((data) => {
          setSources(data);
          if (data[0]) {
            setSource(data[0].key);
            setFormId(String(data[0].forms[0]?.id || ""));
          }
        })
        .catch((e) => onError(e.message))
        .finally(() => setLoading(false));
    }, []);
    useEffect(() => {
      if (!source || !formId) {
        setPreview(null);
        return;
      }
      let current = true;
      setLoading(true);
      setResult(null);
      api(
        `migration/preview?source=${encodeURIComponent(source)}&form_id=${encodeURIComponent(formId)}`,
      )
        .then((data) => {
          if (!current) return;
          setPreview(data);
          setMapping(data.mapping || {});
          setStore(data.stores?.[0]?.key || "");
          setIncludeEntries(!!data.entry_count);
        })
        .catch((e) => current && onError(e.message))
        .finally(() => current && setLoading(false));
      return () => {
        current = false;
      };
    }, [source, formId]);
    const chooseSource = (value) => {
      setSource(value);
      const found = sources.find((item) => item.key === value);
      setFormId(String(found?.forms[0]?.id || ""));
    };
    const setMap = (key, name, value) =>
      setMapping((old) => ({
        ...old,
        [key]: { ...old[key], [name]: value },
      }));
    async function start() {
      if (!preview || running) return;
      setRunning(true);
      setResult(null);
      onError("");
      let cursor = 0,
        totals = { imported: 0, skipped: 0, failed: 0 },
        response;
      try {
        do {
          response = await api("migration/import", "POST", {
            source,
            form_id: formId,
            mapping,
            store,
            include_entries: includeEntries,
            cursor,
          });
          Object.keys(totals).forEach(
            (key) => (totals[key] += Number(response.stats?.[key]) || 0),
          );
          cursor = response.cursor;
          setProgress({ current: cursor, total: response.total });
        } while (response.has_more);
        setResult({ ...response, stats: totals });
        onComplete();
      } catch (e) {
        onError(e.message);
      } finally {
        setRunning(false);
      }
    }
    if (loading && !sources.length)
      return h("main", { className: "nf-a-main" }, h("div", { className: "nf-a-loading" }, "Looking for forms…"));
    return h(
      "main",
      { className: "nf-a-main nf-a-migration" },
      h(
        "div",
        { className: "nf-a-heading" },
        h(
          "div",
          null,
          h("p", { className: "nf-a-eyebrow" }, "IMPORT & MIGRATE"),
          h("h1", null, "Bring your forms and enquiries with you."),
          h(
            "p",
            null,
            "Choose an existing form, review how its fields will map, then import it without changing the original plugin or its records.",
          ),
        ),
      ),
      !sources.length
        ? h(
            "section",
            { className: "nf-a-empty" },
            h("h2", null, "No supported form plugin was found."),
            h(
              "p",
              null,
              "Install or activate Contact Form 7, Gravity Forms, WPForms or Fluent Forms, then return here. Feather Forms also supports additional adapters registered by developers.",
            ),
          )
        : h(
            "div",
            { className: "nf-a-migrate-layout" },
            h(
              "section",
              { className: "nf-a-panel nf-a-migrate-source" },
              h("h2", null, "1. Choose the source"),
              h(Input, {
                label: "Form plugin",
                value: source,
                onChange: chooseSource,
                options: sources.map((item) => ({ value: item.key, label: item.label })),
              }),
              h(Input, {
                label: "Existing form",
                value: formId,
                onChange: setFormId,
                options: (selectedSource?.forms || []).map((item) => ({
                  value: String(item.id),
                  label:
                    item.name +
                    (item.imported_form_id ? " — already linked" : ""),
                })),
              }),
              selectedForm?.imported_form_id
                ? h(
                    "div",
                    { className: "nf-a-callout nf-a-callout-blue" },
                    h("strong", null, "Previously imported"),
                    h(
                      "p",
                      null,
                      "The existing Feather Form will be reused. Only enquiries not imported before will be added.",
                    ),
                  )
                : null,
              preview &&
                h(
                  "div",
                  { className: "nf-a-migrate-summary" },
                  h("strong", null, preview.fields.length),
                  h("span", null, "fields found"),
                  h("strong", null, preview.entry_count || 0),
                  h("span", null, "enquiries available"),
                ),
              preview?.stores?.length
                ? h(Input, {
                    label: "Enquiries stored by",
                    value: store,
                    onChange: setStore,
                    options: preview.stores.map((item) => ({
                      value: item.key,
                      label: `${item.label} — ${item.count} enquiries`,
                    })),
                    help:
                      preview.stores.length > 1
                        ? "Choose one store so the same submission is not copied twice."
                        : "Historical enquiries remain in their original storage too.",
                  })
                : null,
              preview &&
                h(Toggle, {
                  label: "Import existing enquiries",
                  value: includeEntries,
                  onChange: setIncludeEntries,
                  help: preview.entry_count
                    ? "Original dates and available read, spam and starred states are retained."
                    : "No supported enquiry database was found for this form.",
                }),
            ),
            h(
              "section",
              { className: "nf-a-panel nf-a-migrate-map" },
              h("h2", null, "2. Review field mapping"),
              h(
                "p",
                { className: "nf-a-muted" },
                selectedForm?.imported_form_id
                  ? "The saved mapping for this form will be reused."
                  : "Change a label or destination type before importing. Fields can be left out.",
              ),
              loading
                ? h("div", { className: "nf-a-loading" }, "Reading the source form…")
                : preview &&
                  h(
                    "div",
                    { className: "nf-a-map-table", role: "table", "aria-label": "Field mapping" },
                    h(
                      "div",
                      { className: "nf-a-map-row nf-a-map-head", role: "row" },
                      h("span", { role: "columnheader" }, "Import"),
                      h("span", { role: "columnheader" }, "Source field"),
                      h("span", { role: "columnheader" }, "Feather field"),
                      h("span", { role: "columnheader" }, "Type"),
                    ),
                    preview.fields.map((field) => {
                      const value = mapping[field.source_key] || {};
                      return h(
                        "div",
                        { className: "nf-a-map-row", role: "row", key: field.source_key },
                        h(
                          "span",
                          { role: "cell" },
                          h("input", {
                            type: "checkbox",
                            checked: value.include !== false,
                            disabled: !!selectedForm?.imported_form_id,
                            "aria-label": "Import " + field.label,
                            onChange: (e) => setMap(field.source_key, "include", e.target.checked),
                          }),
                        ),
                        h(
                          "span",
                          { role: "cell" },
                          h("strong", null, field.label),
                          h("small", null, field.source_type + " · " + field.source_key),
                          field.warning && h("em", null, field.warning),
                        ),
                        h(
                          "span",
                          { role: "cell" },
                          h("input", {
                            value: value.label || "",
                            disabled: !!selectedForm?.imported_form_id,
                            "aria-label": "Destination label for " + field.label,
                            onChange: (e) => setMap(field.source_key, "label", e.target.value),
                          }),
                        ),
                        h(
                          "span",
                          { role: "cell" },
                          h(
                            "select",
                            {
                              value: value.type || field.type,
                              disabled: !!selectedForm?.imported_form_id,
                              "aria-label": "Destination type for " + field.label,
                              onChange: (e) => setMap(field.source_key, "type", e.target.value),
                            },
                            Object.entries(C.types).map(([key, label]) =>
                              h("option", { key, value: key }, label),
                            ),
                          ),
                        ),
                      );
                    }),
                  ),
            ),
            h(
              "section",
              { className: "nf-a-panel nf-a-migrate-run" },
              h("h2", null, "3. Import"),
              h(
                "p",
                null,
                "The imported form starts as a draft. Historical enquiries do not send notifications, CRM updates or conversion events.",
              ),
              preview?.warnings?.map((warning, index) =>
                h("div", { className: "nf-a-callout", key: index }, warning),
              ),
              running &&
                h(
                  "div",
                  { className: "nf-a-import-progress", role: "status" },
                  h("strong", null, "Importing…"),
                  h(
                    "span",
                    null,
                    progress?.total
                      ? `${Math.min(progress.current, progress.total)} of ${progress.total} enquiries checked`
                      : "Creating the form",
                  ),
                  h("progress", {
                    max: progress?.total || 1,
                    value: Math.min(progress?.current || 0, progress?.total || 1),
                  }),
                ),
              result &&
                h(
                  "div",
                  { className: "nf-a-import-result", role: "status" },
                  h("h3", null, "Import complete"),
                  h("p", null, h("strong", null, result.form_name), " is ready as a draft."),
                  h(
                    "ul",
                    null,
                    h("li", null, `${result.stats.imported} enquiries imported`),
                    h("li", null, `${result.stats.skipped} existing enquiries skipped`),
                    result.stats.failed
                      ? h("li", null, `${result.stats.failed} enquiries need review`)
                      : null,
                  ),
                  h("a", { className: "nf-a-button nf-a-primary", href: result.edit_url }, "Open imported form"),
                ),
              h(
                Button,
                {
                  primary: true,
                  disabled: !preview || running,
                  onClick: start,
                },
                running
                  ? "Importing…"
                  : selectedForm?.imported_form_id
                    ? "Import missing enquiries"
                    : includeEntries && preview?.entry_count
                      ? "Import form & enquiries"
                      : "Import form",
              ),
            ),
          ),
    );
  }
  const Badge = ({ children, tone = "" }) =>
    h(
      "span",
      { className: cls("nf-a-badge", tone && "nf-a-" + tone) },
      children,
    );
  function download(name, data) {
    const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      ),
      a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function Notice({ message, error = false }) {
    return message
      ? h(
          "div",
          {
            className: cls("nf-a-notice", error && "is-error"),
            role: error ? "alert" : "status",
          },
          message,
        )
      : null;
  }
  function formatDate(date) {
    if (!date) return "";
    return new Date(date.replace(" ", "T") + "Z").toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    });
  }
  function Conditions({ value, onChange, fields }) {
    const data = value || { mode: "all", rules: [] },
      set = (index, change) =>
        onChange({
          ...data,
          rules: data.rules.map((r, i) =>
            i === index ? { ...r, ...change } : r,
          ),
        });
    return h(
      "div",
      { className: "nf-a-conditions" },
      h(
        "p",
        { className: "nf-a-muted" },
        "Show this when ",
        h(
          "select",
          {
            "aria-label": "Condition matching",
            value: data.mode,
            onChange: (e) => onChange({ ...data, mode: e.target.value }),
          },
          h("option", { value: "all" }, "all rules match"),
          h("option", { value: "any" }, "any rule matches"),
        ),
      ),
      data.rules.map((rule, index) =>
        h(
          "div",
          { className: "nf-a-rule", key: index },
          h(
            "select",
            {
              "aria-label": "Answer field",
              value: rule.field,
              onChange: (e) => set(index, { field: e.target.value }),
            },
            fields.map((f) => h("option", { key: f.id, value: f.id }, f.label)),
          ),
          h(
            "select",
            {
              "aria-label": "Comparison",
              value: rule.operator,
              onChange: (e) => set(index, { operator: e.target.value }),
            },
            [
              ["equals", "is equal to"],
              ["not_equals", "is not equal to"],
              ["contains", "contains"],
              ["is_empty", "is empty"],
              ["is_not_empty", "is not empty"],
              ["greater", "is greater than"],
              ["less", "is less than"],
            ].map(([value, label]) =>
              h("option", { key: value, value }, label),
            ),
          ),
          !["is_empty", "is_not_empty"].includes(rule.operator) &&
            h("input", {
              "aria-label": "Comparison value",
              value: rule.value,
              onChange: (e) => set(index, { value: e.target.value }),
            }),
          h(
            Button,
            {
              "aria-label": "Remove condition",
              onClick: () =>
                onChange({
                  ...data,
                  rules: data.rules.filter((_, i) => i !== index),
                }),
            },
            "×",
          ),
        ),
      ),
      h(
        Button,
        {
          disabled: !fields.length,
          onClick: () =>
            onChange({
              ...data,
              rules: [
                ...data.rules,
                { field: fields[0]?.id || "", operator: "equals", value: "" },
              ],
            }),
        },
        "+ Add condition",
      ),
      !fields.length &&
        h("small", null, "Add an answer field earlier in the form first."),
    );
  }
  function useDialog(active, onClose) {
    const close = useRef(onClose);
    close.current = onClose;
    useEffect(() => {
      if (!active) return;
      const previous = document.activeElement;
      const dialog = root.querySelector('[role="dialog"]');
      if (!dialog) return;
      const focusable = () =>
        [
          ...dialog.querySelectorAll(
            'a[href],button,input,select,textarea,[tabindex="0"]',
          ),
        ].filter(
          (el) => !el.disabled && !el.hidden && el.getClientRects().length,
        );
      (focusable()[0] || dialog).focus();
      const handler = (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          close.current();
        }
        if (e.key === "Tab") {
          const items = focusable();
          if (!items.length) {
            e.preventDefault();
            return;
          }
          const first = items[0],
            last = items[items.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      };
      document.addEventListener("keydown", handler);
      return () => {
        document.removeEventListener("keydown", handler);
        if (previous?.isConnected) previous.focus();
      };
    }, [!!active]);
  }
  function App() {
    const [view, setView] = useState(C.canManage ? C.view : "entries"),
      [forms, setForms] = useState([]),
      [editing, setEditing] = useState(null),
      [loading, setLoading] = useState(true),
      [message, setMessage] = useState(""),
      [error, setError] = useState(""),
      [templates, setTemplates] = useState(null),
      [search, setSearch] = useState("");
    const importInput = useRef(null),
      builderDirty = useRef(false);
    useDialog(templates, () => setTemplates(null));
    const refresh = async () => {
      const data = await api(C.canManage ? "forms" : "inbox-forms");
      setForms(data);
      return data;
    };
    useEffect(() => {
      refresh()
        .then((list) => {
          if (C.formId && C.canManage)
            setEditing(list.find((f) => f.id === C.formId) || null);
        })
        .catch((e) => setError(e.message))
        .finally(() => setLoading(false));
    }, []);
    const navigate = (v) => {
      if (
        builderDirty.current &&
        !window.confirm("Leave without saving your changes?")
      )
        return;
      builderDirty.current = false;
      setView(v);
      setEditing(null);
      setError("");
      setMessage("");
    };
    async function create(data) {
      setError("");
      try {
        const f = await api("forms", "POST", data);
        await refresh();
        setEditing(f);
        setTemplates(null);
        setView("forms");
      } catch (e) {
        setError(e.message);
      }
    }
    async function duplicate(form) {
      try {
        const f = await api(`forms/${form.id}/duplicate`, "POST", {});
        await refresh();
        setEditing(f);
        setMessage("Copy created as a draft.");
      } catch (e) {
        setError(e.message);
      }
    }
    async function importFile(file) {
      if (!file) return;
      try {
        if (file.size > 300000)
          throw new Error("Choose a form JSON file smaller than 300 KB.");
        const f = JSON.parse(await file.text());
        if (!f.schema?.pages)
          throw new Error("This file does not contain a form definition.");
        await create({ ...f, name: f.name + " (imported)", status: "draft" });
      } catch (e) {
        setError(e.message);
      }
      if (importInput.current) importInput.current.value = "";
    }
    return h(
      "div",
      null,
      h(
        "header",
        { className: "nf-a-top" },
        h(
          "a",
          {
            className: "nf-a-brand",
            href: C.adminURL + "admin.php?page=noesis-forms",
          },
          h("span", { className: "nf-a-logo", "aria-hidden": true },
            h("img", { src: C.logoURL, width: 44, height: 44, alt: "" })),
          h("span", { className: "nf-a-wordmark" },
            h("span", null, "Feather ", h("strong", null, "Forms")),
            h("small", null, "by NOESIS")),
        ),
        h(
          "nav",
          { "aria-label": "Feather Forms" },
          C.canManage &&
            h(
              "button",
              {
                className: cls(view === "forms" && "is-active"),
                onClick: () => navigate("forms"),
              },
              "Form builder",
            ),
          h(
            "button",
            {
              className: cls(view === "entries" && "is-active"),
              onClick: () => navigate("entries"),
            },
            "Enquiries",
          ),
          C.canManage &&
            h(
              "button",
              {
                className: cls(view === "settings" && "is-active"),
                onClick: () => navigate("settings"),
              },
              "Settings & API",
            ),
          C.canManage &&
            h(
              "button",
              {
                className: cls(view === "migration" && "is-active"),
                onClick: () => navigate("migration"),
              },
              "Import & migrate",
            ),
        ),
        h(
          "span",
          { className: "nf-a-top-note" },
          "A better conversation starts here.",
        ),
      ),
      h(Notice, { message: error, error: true }),
      h(Notice, { message }),
      loading
        ? h("div", { className: "nf-a-loading" }, "Loading your forms…")
        : view === "forms" && C.canManage
          ? editing
            ? h(Builder, {
                onDirty: (value) => {
                  builderDirty.current = value;
                },
                key: editing.id,
                initial: editing,
                onBack: () => {
                  setEditing(null);
                  refresh();
                },
                onSaved: (f) => {
                  setEditing(f);
                  refresh();
                },
                onError: setError,
              })
            : h(
                "main",
                { className: "nf-a-main" },
                h(
                  "div",
                  { className: "nf-a-heading" },
                  h(
                    "div",
                    null,
                    h("p", { className: "nf-a-eyebrow" }, "YOUR FORMS"),
                    h("h1", null, "Make it easy to get in touch."),
                    h(
                      "p",
                      null,
                      "Build clear forms. Keep every answer in one organised inbox.",
                    ),
                  ),
                  h(
                    "div",
                    { className: "nf-a-actions" },
                    h(
                      Button,
                      { onClick: () => importInput.current.click() },
                      "Import form",
                    ),
                    h(
                      Button,
                      {
                        primary: true,
                        onClick: async () => {
                          try {
                            setTemplates(await api("templates"));
                          } catch (e) {
                            setError(e.message);
                          }
                        },
                      },
                      "+ Create form",
                    ),
                  ),
                ),
                h("input", {
                  hidden: true,
                  type: "file",
                  accept: ".json,application/json",
                  ref: importInput,
                  onChange: (e) => importFile(e.target.files[0]),
                }),
                h(
                  "div",
                  { className: "nf-a-toolbar" },
                  h("input", {
                    type: "search",
                    placeholder: "Find a form…",
                    "aria-label": "Find a form",
                    value: search,
                    onChange: (e) => setSearch(e.target.value),
                  }),
                  h(
                    "span",
                    null,
                    forms.filter((f) => f.status !== "archived").length +
                      " forms",
                  ),
                ),
                h(
                  "div",
                  { className: "nf-a-form-grid" },
                  forms
                    .filter((f) =>
                      f.name.toLowerCase().includes(search.toLowerCase()),
                    )
                    .map((f) =>
                      h(
                        "article",
                        {
                          className: cls(
                            "nf-a-form-card",
                            f.status === "archived" && "is-archived",
                          ),
                          key: f.id,
                        },
                        h(
                          "div",
                          { className: "nf-a-card-top" },
                          h(
                            "span",
                            {
                              className: "nf-a-card-icon",
                              "aria-hidden": true,
                            },
                            "▤",
                          ),
                          h(
                            Badge,
                            { tone: f.status === "active" ? "green" : "" },
                            f.status,
                          ),
                        ),
                        h("h2", null, f.name),
                        h(
                          "p",
                          { className: "nf-a-muted" },
                          `${f.schema.pages.length} ${f.schema.pages.length === 1 ? "page" : "pages"} · ${f.schema.pages.reduce((n, p) => n + p.fields.length, 0)} fields`,
                        ),
                        h(
                          "div",
                          { className: "nf-a-card-stats" },
                          h("strong", null, Number(f.entry_count) || 0),
                          h("span", null, "responses"),
                          h(
                            "small",
                            null,
                            "Updated " + formatDate(f.updated_at),
                          ),
                        ),
                        h(
                          "div",
                          { className: "nf-a-shortcode" },
                          h("code", null, `[noesis_form id="${f.id}"]`),
                          h(
                            "button",
                            {
                              "aria-label": "Copy shortcode for " + f.name,
                              onClick: () =>
                                navigator.clipboard
                                  .writeText(`[noesis_form id="${f.id}"]`)
                                  .then(() => setMessage("Shortcode copied.")),
                            },
                            "Copy",
                          ),
                        ),
                        h(
                          "div",
                          { className: "nf-a-card-buttons" },
                          h(
                            Button,
                            {
                              primary: true,
                              onClick: () => {
                                setError("");
                                setEditing(f);
                              },
                            },
                            "Edit form",
                          ),
                          h(
                            Button,
                            {
                              onClick: () => {
                                C.formId = f.id;
                                setView("entries");
                              },
                            },
                            "Enquiries",
                          ),
                          h(
                            "details",
                            null,
                            h(
                              "summary",
                              { "aria-label": "More actions for " + f.name },
                              "•••",
                            ),
                            h(
                              "div",
                              { className: "nf-a-more" },
                              h(
                                "button",
                                { onClick: () => duplicate(f) },
                                "Duplicate",
                              ),
                              h(
                                "button",
                                {
                                  onClick: () => {
                                    const copy = clone(f);
                                    delete copy.id;
                                    delete copy.version;
                                    delete copy.entry_count;
                                    delete copy.preview_url;
                                    delete copy.settings.webhook_secret_set;
                                    download(f.slug + ".json", copy);
                                  },
                                },
                                "Export form JSON",
                              ),
                              h(
                                "button",
                                {
                                  onClick: async () => {
                                    try {
                                      await api("forms/" + f.id, "PUT", {
                                        ...f,
                                        status:
                                          f.status === "archived"
                                            ? "draft"
                                            : "archived",
                                      });
                                      await refresh();
                                    } catch (e) {
                                      setError(e.message);
                                    }
                                  },
                                },
                                f.status === "archived"
                                  ? "Restore as draft"
                                  : "Archive form",
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                ),
                !forms.length &&
                  h(
                    "div",
                    { className: "nf-a-empty" },
                    h("h2", null, "Your first form starts here."),
                    h(
                      "p",
                      null,
                      "Choose a template or build one field at a time.",
                    ),
                  ),
              )
          : view === "entries"
            ? h(Inbox, {
                forms,
                initialForm: C.formId,
                initialEntry: C.entryId,
                onError: setError,
              })
            : view === "migration"
              ? h(MigrationCenter, {
                  onError: setError,
                  onComplete: () => {
                    refresh();
                    setMessage("Import complete. Your source records were left unchanged.");
                  },
                })
              : h(GlobalSettings, {
                  forms,
                  onError: setError,
                  onSaved: () => setMessage("Settings saved."),
                }),
      templates &&
        h(
          "div",
          { className: "nf-a-modal-backdrop" },
          h(
            "section",
            {
              className: "nf-a-modal",
              role: "dialog",
              "aria-modal": true,
              "aria-labelledby": "nf-template-title",
            },
            h(
              "div",
              { className: "nf-a-modal-head" },
              h(
                "h2",
                { id: "nf-template-title" },
                "Start with the right conversation.",
              ),
              h(
                Button,
                {
                  "aria-label": "Close templates",
                  onClick: () => setTemplates(null),
                },
                "×",
              ),
            ),
            h("p", null, "Every field and page can be changed in the builder."),
            h(
              "div",
              { className: "nf-a-template-grid" },
              templates.map((t) =>
                h(
                  "button",
                  { key: t.key, onClick: () => create(t.form) },
                  h(
                    "span",
                    { "aria-hidden": true },
                    t.key === "brief" ? "▥" : t.key === "feedback" ? "☆" : "✉",
                  ),
                  h("strong", null, t.form.name),
                  h("p", null, t.description),
                ),
              ),
              h(
                "button",
                {
                  onClick: () =>
                    create({
                      name: "Untitled form",
                      status: "draft",
                      schema: {
                        pages: [
                          {
                            id: uid("page"),
                            title: "Your details",
                            fields: [newField("name", "text", "Your name")],
                          },
                        ],
                      },
                      settings: clone(C.defaults),
                    }),
                },
                h("span", { "aria-hidden": true }, "+"),
                h("strong", null, "Start from scratch"),
                h("p", null, "A blank canvas for your own questions."),
              ),
            ),
          ),
        ),
    );
  }
  function newField(id, type, label) {
    return {
      id,
      type,
      label: label || C.types[type],
      required: false,
      width: "full",
      help: "",
      placeholder: "",
      default: "",
      role: type === "email" ? "email" : "",
      autocomplete: type === "email" ? "email" : "",
      options: ["select", "multiselect", "radio", "checkboxes"].includes(type)
        ? [
            { label: "First option", value: "First option" },
            { label: "Second option", value: "Second option" },
          ]
        : [],
      conditions: { mode: "all", rules: [] },
      min_length: 0,
      max_length: type === "textarea" ? 5000 : 255,
      min: type === "range" ? 0 : null,
      max: type === "range" ? 100 : null,
      step: 1,
      extensions: ["pdf", "jpg", "png", "webp"],
      max_mb: 5,
      max_files: 1,
      columns: [{ id: "c0", label: "Item", type: "text" }],
      max_rows: 10,
      formula: "1 + 1",
      decimals: 2,
      query_key: "",
      link_url: "",
      link_label: "",
    };
  }
  function Builder({ initial, onBack, onSaved, onError, onDirty }) {
    const [form, setForm] = useState(clone(initial)),
      [mode, setMode] = useState(C.emailMode ? "emails" : "fields"),
      [selected, setSelected] = useState(null),
      [pageId, setPageId] = useState(initial.schema.pages[0].id),
      [tab, setTab] = useState("fields"),
      [fieldTab, setFieldTab] = useState("general"),
      [saving, setSaving] = useState(false),
      [saved, setSaved] = useState(false),
      [mobile, setMobile] = useState(false),
      [undo, setUndo] = useState(0),
      [redo, setRedo] = useState(0);
    const history = useRef({ items: [clone(initial)], index: 0 }),
      baseline = useRef(JSON.stringify(initial)),
      liveForm = useRef(form),
      emailBridge = useRef(null);
    liveForm.current = form;
    const dirty = JSON.stringify(form) !== baseline.current;
    useEffect(() => {
      onDirty(dirty);
      return () => onDirty(false);
    }, [dirty]);
    useEffect(() => {
      const handler = (e) => {
        if (dirty) {
          e.preventDefault();
          e.returnValue = "";
        }
      };
      window.addEventListener("beforeunload", handler);
      return () => window.removeEventListener("beforeunload", handler);
    }, [dirty]);
    function commit(next) {
      if (JSON.stringify(next) === JSON.stringify(liveForm.current)) return;
      liveForm.current = next;
      history.current.items = history.current.items.slice(
        0,
        history.current.index + 1,
      );
      history.current.items.push(clone(next));
      if (history.current.items.length > 40) history.current.items.shift();
      history.current.index = history.current.items.length - 1;
      setUndo(history.current.index);
      setRedo(0);
      setForm(next);
      setSaved(false);
    }
    function travel(step) {
      const store = history.current;
      store.index = Math.max(
        0,
        Math.min(store.items.length - 1, store.index + step),
      );
      setForm(clone(store.items[store.index]));
      setUndo(store.index);
      setRedo(store.items.length - 1 - store.index);
    }
    function patch(change) {
      commit({ ...form, ...change });
    }
    function setSetting(key, value) {
      const current = liveForm.current;
      commit({ ...current, settings: { ...current.settings, [key]: value } });
    }
    const all = form.schema.pages.flatMap((p) => p.fields),
      field = all.find((f) => f.id === selected),
      page =
        form.schema.pages.find((p) => p.id === pageId) || form.schema.pages[0];
    function updateField(change) {
      commit({
        ...form,
        schema: {
          pages: form.schema.pages.map((p) => ({
            ...p,
            fields: p.fields.map((f) =>
              f.id === selected ? { ...f, ...change } : f,
            ),
          })),
        },
      });
    }
    function updatePage(change) {
      commit({
        ...form,
        schema: {
          pages: form.schema.pages.map((p) =>
            p.id === page.id ? { ...p, ...change } : p,
          ),
        },
      });
    }
    function add(type, target = page.id, at = null) {
      const f = newField(uid(type.replace("-", "_")), type);
      commit({
        ...form,
        schema: {
          pages: form.schema.pages.map((p) =>
            p.id === target
              ? {
                  ...p,
                  fields:
                    at === null
                      ? [...p.fields, f]
                      : [...p.fields.slice(0, at), f, ...p.fields.slice(at)],
                }
              : p,
          ),
        },
      });
      setSelected(f.id);
      setTab("fields");
      setPageId(target);
    }
    function removeField() {
      const next = clone(form);
      next.schema.pages.forEach(
        (p) => (p.fields = p.fields.filter((f) => f.id !== selected)),
      );
      commit(next);
      setSelected(null);
    }
    function move(id, target, index) {
      const next = clone(form);
      let moving;
      next.schema.pages.forEach((p) => {
        const i = p.fields.findIndex((f) => f.id === id);
        if (i >= 0) {
          moving = p.fields.splice(i, 1)[0];
          if (p.id === target && i < index) index--;
        }
      });
      if (!moving) return;
      next.schema.pages
        .find((p) => p.id === target)
        .fields.splice(index, 0, moving);
      commit(next);
      setPageId(target);
    }
    function dropped(event, target, index) {
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.classList.remove("is-drag-over");
      try {
        const item = JSON.parse(event.dataTransfer.getData("text/plain"));
        if (item.type) add(item.type, target, index);
        else if (item.id) move(item.id, target, index);
      } catch {}
    }
    async function save() {
      emailBridge.current?.flush();
      const snapshot = liveForm.current;
      setSaving(true);
      onError("");
      try {
        const data = await api("forms/" + snapshot.id, "PUT", snapshot);
        setForm(data);
        baseline.current = JSON.stringify(data);
        history.current = { items: [clone(data)], index: 0 };
        setUndo(0);
        setRedo(0);
        setSaved(true);
        onSaved(data);
      } catch (e) {
        onError(e.message);
      } finally {
        setSaving(false);
      }
    }
    const palette = [
      [
        "THE BASICS",
        [
          "text",
          "email",
          "tel",
          "url",
          "textarea",
          "number",
          "date",
          "time",
          "datetime-local",
        ],
      ],
      [
        "CHOICES",
        [
          "select",
          "radio",
          "checkboxes",
          "multiselect",
          "checkbox",
          "rating",
          "range",
        ],
      ],
      ["ADVANCED", ["file", "consent", "repeater", "calculation", "hidden"]],
      ["CONTENT", ["heading", "paragraph", "divider"]],
    ];
    const before = field
      ? all
          .slice(
            0,
            all.findIndex((f) => f.id === field.id),
          )
          .filter(
            (f) =>
              !["file", "repeater", "heading", "paragraph", "divider"].includes(
                f.type,
              ),
          )
      : [];
    return h(
      "main",
      { className: "nf-a-builder" },
      h(
        "div",
        { className: "nf-a-builder-bar" },
        h(
          "div",
          { className: "nf-a-builder-title" },
          h(
            "button",
            {
              className: "nf-a-back",
              onClick: () => {
                if (
                  !dirty ||
                  window.confirm("Leave without saving your changes?")
                )
                  onBack();
              },
            },
            "← All forms",
          ),
          h("input", {
            "aria-label": "Form name",
            value: form.name,
            onChange: (e) => patch({ name: e.target.value }),
          }),
          h(
            Badge,
            { tone: dirty ? "amber" : saved ? "green" : "" },
            dirty ? "Unsaved changes" : saved ? "Saved" : "All changes saved",
          ),
        ),
        h(
          "div",
          { className: "nf-a-actions" },
          h(
            Button,
            {
              disabled: !undo,
              "aria-label": "Undo",
              onClick: () => travel(-1),
            },
            "↶",
          ),
          h(
            Button,
            { disabled: !redo, "aria-label": "Redo", onClick: () => travel(1) },
            "↷",
          ),
          h(
            "select",
            {
              "aria-label": "Form status",
              value: form.status,
              onChange: (e) => patch({ status: e.target.value }),
            },
            h("option", { value: "draft" }, "Draft"),
            h("option", { value: "active" }, "Active"),
            h("option", { value: "archived" }, "Archived"),
          ),
          h(
            "a",
            {
              className: "nf-a-button",
              href: initial.preview_url,
              target: "_blank",
              rel: "noopener",
            },
            "Preview saved form",
          ),
          h(
            Button,
            { primary: true, disabled: saving, onClick: save },
            saving ? "Saving…" : "Save form",
          ),
        ),
      ),
      h(
        "nav",
        { className: "nf-a-edit-modes", "aria-label": "Form editors" },
        h(
          "button",
          {
            className: mode === "fields" ? "is-active" : "",
            onClick: () => setMode("fields"),
          },
          "Fields & pages",
        ),
        h(
          "button",
          {
            className: mode === "emails" ? "is-active" : "",
            onClick: () => setMode("emails"),
          },
          "Email editor",
        ),
      ),
      mode === "emails"
        ? h(EmailEditor, { form, setSetting, onError, bridge: emailBridge })
        : h(
            "div",
            { className: "nf-a-builder-layout" },
            h(
              "aside",
              { className: "nf-a-palette" },
              h("h2", null, "Add a field"),
              h("p", null, "Drag onto a page, or click to add."),
              palette.map(([title, types]) =>
                h(
                  "section",
                  { key: title },
                  h("h3", null, title),
                  h(
                    "div",
                    { className: "nf-a-palette-grid" },
                    types.map((type) =>
                      h(
                        "button",
                        {
                          key: type,
                          draggable: true,
                          onDragStart: (e) =>
                            e.dataTransfer.setData(
                              "text/plain",
                              JSON.stringify({ type }),
                            ),
                          onClick: () => add(type),
                        },
                        h(
                          "span",
                          { "aria-hidden": true },
                          {
                            text: "Aa",
                            email: "@",
                            tel: "☎",
                            url: "↗",
                            textarea: "☷",
                            number: "#",
                            file: "▧",
                            consent: "✓",
                            select: "▾",
                            radio: "◉",
                            checkbox: "☑",
                            checkboxes: "☑",
                            multiselect: "☰",
                            date: "▦",
                            time: "◷",
                            "datetime-local": "◴",
                            repeater: "▤",
                            calculation: "∑",
                            hidden: "◌",
                            heading: "H",
                            paragraph: "¶",
                            divider: "—",
                            rating: "☆",
                            range: "↔",
                          }[type],
                        ),
                        C.types[type],
                      ),
                    ),
                  ),
                ),
              ),
            ),
            h(
              "section",
              { className: "nf-a-workbench" },
              h(
                "div",
                { className: "nf-a-workbench-tools" },
                h("span", null, "FORM CANVAS"),
                h(
                  "div",
                  null,
                  h(
                    "button",
                    {
                      "aria-pressed": !mobile,
                      onClick: () => setMobile(false),
                    },
                    "Desktop",
                  ),
                  h(
                    "button",
                    { "aria-pressed": mobile, onClick: () => setMobile(true) },
                    "Mobile",
                  ),
                ),
              ),
              h(
                "div",
                {
                  className: cls("nf-a-canvas", mobile && "nf-a-canvas-mobile"),
                },
                form.schema.pages.map((p, pi) =>
                  h(
                    "section",
                    {
                      key: p.id,
                      className: cls(
                        "nf-a-page-card",
                        pageId === p.id && "is-current",
                      ),
                      onDragOver: (e) => {
                        e.preventDefault();
                      },
                      onDrop: (e) => dropped(e, p.id, p.fields.length),
                    },
                    h(
                      "header",
                      null,
                      h(
                        "button",
                        {
                          className: "nf-a-page-title",
                          onClick: () => {
                            setPageId(p.id);
                            setSelected(null);
                            setTab("page");
                          },
                        },
                        h("span", null, String(pi + 1).padStart(2, "0")),
                        h(
                          "div",
                          null,
                          h("strong", null, p.title || "Untitled page"),
                          p.description && h("p", null, p.description),
                        ),
                      ),
                      h(
                        "div",
                        { className: "nf-a-page-tools" },
                        h(
                          "button",
                          {
                            "aria-label": "Move page up",
                            disabled: pi === 0,
                            onClick: () => {
                              const n = clone(form);
                              [n.schema.pages[pi - 1], n.schema.pages[pi]] = [
                                n.schema.pages[pi],
                                n.schema.pages[pi - 1],
                              ];
                              commit(n);
                            },
                          },
                          "↑",
                        ),
                        h(
                          "button",
                          {
                            "aria-label": "Move page down",
                            disabled: pi === form.schema.pages.length - 1,
                            onClick: () => {
                              const n = clone(form);
                              [n.schema.pages[pi + 1], n.schema.pages[pi]] = [
                                n.schema.pages[pi],
                                n.schema.pages[pi + 1],
                              ];
                              commit(n);
                            },
                          },
                          "↓",
                        ),
                      ),
                    ),
                    h(
                      "div",
                      { className: "nf-a-canvas-fields" },
                      p.fields.map((f, fi) =>
                        h(
                          "div",
                          {
                            key: f.id,
                            className: cls(
                              "nf-a-canvas-field",
                              "nf-a-field-" + f.width,
                              selected === f.id && "is-selected",
                            ),
                            draggable: true,
                            tabIndex: 0,
                            role: "group",
                            "aria-label": "Edit " + f.label,
                            onClick: () => {
                              setSelected(f.id);
                              setPageId(p.id);
                              setTab("fields");
                            },
                            onKeyDown: (e) => {
                              if (
                                (e.key === "Enter" || e.key === " ") &&
                                e.target === e.currentTarget
                              ) {
                                e.preventDefault();
                                setSelected(f.id);
                                setPageId(p.id);
                                setTab("fields");
                              }
                            },
                            onDragStart: (e) => {
                              e.stopPropagation();
                              e.dataTransfer.setData(
                                "text/plain",
                                JSON.stringify({ id: f.id }),
                              );
                            },
                            onDragOver: (e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              e.currentTarget.classList.add("is-drag-over");
                            },
                            onDragLeave: (e) =>
                              e.currentTarget.classList.remove("is-drag-over"),
                            onDrop: (e) => dropped(e, p.id, fi),
                          },
                          h(
                            "div",
                            { className: "nf-a-field-caption" },
                            h(
                              "span",
                              { className: "nf-a-drag", "aria-hidden": true },
                              "⠿",
                            ),
                            h("span", null, C.types[f.type]),
                            f.conditions?.rules?.length > 0 &&
                              h(
                                "span",
                                {
                                  className: "nf-a-condition-dot",
                                  title: "Conditional field",
                                },
                                "Conditional",
                              ),
                            h(
                              "span",
                              { className: "nf-a-field-reorder" },
                              h(
                                "button",
                                {
                                  "aria-label": "Move " + f.label + " up",
                                  disabled: fi === 0,
                                  onClick: (e) => {
                                    e.stopPropagation();
                                    move(f.id, p.id, fi - 1);
                                  },
                                },
                                "↑",
                              ),
                              h(
                                "button",
                                {
                                  "aria-label": "Move " + f.label + " down",
                                  disabled: fi === p.fields.length - 1,
                                  onClick: (e) => {
                                    e.stopPropagation();
                                    move(f.id, p.id, fi + 2);
                                  },
                                },
                                "↓",
                              ),
                            ),
                          ),
                          h(FieldPreview, { field: f }),
                        ),
                      ),
                      !p.fields.length &&
                        h(
                          "div",
                          { className: "nf-a-drop-empty" },
                          "Drop a field here, or choose one from the left.",
                        ),
                    ),
                    h(
                      "footer",
                      null,
                      h("span", null, p.fields.length + " fields"),
                      h(
                        "button",
                        {
                          onClick: () => {
                            setPageId(p.id);
                            setSelected(null);
                            setTab("page");
                          },
                        },
                        "Page settings",
                      ),
                    ),
                  ),
                ),
                h(
                  Button,
                  {
                    onClick: () => {
                      const id = uid("page");
                      commit({
                        ...form,
                        schema: {
                          pages: [
                            ...form.schema.pages,
                            {
                              id,
                              title: "Next step",
                              description: "",
                              conditions: { mode: "all", rules: [] },
                              fields: [],
                            },
                          ],
                        },
                      });
                      setPageId(id);
                      setSelected(null);
                      setTab("page");
                    },
                  },
                  "+ Add page",
                ),
              ),
              h(
                "div",
                { className: "nf-a-embed-bar" },
                h("span", null, "Place anywhere with"),
                h("code", null, `[noesis_form id="${form.id}"]`),
                h(
                  "button",
                  {
                    onClick: () =>
                      navigator.clipboard.writeText(
                        `[noesis_form id="${form.id}"]`,
                      ),
                  },
                  "Copy shortcode",
                ),
              ),
            ),
            h(
              "aside",
              { className: "nf-a-inspector" },
              h(
                "div",
                { className: "nf-a-inspector-tabs" },
                [
                  ["fields", "Field"],
                  ["page", "Page"],
                  ["settings", "Form"],
                  ["conversions", "Conversions"],
                ].map(([key, title]) =>
                  h(
                    "button",
                    {
                      key,
                      className: cls(tab === key && "is-active"),
                      onClick: () => setTab(key),
                    },
                    title,
                  ),
                ),
              ),
              tab === "fields"
                ? field
                  ? h(
                      "div",
                      { className: "nf-a-inspector-body" },
                      h(
                        "div",
                        { className: "nf-a-inspector-heading" },
                        h("h2", null, C.types[field.type]),
                        h(
                          "div",
                          null,
                          h(
                            "button",
                            {
                              onClick: () => {
                                const f = {
                                  ...clone(field),
                                  id: uid(field.type.replace("-", "_")),
                                  label: field.label + " (copy)",
                                };
                                commit({
                                  ...form,
                                  schema: {
                                    pages: form.schema.pages.map((p) =>
                                      p.id === page.id
                                        ? { ...p, fields: [...p.fields, f] }
                                        : p,
                                    ),
                                  },
                                });
                                setSelected(f.id);
                              },
                            },
                            "Duplicate",
                          ),
                          h(
                            "button",
                            {
                              className: "nf-a-text-danger",
                              onClick: removeField,
                            },
                            "Remove",
                          ),
                        ),
                      ),
                      h(
                        "div",
                        { className: "nf-a-subtabs" },
                        h(
                          "button",
                          {
                            className: cls(
                              fieldTab === "general" && "is-active",
                            ),
                            onClick: () => setFieldTab("general"),
                          },
                          "Properties",
                        ),
                        h(
                          "button",
                          {
                            className: cls(fieldTab === "rules" && "is-active"),
                            onClick: () => setFieldTab("rules"),
                          },
                          "Conditions",
                        ),
                      ),
                      fieldTab === "rules"
                        ? h(Conditions, {
                            value: field.conditions,
                            fields: before,
                            onChange: (conditions) =>
                              updateField({ conditions }),
                          })
                        : h(
                            "div",
                            null,
                            h(Input, {
                              label:
                                field.type === "heading" ? "Heading" : "Label",
                              value: field.label,
                              onChange: (label) => updateField({ label }),
                            }),
                            ![
                              "heading",
                              "paragraph",
                              "divider",
                              "hidden",
                            ].includes(field.type) &&
                              h(Toggle, {
                                label: "Required answer",
                                value: field.required,
                                onChange: (required) =>
                                  updateField({ required }),
                              }),
                            h(Input, {
                              label: "Width",
                              value: field.width,
                              options: [
                                { value: "full", label: "Full width" },
                                { value: "half", label: "Half width" },
                              ],
                              onChange: (width) => updateField({ width }),
                            }),
                            h(Input, {
                              label:
                                field.type === "paragraph"
                                  ? "Information text"
                                  : "Help text",
                              type: "textarea",
                              value: field.help,
                              onChange: (help) => updateField({ help }),
                            }),
                            [
                              "text",
                              "email",
                              "tel",
                              "url",
                              "textarea",
                            ].includes(field.type) &&
                              h(Input, {
                                label: "Placeholder",
                                value: field.placeholder,
                                onChange: (placeholder) =>
                                  updateField({ placeholder }),
                              }),
                            [
                              "select",
                              "multiselect",
                              "radio",
                              "checkboxes",
                            ].includes(field.type) &&
                              h(OptionsEditor, {
                                key: field.id,
                                value: field.options,
                                onChange: (options) => updateField({ options }),
                              }),
                            [
                              "text",
                              "email",
                              "tel",
                              "url",
                              "textarea",
                              "hidden",
                              "number",
                            ].includes(field.type) &&
                              h(Input, {
                                label: "Default answer",
                                type:
                                  field.type === "textarea"
                                    ? "textarea"
                                    : "text",
                                value: field.default,
                                onChange: (value) =>
                                  updateField({ default: value }),
                              }),
                            [
                              "text",
                              "email",
                              "tel",
                              "url",
                              "textarea",
                            ].includes(field.type) &&
                              h(
                                "div",
                                { className: "nf-a-two" },
                                h(Input, {
                                  label: "Minimum characters",
                                  type: "number",
                                  min: 0,
                                  value: field.min_length,
                                  onChange: (v) =>
                                    updateField({ min_length: Number(v) }),
                                }),
                                h(Input, {
                                  label: "Maximum characters",
                                  type: "number",
                                  min: 1,
                                  value: field.max_length,
                                  onChange: (v) =>
                                    updateField({ max_length: Number(v) }),
                                }),
                              ),
                            ["number", "range"].includes(field.type) &&
                              h(
                                "div",
                                null,
                                h(
                                  "div",
                                  { className: "nf-a-two" },
                                  h(Input, {
                                    label: "Minimum",
                                    type: "number",
                                    value: field.min,
                                    onChange: (v) =>
                                      updateField({
                                        min: v === "" ? null : Number(v),
                                      }),
                                  }),
                                  h(Input, {
                                    label: "Maximum",
                                    type: "number",
                                    value: field.max,
                                    onChange: (v) =>
                                      updateField({
                                        max: v === "" ? null : Number(v),
                                      }),
                                  }),
                                ),
                                h(Input, {
                                  label: "Step",
                                  type: "number",
                                  min: 0.001,
                                  value: field.step,
                                  onChange: (v) =>
                                    updateField({ step: Number(v) }),
                                }),
                              ),
                            field.type === "file" &&
                              h(
                                "div",
                                null,
                                h(
                                  "fieldset",
                                  { className: "nf-a-file-types" },
                                  h("legend", null, "Allowed file types"),
                                  [
                                    "pdf",
                                    "jpg",
                                    "jpeg",
                                    "png",
                                    "webp",
                                    "txt",
                                    "csv",
                                    "docx",
                                    "xlsx",
                                  ].map((ext) =>
                                    h(
                                      "label",
                                      { key: ext },
                                      h("input", {
                                        type: "checkbox",
                                        checked: field.extensions.includes(ext),
                                        onChange: (e) =>
                                          updateField({
                                            extensions: e.target.checked
                                              ? [...field.extensions, ext]
                                              : field.extensions.filter(
                                                  (x) => x !== ext,
                                                ),
                                          }),
                                      }),
                                      ext.toUpperCase(),
                                    ),
                                  ),
                                ),
                                h(
                                  "div",
                                  { className: "nf-a-two" },
                                  h(Input, {
                                    label: "Maximum MB per file",
                                    type: "number",
                                    min: 1,
                                    max: 5,
                                    value: field.max_mb,
                                    onChange: (v) =>
                                      updateField({ max_mb: Number(v) }),
                                  }),
                                  h(Input, {
                                    label: "Maximum files",
                                    type: "number",
                                    min: 1,
                                    max: 3,
                                    value: field.max_files,
                                    onChange: (v) =>
                                      updateField({ max_files: Number(v) }),
                                  }),
                                ),
                                h(
                                  "p",
                                  { className: "nf-a-muted" },
                                  "Files are private and downloaded only by authorised users. Up to 10 MB total per submission.",
                                ),
                              ),
                            field.type === "repeater" &&
                              h(
                                "div",
                                null,
                                h(ColumnsEditor, {
                                  key: field.id,
                                  value: field.columns,
                                  onChange: (columns) =>
                                    updateField({ columns }),
                                }),
                                h(Input, {
                                  label: "Maximum rows",
                                  type: "number",
                                  min: 1,
                                  max: 20,
                                  value: field.max_rows,
                                  onChange: (v) =>
                                    updateField({ max_rows: Number(v) }),
                                }),
                              ),
                            field.type === "calculation" &&
                              h(
                                "div",
                                null,
                                h(Input, {
                                  label: "Formula",
                                  value: field.formula,
                                  onChange: (formula) =>
                                    updateField({ formula }),
                                  help: "Use earlier numeric field keys: {quantity} * {price}. Supports + − * / and parentheses.",
                                }),
                                h(Input, {
                                  label: "Decimal places",
                                  type: "number",
                                  min: 0,
                                  max: 6,
                                  value: field.decimals,
                                  onChange: (v) =>
                                    updateField({ decimals: Number(v) }),
                                }),
                              ),
                            ["consent", "checkbox"].includes(field.type) &&
                              h(
                                "div",
                                null,
                                h(Input, {
                                  label: "Policy link",
                                  value: field.link_url,
                                  onChange: (link_url) =>
                                    updateField({ link_url }),
                                }),
                                h(Input, {
                                  label: "Link label",
                                  value: field.link_label,
                                  onChange: (link_label) =>
                                    updateField({ link_label }),
                                }),
                              ),
                            h(
                              "details",
                              { className: "nf-a-advanced" },
                              h("summary", null, "Advanced"),
                              h(Input, {
                                label: "Field key",
                                value: field.id,
                                readOnly: true,
                                onChange: () => {},
                                help: "A stable key for exports, calculations and API integrations.",
                              }),
                              h(Input, {
                                label: "Lead detail",
                                value: field.role,
                                options: [
                                  { value: "", label: "Answer only" },
                                  { value: "name", label: "Contact name" },
                                  { value: "email", label: "Contact email" },
                                  { value: "company", label: "Company" },
                                  {
                                    value: "subject",
                                    label: "Subject / enquiry type",
                                  },
                                ],
                                onChange: (role) => updateField({ role }),
                              }),
                              h(Input, {
                                label: "Autocomplete",
                                value: field.autocomplete,
                                options: [
                                  "",
                                  "name",
                                  "given-name",
                                  "family-name",
                                  "email",
                                  "tel",
                                  "organization",
                                  "url",
                                  "street-address",
                                  "postal-code",
                                  "off",
                                ],
                                onChange: (autocomplete) =>
                                  updateField({ autocomplete }),
                              }),
                              h(Input, {
                                label: "Prefill from URL parameter",
                                value: field.query_key,
                                onChange: (query_key) =>
                                  updateField({ query_key }),
                                help: "Optional. Values are validated like any other answer. Avoid personal data in URLs.",
                              }),
                            ),
                          ),
                    )
                  : h(
                      "div",
                      { className: "nf-a-inspector-body nf-a-empty-small" },
                      h("span", { "aria-hidden": true }, "☝"),
                      h("h2", null, "Choose a field"),
                      h(
                        "p",
                        null,
                        "Click a field on the canvas to change its label, validation, layout and conditions.",
                      ),
                    )
                : tab === "page"
                  ? h(
                      "div",
                      { className: "nf-a-inspector-body" },
                      h("h2", null, "Page settings"),
                      h(Input, {
                        label: "Page title",
                        value: page.title,
                        onChange: (title) => updatePage({ title }),
                      }),
                      h(Input, {
                        label: "Introduction",
                        type: "textarea",
                        value: page.description,
                        onChange: (description) => updatePage({ description }),
                      }),
                      h("h3", null, "Page conditions"),
                      h(Conditions, {
                        value: page.conditions,
                        fields: form.schema.pages
                          .slice(
                            0,
                            form.schema.pages.findIndex(
                              (p) => p.id === page.id,
                            ),
                          )
                          .flatMap((p) => p.fields)
                          .filter(
                            (f) =>
                              ![
                                "file",
                                "repeater",
                                "heading",
                                "paragraph",
                                "divider",
                              ].includes(f.type),
                          ),
                        onChange: (conditions) => updatePage({ conditions }),
                      }),
                      form.schema.pages.length > 1 &&
                        h(
                          Button,
                          {
                            danger: true,
                            onClick: () => {
                              if (
                                window.confirm(
                                  "Remove this page and its fields? You can undo this before saving.",
                                )
                              ) {
                                const pages = form.schema.pages.filter(
                                  (p) => p.id !== page.id,
                                );
                                commit({ ...form, schema: { pages } });
                                setPageId(pages[0].id);
                                setSelected(null);
                              }
                            },
                          },
                          "Remove this page",
                        ),
                    )
                  : tab === "conversions"
                    ? h(ConversionSettings, {
                        settings: form.settings,
                        setSetting,
                      })
                    : h(FormSettings, {
                        form,
                        setSetting,
                        fields: all,
                        onEmails: () => setMode("emails"),
                      }),
            ),
          ),
    );
  }
  function OptionsEditor({ value, onChange }) {
    const [text, setText] = useState(
      value
        .map((o) => o.label + (o.value !== o.label ? " | " + o.value : ""))
        .join("\n"),
    );
    return h(Input, {
      label: "Options — one per line",
      type: "textarea",
      rows: 5,
      value: text,
      help: "Use Label | value when the stored value should differ.",
      onChange: (v) => {
        setText(v);
        onChange(
          v
            .split("\n")
            .filter((s) => s.trim())
            .map((s) => {
              const [label, val] = s.split("|").map((x) => x.trim());
              return { label, value: val || label };
            }),
        );
      },
    });
  }
  function ColumnsEditor({ value, onChange }) {
    const [text, setText] = useState(
      value.map((c) => c.label + " | " + c.type).join("\n"),
    );
    return h(Input, {
      label: "Columns — one per line",
      type: "textarea",
      rows: 4,
      value: text,
      help: "Use Label | text, number or email. Up to five columns.",
      onChange: (v) => {
        setText(v);
        onChange(
          v
            .split("\n")
            .filter((s) => s.trim())
            .slice(0, 5)
            .map((s, i) => {
              const [label, type] = s.split("|").map((x) => x.trim());
              return { id: "c" + i, label, type: type || "text" };
            }),
        );
      },
    });
  }
  function FieldPreview({ field: f }) {
    const mark = f.required
      ? h("span", { className: "nf-a-required" }, " *")
      : null;
    return h(
      "div",
      { className: "nf-a-field-preview", "aria-hidden": true },
      f.type === "divider"
        ? h("hr")
        : f.type === "heading"
          ? h("h3", null, f.label)
          : f.type === "paragraph"
            ? h("p", null, f.help || f.label)
            : f.type === "hidden"
              ? h("code", null, f.id + " = " + f.default)
              : h(
                  "div",
                  null,
                  h("div", { className: "nf-a-preview-label" }, f.label, mark),
                  ["checkbox", "consent"].includes(f.type)
                    ? h(
                        "div",
                        { className: "nf-a-preview-choice" },
                        "□ ",
                        f.link_label || "Confirm this answer",
                      )
                    : ["radio", "checkboxes", "rating"].includes(f.type)
                      ? h(
                          "div",
                          { className: "nf-a-preview-choices" },
                          (f.type === "rating"
                            ? [1, 2, 3, 4, 5].map((n) => ({ label: String(n) }))
                            : f.options
                          ).map((o, i) =>
                            h(
                              "span",
                              { key: i },
                              f.type === "checkboxes" ? "□ " : "○ ",
                              o.label,
                            ),
                          ),
                        )
                      : f.type === "repeater"
                        ? h(
                            "div",
                            { className: "nf-a-preview-repeater" },
                            f.columns.map((c, i) =>
                              h("span", { key: i }, c.label),
                            ),
                            h("small", null, "+ Add a row"),
                          )
                        : h(
                            "div",
                            {
                              className: cls(
                                "nf-a-preview-input",
                                f.type === "textarea" && "is-textarea",
                              ),
                            },
                            f.type === "file"
                              ? "Choose a file…"
                              : f.type === "select"
                                ? "Choose an option ▾"
                                : f.type === "multiselect"
                                  ? "Select one or more options"
                                  : f.type === "calculation"
                                    ? f.formula
                                    : f.placeholder ||
                                      {
                                        date: "dd/mm/yyyy",
                                        time: "hh:mm",
                                        "datetime-local":
                                          "Choose date and time",
                                        range: "────────●────",
                                      }[f.type] ||
                                      "",
                          ),
                  f.help && h("small", null, f.help),
                ),
    );
  }
  function FormSettings({ form, setSetting, fields, onEmails }) {
    const s = form.settings,
      hubspotFields = fields.filter(
        (f) =>
          !["heading", "paragraph", "divider", "file", "repeater"].includes(
            f.type,
          ),
      ),
      hubspotOptions = [
        { value: "", label: "Do not send this property" },
        ...hubspotFields.map((f) => ({ value: f.id, label: f.label })),
      ],
      hubspotEmailOptions = [
        { value: "", label: "Choose the required email field" },
        ...fields
          .filter((f) => f.type === "email")
          .map((f) => ({ value: f.id, label: f.label })),
      ];
    return h(
      "div",
      { className: "nf-a-inspector-body" },
      h("h2", null, "Form settings"),
      h(Input, {
        label: "CSS framework / theme",
        value: s.framework || "native",
        options: Object.entries(C.frameworks).map(([value, label]) => ({
          value,
          label,
        })),
        onChange: (v) => setSetting("framework", v),
        help: "Uses classes from the framework already loaded by your theme. No framework download or JavaScript library is added.",
      }),
      s.framework === "tailwind" &&
        h(
          "p",
          { className: "nf-a-muted" },
          "Include this plugin’s frameworks.php in your Tailwind source scan. The integration guide lists all utility classes.",
        ),
      h(
        "div",
        { className: "nf-a-two" },
        h(Input, {
          label: "Submit label",
          value: s.submit_label,
          onChange: (v) => setSetting("submit_label", v),
        }),
        h(Input, {
          label: "Next label",
          value: s.next_label,
          onChange: (v) => setSetting("next_label", v),
        }),
      ),
      h(Input, {
        label: "Back label",
        value: s.back_label,
        onChange: (v) => setSetting("back_label", v),
      }),
      h(Toggle, {
        label: "Show page progress",
        value: s.show_progress,
        onChange: (v) => setSetting("show_progress", v),
      }),
      s.framework === "native" &&
        h(
          "div",
          { className: "nf-a-two" },
          h(Input, {
            label: "Button colour",
            type: "color",
            value: s.accent,
            onChange: (v) => setSetting("accent", v),
          }),
          h(Input, {
            label: "Hover colour",
            type: "color",
            value: s.button_hover,
            onChange: (v) => setSetting("button_hover", v),
          }),
        ),
      h(Input, {
        label: "Spacing",
        value: s.density,
        options: [
          { value: "comfortable", label: "Comfortable" },
          { value: "compact", label: "Compact" },
        ],
        onChange: (v) => setSetting("density", v),
      }),
      h(
        "section",
        { className: "nf-a-email-link-card" },
        h("h3", null, "Admin & visitor emails"),
        h(
          "p",
          null,
          "Edit the message, design, recipients and submitted-fields table in the email editor.",
        ),
        h(Button, { onClick: onEmails }, "Open email editor"),
      ),
      h(
        "details",
        { className: "nf-a-settings-section" },
        h("summary", null, "Webhooks"),
        h(Input, {
          label: "HTTPS endpoint",
          value: s.webhook_url,
          onChange: (v) => setSetting("webhook_url", v),
          help: "Saved submissions are sent as JSON. Failed deliveries retry automatically.",
        }),
        h(Input, {
          label: s.webhook_secret_set
            ? "Replace signing secret"
            : "Signing secret",
          type: "password",
          value: s.webhook_secret || "",
          onChange: (v) => setSetting("webhook_secret", v),
          help: s.webhook_secret_set
            ? "A secret is stored. Leave blank to keep it."
            : "Optional HMAC SHA-256 signature. Keep this secret private.",
        }),
      ),
      h(
        "details",
        { className: "nf-a-settings-section" },
        h("summary", null, "HubSpot CRM"),
        h(
          Badge,
          { tone: C.hubspotConnected ? "green" : "amber" },
          C.hubspotConnected
            ? "Private app connected"
            : "Connect HubSpot in Settings",
        ),
        h(Toggle, {
          label: "Send saved enquiries to HubSpot",
          value: s.hubspot_enabled,
          onChange: (v) => setSetting("hubspot_enabled", v),
          help: "Creates or updates a HubSpot contact by email after Feather Forms saves the enquiry. Failed deliveries retry automatically.",
        }),
        s.hubspot_enabled &&
          h(
            "div",
            null,
            h(Input, {
              label: "Email field",
              value: s.hubspot_email_field || "",
              options: hubspotEmailOptions,
              onChange: (v) => setSetting("hubspot_email_field", v),
              help: "This field must be required. HubSpot uses the email address to create or update one contact.",
            }),
            h(
              "div",
              { className: "nf-a-two" },
              h(Input, {
                label: "First name",
                value: s.hubspot_firstname_field || "",
                options: hubspotOptions,
                onChange: (v) => setSetting("hubspot_firstname_field", v),
              }),
              h(Input, {
                label: "Last name",
                value: s.hubspot_lastname_field || "",
                options: hubspotOptions,
                onChange: (v) => setSetting("hubspot_lastname_field", v),
              }),
              h(Input, {
                label: "Phone",
                value: s.hubspot_phone_field || "",
                options: hubspotOptions,
                onChange: (v) => setSetting("hubspot_phone_field", v),
              }),
              h(Input, {
                label: "Company",
                value: s.hubspot_company_field || "",
                options: hubspotOptions,
                onChange: (v) => setSetting("hubspot_company_field", v),
              }),
              h(Input, {
                label: "Website",
                value: s.hubspot_website_field || "",
                options: hubspotOptions,
                onChange: (v) => setSetting("hubspot_website_field", v),
              }),
              h(Input, {
                label: "Job title",
                value: s.hubspot_jobtitle_field || "",
                options: hubspotOptions,
                onChange: (v) => setSetting("hubspot_jobtitle_field", v),
              }),
            ),
            h(
              "p",
              { className: "nf-a-muted" },
              "Leave first and last name blank to split the mapped Contact name. Leave company blank to use the mapped Company value.",
            ),
          ),
      ),
      h(
        "details",
        { className: "nf-a-settings-section" },
        h("summary", null, "Access & availability"),
        h(Toggle, {
          label: "Require WordPress sign-in",
          value: s.login_required,
          onChange: (v) => setSetting("login_required", v),
        }),
        h(Input, {
          label: "Open from",
          type: "datetime-local",
          value: s.open_at,
          onChange: (v) => setSetting("open_at", v),
          help: "Website timezone: " + C.timezone,
        }),
        h(Input, {
          label: "Close after",
          type: "datetime-local",
          value: s.close_at,
          onChange: (v) => setSetting("close_at", v),
        }),
        h(Input, {
          label: "Maximum submissions",
          type: "number",
          min: 0,
          value: s.submit_limit,
          onChange: (v) => setSetting("submit_limit", Number(v)),
          help: "0 means no limit.",
        }),
        h(Input, {
          label: "Closed-form message",
          type: "textarea",
          value: s.closed_message,
          onChange: (v) => setSetting("closed_message", v),
        }),
      ),
      h(
        "details",
        { className: "nf-a-settings-section" },
        h("summary", null, "Data retention"),
        h(Input, {
          label: "Automatically delete after (days)",
          type: "number",
          min: 0,
          max: 3650,
          value: s.retention_days,
          onChange: (v) => setSetting("retention_days", Number(v)),
          help: "0 keeps enquiries until you remove them. A positive number permanently removes new entries and files after that period. Migrated originals are excluded.",
        }),
      ),
    );
  }
  function RoutingEditor({ routes, fields, onChange }) {
    return h(
      "div",
      { className: "nf-a-routing" },
      h("h4", null, "Conditional recipients"),
      routes.map((r, i) =>
        h(
          "div",
          { className: "nf-a-rule", key: i },
          h(
            "select",
            {
              "aria-label": "Routing field",
              value: r.field,
              onChange: (e) =>
                onChange(
                  routes.map((v, j) =>
                    j === i ? { ...v, field: e.target.value } : v,
                  ),
                ),
            },
            fields
              .filter(
                (f) =>
                  ![
                    "heading",
                    "divider",
                    "paragraph",
                    "file",
                    "repeater",
                  ].includes(f.type),
              )
              .map((f) => h("option", { key: f.id, value: f.id }, f.label)),
          ),
          h("input", {
            "aria-label": "Routing match",
            placeholder: "When answer is…",
            value: r.value,
            onChange: (e) =>
              onChange(
                routes.map((v, j) =>
                  j === i ? { ...v, value: e.target.value } : v,
                ),
              ),
          }),
          h("input", {
            type: "email",
            "aria-label": "Routing email",
            placeholder: "Send to…",
            value: r.recipient,
            onChange: (e) =>
              onChange(
                routes.map((v, j) =>
                  j === i ? { ...v, recipient: e.target.value } : v,
                ),
              ),
          }),
          h(
            Button,
            {
              "aria-label": "Remove route",
              onClick: () => onChange(routes.filter((_, j) => j !== i)),
            },
            "×",
          ),
        ),
      ),
      h(
        Button,
        {
          onClick: () =>
            onChange([
              ...routes,
              {
                field:
                  fields.find(
                    (f) =>
                      !["heading", "divider", "paragraph"].includes(f.type),
                  )?.id || "",
                value: "",
                recipient: "",
              },
            ]),
        },
        "+ Add recipient rule",
      ),
    );
  }
  function ConversionSettings({ settings: s, setSetting }) {
    const [pages, setPages] = useState([]),
      [snippet, setSnippet] = useState(""),
      [snippetNote, setSnippetNote] = useState("");
    useEffect(() => {
      api("pages")
        .then(setPages)
        .catch(() => {});
    }, []);
    return h(
      "div",
      { className: "nf-a-inspector-body" },
      h("h2", null, "After a successful submission"),
      h(Input, {
        label: "Thank-you title",
        value: s.success_title,
        onChange: (v) => setSetting("success_title", v),
      }),
      h(Input, {
        label: "Thank-you message",
        type: "textarea",
        value: s.success_message,
        onChange: (v) => setSetting("success_message", v),
      }),
      h(Input, {
        label: "Or open a thank-you page",
        value: s.redirect_url,
        options: [
          { value: "", label: "Show the message above" },
          ...pages.map((p) => ({ value: p.path, label: p.title })),
        ],
        onChange: (v) => setSetting("redirect_url", v),
      }),
      h(Input, {
        label: "Custom thank-you path",
        value: s.redirect_url,
        onChange: (v) => setSetting("redirect_url", v),
        help: "Optional relative path, for example /thank-you/.",
      }),
      h("h3", null, "Conversion tracking"),
      h(
        "p",
        { className: "nf-a-muted" },
        "Events fire only after the server saves the entry. No names, email addresses or message text are sent to tracking tools.",
      ),
      h(Toggle, {
        label: "GA4 lead event",
        value: s.conversion_ga4,
        onChange: (v) => setSetting("conversion_ga4", v),
        help: "Uses the website’s existing Google tag.",
      }),
      s.conversion_ga4 &&
        h(Input, {
          label: "GA4 event name",
          value: s.conversion_ga4_event || "generate_lead",
          onChange: (v) => setSetting("conversion_ga4_event", v),
        }),
      h(Toggle, {
        label: "GTM / data-layer event",
        value: s.conversion_gtm,
        onChange: (v) => setSetting("conversion_gtm", v),
      }),
      s.conversion_gtm &&
        h("code", { className: "nf-a-code" }, "event: noesis_form_success"),
      h(Input, {
        label: "Google Ads destination",
        value: s.conversion_ads || "",
        onChange: (v) => setSetting("conversion_ads", v),
        help: "For example AW-123456789/AbCdEf. Requires your Google tag.",
      }),
      h(
        "details",
        null,
        h("summary", null, "Paste a Google Ads conversion snippet"),
        h(Input, {
          label: "Google Ads snippet",
          type: "textarea",
          value: snippet,
          onChange: setSnippet,
          help: "Only the conversion destination is extracted; arbitrary scripts are not executed. Set value and currency below.",
        }),
        h(
          Button,
          {
            onClick: () => {
              const target = snippet.match(/AW-\d+\/[A-Za-z0-9_-]+/),
                v = snippet.match(/["']?value["']?\s*:\s*([0-9.]+)/),
                currency = snippet.match(
                  /["']?currency["']?\s*:\s*["']([A-Z]{3})/,
                );
              if (!target) {
                setSnippetNote(
                  "No Google Ads conversion destination was found.",
                );
                return;
              }
              setSetting("conversion_ads", target[0]);
              setSnippetNote(
                "Destination extracted. Set the value and currency below if needed.",
              );
            },
          },
          "Extract conversion destination",
        ),
        h("p", { role: "status" }, snippetNote),
      ),
      h(
        "div",
        { className: "nf-a-two" },
        h(Input, {
          label: "Conversion value",
          type: "number",
          min: 0,
          value: s.conversion_value ?? "",
          onChange: (v) =>
            setSetting("conversion_value", v === "" ? "" : Number(v)),
        }),
        h(Input, {
          label: "Currency",
          value: s.conversion_currency || "INR",
          maxLength: 3,
          onChange: (v) => setSetting("conversion_currency", v.toUpperCase()),
        }),
      ),
      h(Toggle, {
        label: "Meta Pixel Lead event",
        value: s.conversion_meta,
        onChange: (v) => setSetting("conversion_meta", v),
        help: "Uses an existing Meta Pixel on the site. No pixel script is downloaded by this plugin.",
      }),
      h(
        "p",
        { className: "nf-a-muted" },
        "Custom integrations can listen for the noesis:form-success browser event. Tracking follows the consent settings of the installed tags.",
      ),
    );
  }
  function Inbox({ forms, initialForm, initialEntry, onError }) {
    const [filter, setFilter] = useState({
        form: initialForm || "",
        status: "",
        search: "",
        from: "",
        to: "",
        sort: "newest",
        page: 1,
      }),
      [search, setSearch] = useState(""),
      [data, setData] = useState(null),
      [selected, setSelected] = useState([]),
      [entry, setEntry] = useState(null),
      [note, setNote] = useState(""),
      [busy, setBusy] = useState(false),
      [bulk, setBulk] = useState("read");
    useDialog(entry, () => setEntry(null));
    const refresh = async () => {
      const query = new URLSearchParams(
        Object.entries(filter).filter(([, v]) => v !== ""),
      );
      const result = await api("entries?" + query);
      setData(result);
      setSelected([]);
    };
    useEffect(() => {
      const t = setTimeout(
        () => setFilter((f) => ({ ...f, search, page: 1 })),
        250,
      );
      return () => clearTimeout(t);
    }, [search]);
    useEffect(() => {
      refresh().catch((e) => onError(e.message));
    }, [JSON.stringify(filter)]);
    useEffect(() => {
      if (initialEntry) open(initialEntry);
    }, []);
    function update(k, v) {
      setFilter((f) => ({ ...f, [k]: v, page: 1 }));
    }
    async function open(id) {
      try {
        const e = await api("entries/" + id);
        if (e.status === "new") {
          const changed = await api("entries/" + id, "PUT", { status: "read" });
          setEntry(changed);
          refresh();
        } else setEntry(e);
        setNote("");
      } catch (e) {
        onError(e.message);
      }
    }
    async function patchEntry(change) {
      try {
        setEntry(await api("entries/" + entry.id, "PUT", change));
        refresh();
      } catch (e) {
        onError(e.message);
      }
    }
    const exportURL = (base) =>
      base +
      "&" +
      new URLSearchParams(
        Object.entries(filter).filter(([k, v]) => v !== "" && k !== "page"),
      );
    return h(
      "main",
      { className: "nf-a-main" },
      h(
        "div",
        { className: "nf-a-heading" },
        h(
          "div",
          null,
          h("p", { className: "nf-a-eyebrow" }, "THE ENQUIRY INBOX"),
          h("h1", null, "Every conversation, in one place."),
          h(
            "p",
            null,
            "Search answers, follow up and keep your team’s notes together.",
          ),
        ),
        C.canExport &&
          h(
            "div",
            { className: "nf-a-actions" },
            h(
              "a",
              { className: "nf-a-button", href: exportURL(C.csvURL) },
              "Export CSV",
            ),
            h(
              "a",
              { className: "nf-a-button", href: exportURL(C.jsonURL) },
              "Export JSON",
            ),
          ),
      ),
      h(
        "div",
        { className: "nf-a-inbox-tabs" },
        [
          ["", "All enquiries"],
          ["new", "Unread"],
          ["in_progress", "In progress"],
          ["closed", "Closed"],
          ["starred", "Starred"],
          ["spam", "Spam"],
          ["trash", "Trash"],
        ].map(([key, label]) =>
          h(
            "button",
            {
              key,
              className: cls(filter.status === key && "is-active"),
              onClick: () => update("status", key),
            },
            label,
            key === "new" &&
              h(
                "span",
                null,
                data?.counts.find((x) => x.status === "new")?.total || 0,
              ),
          ),
        ),
      ),
      h(
        "div",
        { className: "nf-a-inbox-panel" },
        h(
          "div",
          { className: "nf-a-inbox-filters" },
          h("input", {
            type: "search",
            placeholder: "Search names, emails and answers…",
            "aria-label": "Search enquiries",
            value: search,
            onChange: (e) => setSearch(e.target.value),
          }),
          h(
            "select",
            {
              "aria-label": "Filter by form",
              value: filter.form,
              onChange: (e) => update("form", e.target.value),
            },
            h("option", { value: "" }, "All forms"),
            forms.map((f) => h("option", { key: f.id, value: f.id }, f.name)),
          ),
          h(
            "label",
            null,
            "From (UTC)",
            h("input", {
              type: "date",
              value: filter.from,
              onChange: (e) => update("from", e.target.value),
            }),
          ),
          h(
            "label",
            null,
            "To (UTC)",
            h("input", {
              type: "date",
              value: filter.to,
              onChange: (e) => update("to", e.target.value),
            }),
          ),
          h(
            "select",
            {
              "aria-label": "Sort enquiries",
              value: filter.sort,
              onChange: (e) => update("sort", e.target.value),
            },
            h("option", { value: "newest" }, "Newest first"),
            h("option", { value: "oldest" }, "Oldest first"),
          ),
        ),
        selected.length > 0 &&
          h(
            "div",
            { className: "nf-a-bulk" },
            h("strong", null, selected.length + " selected"),
            h(
              "select",
              {
                "aria-label": "Bulk action",
                value: bulk,
                onChange: (e) => setBulk(e.target.value),
              },
              [
                ["read", "Mark read"],
                ["new", "Mark unread"],
                ["in_progress", "In progress"],
                ["closed", "Close"],
                ["star", "Star"],
                ["unstar", "Unstar"],
                ["spam", "Move to spam"],
                ...(C.canDelete ? [["trash", "Move to trash"]] : []),
              ].map(([v, l]) => h("option", { value: v, key: v }, l)),
            ),
            h(
              Button,
              {
                onClick: async () => {
                  try {
                    await api("entries/bulk", "POST", {
                      ids: selected,
                      action: bulk,
                    });
                    await refresh();
                  } catch (e) {
                    onError(e.message);
                  }
                },
              },
              "Apply",
            ),
          ),
        h(
          "div",
          { className: "nf-a-table-scroll" },
          h(
            "table",
            { className: "nf-a-table" },
            h(
              "thead",
              null,
              h(
                "tr",
                null,
                h(
                  "th",
                  null,
                  h("input", {
                    type: "checkbox",
                    "aria-label": "Select all on this page",
                    checked:
                      !!data?.entries.length &&
                      selected.length === data.entries.length,
                    onChange: (e) =>
                      setSelected(
                        e.target.checked ? data.entries.map((r) => r.id) : [],
                      ),
                  }),
                ),
                h("th", null, "Star"),
                h("th", null, "Contact"),
                h("th", null, "Form / enquiry"),
                h("th", null, "Status"),
                h("th", null, "Received"),
                h("th", null, "Email"),
              ),
            ),
            h(
              "tbody",
              null,
              data?.entries.map((e) =>
                h(
                  "tr",
                  {
                    key: e.id,
                    className: cls(e.status === "new" && "is-unread"),
                  },
                  h(
                    "td",
                    null,
                    h("input", {
                      type: "checkbox",
                      "aria-label": "Select enquiry " + e.id,
                      checked: selected.includes(e.id),
                      onChange: (event) =>
                        setSelected(
                          event.target.checked
                            ? [...selected, e.id]
                            : selected.filter((id) => id !== e.id),
                        ),
                    }),
                  ),
                  h(
                    "td",
                    null,
                    h(
                      "button",
                      {
                        className: "nf-a-star",
                        "aria-label":
                          (Number(e.starred) ? "Unstar" : "Star") +
                          " enquiry " +
                          e.id,
                        "aria-pressed": !!Number(e.starred),
                        onClick: async () => {
                          try {
                            await api("entries/" + e.id, "PUT", {
                              starred: !Number(e.starred),
                            });
                            await refresh();
                          } catch (error) {
                            onError(error.message);
                          }
                        },
                      },
                      Number(e.starred) ? "★" : "☆",
                    ),
                  ),
                  h(
                    "td",
                    null,
                    h(
                      "button",
                      {
                        className: "nf-a-contact-link",
                        onClick: () => open(e.id),
                      },
                      e.contact_name || e.email || "Enquiry #" + e.id,
                    ),
                    h("small", null, e.email),
                    e.company && h("small", null, e.company),
                  ),
                  h(
                    "td",
                    null,
                    h("strong", null, e.form_name),
                    h("small", null, e.subject || e.source_path),
                  ),
                  h(
                    "td",
                    null,
                    h(
                      Badge,
                      {
                        tone:
                          e.status === "new"
                            ? "blue"
                            : e.status === "closed"
                              ? "green"
                              : "",
                      },
                      e.status.replace("_", " "),
                    ),
                  ),
                  h("td", null, formatDate(e.created_at)),
                  h(
                    "td",
                    null,
                    h(
                      Badge,
                      {
                        tone:
                          e.notification_status === "sent"
                            ? "green"
                            : e.notification_status === "failed"
                              ? "red"
                              : "",
                      },
                      e.notification_status,
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
        data &&
          !data.entries.length &&
          h(
            "div",
            { className: "nf-a-empty" },
            h("h2", null, "No enquiries here yet."),
            h(
              "p",
              null,
              "New responses will appear here after a form is submitted.",
            ),
          ),
        h(
          "div",
          { className: "nf-a-pagination" },
          h(
            "span",
            null,
            data ? data.total + " matching enquiries" : "Loading…",
          ),
          h(
            "div",
            null,
            h(
              Button,
              {
                disabled: filter.page <= 1,
                onClick: () => setFilter((f) => ({ ...f, page: f.page - 1 })),
              },
              "Previous",
            ),
            h("span", null, `Page ${data?.page || 1} of ${data?.pages || 1}`),
            h(
              Button,
              {
                disabled: !data || filter.page >= data.pages,
                onClick: () => setFilter((f) => ({ ...f, page: f.page + 1 })),
              },
              "Next",
            ),
          ),
        ),
      ),
      entry &&
        h(
          "div",
          {
            className: "nf-a-modal-backdrop",
            onClick: (e) => {
              if (e.target === e.currentTarget) setEntry(null);
            },
          },
          h(
            "section",
            {
              className: "nf-a-entry-drawer",
              role: "dialog",
              "aria-modal": true,
              "aria-labelledby": "nf-entry-heading",
            },
            h(
              "header",
              { className: "nf-a-modal-head" },
              h(
                "div",
                null,
                h("small", null, entry.form_name),
                h(
                  "h2",
                  { id: "nf-entry-heading" },
                  entry.contact_name || "Enquiry #" + entry.id,
                ),
              ),
              h(
                Button,
                {
                  "aria-label": "Close enquiry",
                  onClick: () => setEntry(null),
                },
                "×",
              ),
            ),
            h(
              "div",
              { className: "nf-a-entry-controls" },
              h(
                "select",
                {
                  "aria-label": "Enquiry status",
                  value: entry.status,
                  onChange: (e) => patchEntry({ status: e.target.value }),
                },
                [
                  "new",
                  "read",
                  "in_progress",
                  "closed",
                  "spam",
                  ...(C.canDelete ? ["trash"] : []),
                ].map((v) =>
                  h("option", { key: v, value: v }, v.replace("_", " ")),
                ),
              ),
              h(
                Button,
                {
                  onClick: () =>
                    patchEntry({ starred: !Number(entry.starred) }),
                },
                Number(entry.starred) ? "★ Starred" : "☆ Star enquiry",
              ),
            ),
            C.canDelete &&
              entry.status === "trash" &&
              !entry.legacy_post_id &&
              h(
                Button,
                {
                  danger: true,
                  onClick: async () => {
                    if (
                      !window.confirm(
                        "Permanently delete this enquiry, its files and notes? This cannot be undone.",
                      )
                    )
                      return;
                    try {
                      await api("entries/" + entry.id, "DELETE");
                      setEntry(null);
                      await refresh();
                    } catch (e) {
                      onError(e.message);
                    }
                  },
                },
                "Delete permanently",
              ),
            h(
              "p",
              { className: "nf-a-muted" },
              formatDate(entry.created_at),
              " · ",
              entry.source_path,
            ),
            h(
              "dl",
              { className: "nf-a-entry-answers" },
              entry.values.map((v) =>
                h(
                  "div",
                  { key: v.field_id },
                  h("dt", null, v.label),
                  h("dd", null, h(Answer, { value: v, schema: entry.schema })),
                ),
              ),
            ),
            entry.files.length > 0 &&
              h(
                "section",
                null,
                h("h3", null, "Private attachments"),
                entry.files.map((f) =>
                  h(
                    "p",
                    { key: f.id },
                    h("a", { href: f.url }, f.original_name),
                    " · ",
                    Math.ceil(f.bytes / 1024) + " KB",
                  ),
                ),
              ),
            h(
              "section",
              { className: "nf-a-deliveries" },
              h("h3", null, "Notifications & deliveries"),
              entry.deliveries.length
                ? entry.deliveries.map((d) =>
                    h(
                      "p",
                      { key: d.id },
                      h("strong", null, d.kind),
                      h(
                        Badge,
                        {
                          tone:
                            d.status === "sent"
                              ? "green"
                              : d.status === "failed"
                                ? "red"
                                : "",
                        },
                        d.status,
                      ),
                      h(
                        "small",
                        null,
                        d.attempts + " attempt(s)",
                        d.last_error ? " · " + d.last_error : "",
                      ),
                    ),
                  )
                : h(
                    "p",
                    { className: "nf-a-muted" },
                    "No delivery log is available for this imported enquiry.",
                  ),
              C.canManage &&
                entry.deliveries.some((d) => d.kind === "notification") &&
                h(
                  Button,
                  {
                    disabled: busy,
                    onClick: async () => {
                      setBusy(true);
                      try {
                        setEntry(
                          await api(
                            "entries/" + entry.id + "/retry",
                            "POST",
                            {},
                          ),
                        );
                        refresh();
                      } catch (e) {
                        onError(e.message);
                      } finally {
                        setBusy(false);
                      }
                    },
                  },
                  "Resend notification",
                ),
            ),
            h(
              "section",
              { className: "nf-a-notes" },
              h("h3", null, "Team notes"),
              h(
                "form",
                {
                  onSubmit: async (e) => {
                    e.preventDefault();
                    if (!note.trim()) return;
                    setBusy(true);
                    try {
                      setEntry(
                        await api("entries/" + entry.id + "/notes", "POST", {
                          body: note,
                        }),
                      );
                      setNote("");
                    } catch (error) {
                      onError(error.message);
                    } finally {
                      setBusy(false);
                    }
                  },
                },
                h("label", { htmlFor: "nf-note" }, "Add an internal note"),
                h("textarea", {
                  id: "nf-note",
                  rows: 3,
                  value: note,
                  onChange: (e) => setNote(e.target.value),
                }),
                h(
                  "button",
                  {
                    type: "submit",
                    className: "nf-a-button",
                    disabled: busy || !note.trim(),
                  },
                  "Add note",
                ),
              ),
              entry.notes.map((n) =>
                h(
                  "article",
                  { key: n.id },
                  h("strong", null, n.author || "Team member"),
                  h("small", null, formatDate(n.created_at)),
                  h("p", null, n.body),
                ),
              ),
            ),
          ),
        ),
    );
  }
  function Answer({ value: v, schema }) {
    if (!Array.isArray(v.value)) return String(v.value || "—");
    if (!v.value.length) return "—";
    if (v.field_type !== "repeater") return v.value.join(", ");
    const columns =
      (Array.isArray(schema)
        ? schema.find((f) => f.id === v.field_id)?.columns
        : null) ||
      Object.keys(v.value[0]).map((id, i) => ({
        id,
        label: "Value " + (i + 1),
      }));
    return h(
      "table",
      null,
      h(
        "thead",
        null,
        h(
          "tr",
          null,
          columns.map((c) => h("th", { key: c.id, scope: "col" }, c.label)),
        ),
      ),
      h(
        "tbody",
        null,
        v.value.map((row, i) =>
          h(
            "tr",
            { key: i },
            columns.map((c) => h("td", { key: c.id }, String(row[c.id] ?? ""))),
          ),
        ),
      ),
    );
  }
  function EmailRichEditor({ value, onChange, bridge }) {
    const mount = useRef(null),
      change = useRef(onChange),
      current = useRef(value),
      id = useRef(uid("nf_email_body")).current;
    change.current = onChange;
    current.current = value;
    useEffect(() => {
      const textarea = document.createElement("textarea");
      textarea.id = id;
      textarea.className = "nf-a-email-source";
      textarea.setAttribute("aria-label", "Email message HTML");
      textarea.value = current.current;
      mount.current.append(textarea);
      const update = () => change.current(textarea.value);
      textarea.addEventListener("input", update);
      textarea.addEventListener("change", update);
      let cancelled = false,
        timer,
        retries = 0;
      const initialise = () => {
        if (cancelled) return;
        if (
          !wp.editor?.getDefaultSettings ||
          (C.richEditing !== false && !window.tinymce?.translate)
        ) {
          if (retries++ < 250) timer = setTimeout(initialise, 40);
          return;
        }
        wp.editor.initialize(id, {
          tinymce:
            C.richEditing === false
              ? false
              : {
                  height: 390,
                  convert_urls: false,
                  relative_urls: false,
                  remove_script_host: false,
                  menubar: false,
                  branding: false,
                  plugins:
                    "charmap colorpicker hr lists paste tabfocus textcolor wordpress wplink wpautoresize wpdialogs wpeditimage wpemoji wpgallery wptextpattern",
                  toolbar1:
                    "formatselect bold italic underline bullist numlist blockquote alignleft aligncenter alignright link unlink wp_adv",
                  toolbar2:
                    "fontsizeselect forecolor removeformat charmap outdent indent undo redo",
                  content_style:
                    "body{font:16px/1.65 Arial,sans-serif;color:#44484d;padding:12px;}h2{font-size:24px}a{color:#246482}p{margin:0 0 16px}",
                  setup: (editor) => {
                    let ready = false;
                    editor.on("init", () => {
                      if (cancelled) {
                        editor.remove();
                        return;
                      }
                      editor.setContent(current.current);
                      ready = true;
                    });
                    editor.on("input change undo redo", () => {
                      if (ready) change.current(editor.getContent());
                    });
                  },
                },
          quicktags: { buttons: "strong,em,link,ul,ol,li,code,close" },
          mediaButtons: true,
        });
      };
      initialise();
      bridge.current = {
        insert: (token) => {
          const editor = window.tinymce?.get(id);
          if (editor?.initialized && editor.selection && !editor.isHidden()) {
            editor.focus();
            editor.insertContent(
              token === "{submitted_fields}"
                ? "<p>{submitted_fields}</p>"
                : token,
            );
            change.current(editor.getContent());
          } else {
            textarea.focus();
            textarea.setRangeText(
              token,
              textarea.selectionStart,
              textarea.selectionEnd,
              "end",
            );
            change.current(textarea.value);
          }
        },
        flush: () => {
          const editor = window.tinymce?.get(id);
          change.current(
            editor?.initialized && !editor.isHidden()
              ? editor.getContent()
              : textarea.value,
          );
        },
      };
      const quicktags = (event) => {
        if (event.target.closest(".quicktags-toolbar"))
          queueMicrotask(() => bridge.current?.flush());
      };
      mount.current.addEventListener("click", quicktags);
      return () => {
        cancelled = true;
        clearTimeout(timer);
        mount.current?.removeEventListener("click", quicktags);
        bridge.current = null;
        textarea.removeEventListener("input", update);
        textarea.removeEventListener("change", update);
        wp.editor?.remove?.(id);
        mount.current?.replaceChildren();
      };
    }, [id]);
    useEffect(() => {
      const editor = window.tinymce?.get(id),
        textarea = document.getElementById(id);
      if (editor?.initialized && editor.selection && !editor.isHidden()) {
        if (editor.getContent() !== value) {
          const bookmark = editor.selection.getBookmark(2, true);
          editor.setContent(value);
          try {
            editor.selection.moveToBookmark(bookmark);
          } catch {}
        }
      } else if (textarea && textarea.value !== value) textarea.value = value;
    }, [value]);
    return h("div", { ref: mount, className: "nf-a-email-rich-editor" });
  }
  function EmailEditor({ form, setSetting, onError, bridge }) {
    const [kind, setKind] = useState("notification"),
      [device, setDevice] = useState("desktop"),
      [preview, setPreview] = useState(null),
      [previewError, setPreviewError] = useState(""),
      [loading, setLoading] = useState(false),
      [token, setToken] = useState("{name}"),
      [testTo, setTestTo] = useState(C.testEmail || ""),
      [testStatus, setTestStatus] = useState(""),
      [sending, setSending] = useState(false);
    const editorBridge = bridge,
      s = form.settings,
      fields = form.schema.pages.flatMap((p) => p.fields),
      templates = s.email_templates || C.emailDefaults,
      t = { ...C.emailDefaults[kind], ...templates[kind] },
      team = kind === "notification",
      enabled = team ? s.notify : s.autoresponder,
      subjectKey = team ? "email_subject" : "autoresponder_subject";
    const setTemplate = (change) =>
      setSetting("email_templates", {
        ...templates,
        [kind]: { ...t, ...change },
      });
    useEffect(() => {
      let cancelled = false;
      setLoading(true);
      const timer = setTimeout(
        () =>
          api(`forms/${form.id}/email-preview`, "POST", { form, kind })
            .then((data) => {
              if (!cancelled) {
                setPreview(data);
                setPreviewError("");
              }
            })
            .catch((error) => {
              if (!cancelled) setPreviewError(error.message);
            })
            .finally(() => {
              if (!cancelled) setLoading(false);
            }),
        500,
      );
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }, [JSON.stringify(form), kind]);
    const answerFields = fields.filter(
      (f) =>
        !["heading", "paragraph", "divider"].includes(f.type) &&
        (t.include_hidden || f.type !== "hidden"),
    );
    const tokens = [
      ["{name}", "Contact name"],
      ["{email}", "Contact email"],
      ["{form_name}", "Form name"],
      ["{site_name}", "Website name"],
      ["{submitted_at}", "Submission date"],
      ["{entry_reference}", "Enquiry reference"],
      ["{form_url}", "Form page"],
      ...(team ? [["{entry_url}", "Inbox enquiry link"]] : []),
      ...fields
        .filter(
          (f) =>
            !["heading", "paragraph", "divider", "hidden"].includes(f.type),
        )
        .map((f) => ["{field:" + f.id + "}", f.label + " · field"]),
    ];
    const addLogo = () => {
      if (!wp.media) return;
      const frame = wp.media({
        title: "Choose an email logo",
        button: { text: "Use this image" },
        multiple: false,
        library: { type: "image" },
      });
      frame.on("select", () => {
        const image = frame.state().get("selection").first().toJSON();
        let url = image.sizes?.medium?.url || image.url;
        try {
          const parsed = new URL(url, location.origin);
          if (parsed.origin === location.origin)
            url = parsed.pathname + parsed.search;
        } catch {}
        setTemplate({ logo_url: url });
      });
      frame.open();
    };
    async function sendTest() {
      setSending(true);
      setTestStatus("");
      try {
        const result = await api(`forms/${form.id}/email-test`, "POST", {
          form,
          kind,
          to: testTo,
        });
        setTestStatus(result.message);
      } catch (error) {
        setTestStatus(error.message);
      } finally {
        setSending(false);
      }
    }
    return h(
      "section",
      { className: "nf-a-email-screen" },
      h(
        "div",
        { className: "nf-a-email-heading" },
        h(
          "div",
          null,
          h("p", { className: "nf-a-eyebrow" }, "EMAIL EDITOR"),
          h("h1", null, "Make every reply feel considered."),
          h(
            "p",
            null,
            "Write your message, add the submitted details and see exactly how it will look.",
          ),
        ),
        h(
          "div",
          { className: "nf-a-email-channel", "aria-label": "Email type" },
          [
            ["notification", "Admin notification"],
            ["confirmation", "Visitor confirmation"],
          ].map(([key, label]) =>
            h(
              "button",
              {
                key,
                className: kind === key ? "is-active" : "",
                "aria-pressed": kind === key,
                onClick: () => {
                  editorBridge.current?.flush();
                  setKind(key);
                  setTestStatus("");
                },
              },
              label,
            ),
          ),
        ),
      ),
      h(
        "div",
        { className: "nf-a-email-columns" },
        h(
          "div",
          { className: "nf-a-email-compose" },
          h(
            "section",
            { className: "nf-a-email-card" },
            h(
              "div",
              { className: "nf-a-email-card-heading" },
              h(
                "h2",
                null,
                team ? "Admin notification" : "Visitor confirmation",
              ),
              h(Toggle, {
                label: "Email enabled",
                value: enabled,
                onChange: (v) =>
                  setSetting(team ? "notify" : "autoresponder", v),
              }),
            ),
            team
              ? h(Input, {
                  label: "Send to",
                  value: s.recipients,
                  onChange: (v) => setSetting("recipients", v),
                  help: "Separate multiple email addresses with commas.",
                })
              : h(Input, {
                  label: "Send confirmation to",
                  value: s.confirmation_email_field || "",
                  options: [
                    { value: "", label: "Contact email field (default)" },
                    ...fields
                      .filter((f) => f.type === "email")
                      .map((f) => ({ value: f.id, label: f.label })),
                  ],
                  onChange: (v) => setSetting("confirmation_email_field", v),
                  help: "The address comes from this field in the submitted form.",
                }),
            h(Input, {
              label: "Email subject",
              value: s[subjectKey],
              onChange: (v) => setSetting(subjectKey, v),
              help: "Personalise with {name}, {form_name} or a field key.",
            }),
            h(
              "details",
              { className: "nf-a-email-delivery" },
              h("summary", null, "Sender, Reply-To & copies"),
              h(
                "div",
                { className: "nf-a-two" },
                h(Input, {
                  label: "From name",
                  value: t.from_name,
                  onChange: (v) => setTemplate({ from_name: v }),
                  help: "Blank uses the site’s sender name.",
                }),
                h(Input, {
                  label: "From email",
                  type: "email",
                  value: t.from_email,
                  onChange: (v) => setTemplate({ from_email: v }),
                  help: "Use an address your mail service is configured to send from.",
                }),
              ),
              h(Input, {
                label: "Replies go to",
                value: t.reply_to,
                options: [
                  { value: "visitor", label: "Visitor’s contact email" },
                  { value: "team", label: "First team notification address" },
                  { value: "custom", label: "A custom address" },
                  { value: "none", label: "Use the sender address" },
                ],
                onChange: (v) => setTemplate({ reply_to: v }),
              }),
              t.reply_to === "custom" &&
                h(Input, {
                  label: "Custom Reply-To email",
                  type: "email",
                  value: t.reply_to_email,
                  onChange: (v) => setTemplate({ reply_to_email: v }),
                }),
              h(
                "div",
                { className: "nf-a-two" },
                h(Input, {
                  label: "CC",
                  value: t.cc,
                  onChange: (v) => setTemplate({ cc: v }),
                }),
                h(Input, {
                  label: "BCC",
                  value: t.bcc,
                  onChange: (v) => setTemplate({ bcc: v }),
                }),
              ),
              team &&
                h(RoutingEditor, {
                  routes: s.routes || [],
                  fields,
                  onChange: (v) => setSetting("routes", v),
                }),
            ),
          ),
          h(
            "section",
            { className: "nf-a-email-card" },
            h("h2", null, "Message & layout"),
            h(Input, {
              label: "Inbox preview text",
              value: t.preheader,
              onChange: (v) => setTemplate({ preheader: v }),
              help: "The short text shown beside the subject in many inboxes.",
            }),
            h(
              "div",
              { className: "nf-a-email-insert" },
              h(
                "select",
                {
                  "aria-label": "Personalisation field",
                  value: token,
                  onChange: (e) => setToken(e.target.value),
                },
                tokens.map(([value, label]) =>
                  h("option", { key: value, value }, label + " " + value),
                ),
              ),
              h(
                Button,
                { onClick: () => editorBridge.current?.insert(token) },
                "Insert field",
              ),
              h(
                Button,
                {
                  onClick: () =>
                    editorBridge.current?.insert("{submitted_fields}"),
                },
                "Insert submitted-fields table",
              ),
            ),
            h(EmailRichEditor, {
              key: kind,
              value: t.body,
              onChange: (v) => setTemplate({ body: v }),
              bridge: editorBridge,
            }),
            h(
              "p",
              { className: "nf-a-muted" },
              "Place {submitted_fields} where the submitted answers should appear. The table is filled automatically for each enquiry.",
            ),
            h(
              "details",
              { className: "nf-a-email-branding" },
              h("summary", null, "Branding & footer"),
              h(
                "div",
                { className: "nf-a-two" },
                h(Input, {
                  label: "Website name / logo alternative text",
                  value: t.brand_label,
                  onChange: (v) => setTemplate({ brand_label: v }),
                  help: "Used when images are unavailable. {site_name} follows your website name.",
                }),
                h(Input, {
                  label: "Accent colour",
                  type: "color",
                  value: t.accent,
                  onChange: (v) => setTemplate({ accent: v }),
                }),
              ),
              h(Input, {
                label: "Header message",
                value: t.header_note,
                onChange: (v) => setTemplate({ header_note: v }),
                help: "Shown below the website name or logo. Leave blank to hide it.",
              }),
              h(Input, {
                label: "Logo image",
                value: t.logo_url,
                onChange: (v) => setTemplate({ logo_url: v }),
                help: "Leave blank to use your website logo automatically. Choose a different image for this email if needed.",
              }),
              h(
                "div",
                { className: "nf-a-actions" },
                h(Button, { onClick: addLogo }, "Choose logo"),
                t.logo_url &&
                  h(
                    Button,
                    { onClick: () => setTemplate({ logo_url: "" }) },
                    "Use website logo",
                  ),
              ),
              h(Input, {
                label: "Footer",
                type: "textarea",
                value: t.footer,
                onChange: (v) => setTemplate({ footer: v }),
              }),
            ),
          ),
          h(
            "section",
            { className: "nf-a-email-card" },
            h("h2", null, "Submitted-fields table"),
            h(Input, {
              label: "Table heading",
              value: t.table_title,
              onChange: (v) => setTemplate({ table_title: v }),
            }),
            h(Input, {
              label: "Fields to include",
              value: t.table_mode,
              options: [
                {
                  value: "all",
                  label: "All submitted fields — automatically updated",
                },
                { value: "selected", label: "Only fields I select" },
              ],
              onChange: (v) => setTemplate({ table_mode: v }),
            }),
            h(Toggle, {
              label: "Hide empty answers",
              value: t.hide_empty,
              onChange: (v) => setTemplate({ hide_empty: v }),
            }),
            h(Toggle, {
              label: "Include hidden form fields",
              value: t.include_hidden,
              onChange: (v) => setTemplate({ include_hidden: v }),
            }),
            t.table_mode === "selected" &&
              h(
                "fieldset",
                { className: "nf-a-email-field-picker" },
                h("legend", null, "Choose fields"),
                answerFields.map((f) =>
                  h(Toggle, {
                    key: f.id,
                    label: f.label,
                    value: t.table_fields.includes(f.id),
                    onChange: (on) =>
                      setTemplate({
                        table_fields: on
                          ? [...t.table_fields, f.id]
                          : t.table_fields.filter((id) => id !== f.id),
                      }),
                  }),
                ),
              ),
            h(
              "p",
              { className: "nf-a-muted" },
              "Conditional fields appear only when they were part of the submission. Attachments are listed by filename; their contents stay private.",
            ),
          ),
        ),
        h(
          "aside",
          { className: "nf-a-email-preview-column" },
          h(
            "div",
            { className: "nf-a-email-preview-sticky" },
            h(
              "div",
              { className: "nf-a-email-preview-head" },
              h(
                "div",
                null,
                h("h2", null, "Email preview"),
                h("p", null, "Sample answers · no enquiry data"),
              ),
              h(
                "div",
                { className: "nf-a-email-device" },
                ["desktop", "mobile"].map((v) =>
                  h(
                    "button",
                    {
                      key: v,
                      "aria-pressed": device === v,
                      onClick: () => setDevice(v),
                    },
                    v === "desktop" ? "Desktop" : "Mobile",
                  ),
                ),
              ),
            ),
            h(
              "div",
              { className: "nf-a-email-envelope" },
              h("small", null, "SUBJECT"),
              h("strong", null, preview?.subject || "Your email subject"),
            ),
            previewError &&
              h(
                "p",
                { role: "alert", className: "nf-a-notice is-error" },
                previewError,
              ),
            h(
              "p",
              { role: "status", className: "nf-a-email-preview-status" },
              loading ? "Updating preview…" : "Preview ready",
            ),
            h(
              "div",
              {
                className: cls(
                  "nf-a-email-preview-frame",
                  device === "mobile" && "is-mobile",
                ),
              },
              preview &&
                h("iframe", {
                  title: "Rendered email preview",
                  sandbox: "",
                  srcDoc: preview.body.replace(
                    "<head>",
                    "<head><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src https: http: data:;\"><style>a{pointer-events:none}</style>",
                  ),
                }),
            ),
            h(
              "details",
              { className: "nf-a-email-plain" },
              h("summary", null, "Plain-text alternative"),
              h("pre", null, preview?.alt_body || ""),
            ),
            h(
              "section",
              { className: "nf-a-email-test" },
              h("h3", null, "Send yourself a sample"),
              h(
                "p",
                null,
                "Uses sample answers and the content shown here. CC and BCC recipients are excluded.",
              ),
              h(
                "div",
                { className: "nf-a-email-test-controls" },
                h(Input, {
                  label: "Test recipient",
                  type: "email",
                  value: testTo,
                  onChange: setTestTo,
                }),
                h(
                  Button,
                  { disabled: sending || !testTo, onClick: sendTest },
                  sending ? "Sending…" : "Send test email",
                ),
              ),
              h("p", { role: "status" }, testStatus),
            ),
          ),
        ),
      ),
    );
  }
  function SmtpProfileCard({
    title,
    description,
    profile,
    update,
    recipient,
    setRecipient,
    onTest,
    testing,
    testStatus,
  }) {
    const set = (key, value) => update({ ...profile, [key]: value });
    return h(
      "article",
      { className: cls("nf-a-smtp-profile", profile.enabled && "is-active") },
      h(
        "div",
        { className: "nf-a-smtp-profile-head" },
        h(
          "div",
          null,
          h("h3", null, title),
          h("p", null, description),
        ),
        h(Toggle, {
          label: profile.enabled ? "Enabled" : "Enable this profile",
          value: profile.enabled,
          onChange: (v) => set("enabled", v),
        }),
      ),
      profile.enabled &&
        h(
          "div",
          { className: "nf-a-smtp-fields" },
          h(Input, {
            label: "SMTP host",
            value: profile.host,
            placeholder: "smtp.example.com",
            onChange: (v) => set("host", v),
          }),
          h(Input, {
            label: "Port",
            type: "number",
            min: 1,
            max: 65535,
            value: profile.port,
            onChange: (v) => set("port", Number(v)),
          }),
          h(Input, {
            label: "Encryption",
            value: profile.encryption,
            options: [
              { value: "tls", label: "TLS — usually port 587" },
              { value: "ssl", label: "SSL — usually port 465" },
              { value: "none", label: "None — only for a trusted local relay" },
            ],
            onChange: (v) =>
              update({
                ...profile,
                encryption: v,
                port:
                  profile.port === 587 || profile.port === 465
                    ? v === "ssl"
                      ? 465
                      : 587
                    : profile.port,
              }),
          }),
          h(Toggle, {
            label: "Use SMTP authentication",
            value: profile.authentication,
            onChange: (v) => set("authentication", v),
          }),
          profile.authentication &&
            h(Input, {
              label: "Username",
              value: profile.username,
              autoComplete: "off",
              onChange: (v) => set("username", v),
            }),
          profile.authentication &&
            h(Input, {
              label: profile.password_set
                ? "Replace saved password"
                : "Password",
              type: "password",
              value: profile.password || "",
              autoComplete: "new-password",
              onChange: (v) => set("password", v),
              help: profile.password_set
                ? "A password is stored. Leave this blank to keep it."
                : "Stored privately in WordPress and never returned by the API.",
            }),
          profile.authentication &&
            profile.password_set &&
            h(Toggle, {
              label: "Remove the saved password",
              value: profile.clear_password || false,
              onChange: (v) => set("clear_password", v),
            }),
          h(
            "details",
            { className: "nf-a-smtp-advanced" },
            h("summary", null, "Sender and advanced settings"),
            h(
              "div",
              { className: "nf-a-smtp-fields" },
              h(Input, {
                label: "From email",
                type: "email",
                value: profile.from_email,
                placeholder: "forms@example.com",
                onChange: (v) => set("from_email", v),
              }),
              h(Input, {
                label: "From name",
                value: profile.from_name,
                placeholder: "Website team",
                onChange: (v) => set("from_name", v),
              }),
              h(Toggle, {
                label: "Force From email",
                value: profile.force_from_email,
                onChange: (v) => set("force_from_email", v),
                help: "Use the address above instead of a form or plugin sender.",
              }),
              h(Toggle, {
                label: "Force From name",
                value: profile.force_from_name,
                onChange: (v) => set("force_from_name", v),
              }),
              h(Toggle, {
                label: "Set return path to the From email",
                value: profile.return_path,
                onChange: (v) => set("return_path", v),
                help: "Delivery failure notices can return to this mailbox.",
              }),
              h(Toggle, {
                label: "Automatic TLS negotiation",
                value: profile.auto_tls,
                onChange: (v) => set("auto_tls", v),
              }),
            ),
          ),
          h(
            "div",
            { className: "nf-a-smtp-test" },
            h(Input, {
              label: "Send a test to",
              type: "email",
              value: recipient,
              onChange: setRecipient,
            }),
            h(
              Button,
              { onClick: onTest, disabled: testing },
              testing ? "Saving and testing…" : "Save and send test",
            ),
            testStatus && h("p", { role: "status" }, testStatus),
          ),
        ),
    );
  }
  function GlobalSettings({ forms, onError, onSaved }) {
    const [data, setData] = useState(null),
      [busy, setBusy] = useState(false),
      [smtpRecipient, setSmtpRecipient] = useState(""),
      [smtpTesting, setSmtpTesting] = useState(""),
      [smtpStatus, setSmtpStatus] = useState({});
    useEffect(() => {
      api("settings")
        .then((settings) => {
          setData(settings);
          setSmtpRecipient(settings.recipient || "");
        })
        .catch((e) => onError(e.message));
    }, []);
    if (!data)
      return h("div", { className: "nf-a-loading" }, "Loading settings…");
    const update = (k, v) => setData({ ...data, [k]: v });
    const saveSettings = async () => {
      const saved = await api("settings", "PUT", data);
      setData(saved);
      onSaved();
      return saved;
    };
    const testSmtp = async (profile) => {
      setSmtpTesting(profile);
      setSmtpStatus({ ...smtpStatus, [profile]: "" });
      onError("");
      try {
        await saveSettings();
        const result = await api("settings/smtp-test", "POST", {
          profile,
          recipient: smtpRecipient,
        });
        setSmtpStatus({ ...smtpStatus, [profile]: result.message });
      } catch (error) {
        onError(error.message);
      } finally {
        setSmtpTesting("");
      }
    };
    return h(
      "main",
      { className: "nf-a-main nf-a-settings-main" },
      h(
        "div",
        { className: "nf-a-heading" },
        h(
          "div",
          null,
          h("p", { className: "nf-a-eyebrow" }, "SETTINGS & CONNECTIONS"),
          h("h1", null, "Ready for your way of working."),
          h(
            "p",
            null,
            "Delivery defaults, spam protection and authenticated access for your apps.",
          ),
        ),
      ),
      h(
        "form",
        {
          onSubmit: async (e) => {
            e.preventDefault();
            setBusy(true);
            onError("");
            try {
              await saveSettings();
            } catch (error) {
              onError(error.message);
            } finally {
              setBusy(false);
            }
          },
        },
        h(
          "section",
          { className: "nf-a-setting-card" },
          h("h2", null, "Website contact form"),
          h(Input, {
            label: "Form used by the website’s existing contact block",
            value: data.contact_id,
            options: forms
              .filter((f) => f.status === "active")
              .map((f) => ({ value: f.id, label: f.name })),
            onChange: (v) => update("contact_id", Number(v)),
          }),
          h(Input, {
            label: "Default notification recipient",
            type: "email",
            value: data.recipient,
            onChange: (v) => update("recipient", v),
          }),
          h(Input, {
            label: "Messages allowed per visitor / ten minutes",
            type: "number",
            min: 1,
            max: 30,
            value: data.rate_limit,
            onChange: (v) => update("rate_limit", Number(v)),
          }),
        ),
        h(
          "section",
          { className: "nf-a-setting-card nf-a-smtp-settings" },
          h("p", { className: "nf-a-eyebrow" }, "EMAIL DELIVERY"),
          h("h2", null, "Choose how email leaves the website"),
          h(
            "p",
            null,
            "Use one server only for Feather Forms, another for the rest of WordPress, or let Feather Forms follow the website’s existing mail setup.",
          ),
          h(Input, {
            label: "Send Feather Forms email using",
            value: data.smtp_feather_mode,
            options: [
              {
                value: "wordpress",
                label: "WordPress default / another mail plugin",
              },
              { value: "form", label: "Feather Forms SMTP profile" },
              { value: "site", label: "Website SMTP profile" },
            ],
            onChange: (v) => update("smtp_feather_mode", v),
            help: "This applies to team notifications, visitor receipts and form email tests.",
          }),
          h(
            "div",
            { className: "nf-a-smtp-grid" },
            h(SmtpProfileCard, {
              title: "Feather Forms SMTP",
              description:
                "A private delivery route used only by Feather Forms when selected above.",
              profile: data.smtp_form,
              update: (v) => update("smtp_form", v),
              recipient: smtpRecipient,
              setRecipient: setSmtpRecipient,
              onTest: () => testSmtp("form"),
              testing: smtpTesting === "form",
              testStatus: smtpStatus.form,
            }),
            h(SmtpProfileCard, {
              title: "Website SMTP",
              description:
                "When enabled, ordinary WordPress email uses this route. Feather Forms may use it too.",
              profile: data.smtp_site,
              update: (v) => update("smtp_site", v),
              recipient: smtpRecipient,
              setRecipient: setSmtpRecipient,
              onTest: () => testSmtp("site"),
              testing: smtpTesting === "site",
              testStatus: smtpStatus.site,
            }),
          ),
          h(
            "p",
            { className: "nf-a-smtp-note" },
            "Use a provider-authorised From address and configure SPF, DKIM and DMARC with that provider. A successful test confirms server acceptance, not inbox placement.",
          ),
        ),
        h(
          "section",
          { className: "nf-a-setting-card" },
          h("h2", null, "reCAPTCHA v3"),
          h(
            Badge,
            { tone: data.secret_set ? "green" : "amber" },
            data.secret_set ? "Keys configured" : "Keys not configured",
          ),
          data.captcha_locked
            ? h(
                "p",
                null,
                "The website’s private server configuration supplies these keys. Production forms require hostname, action and score verification.",
              )
            : h(
                "div",
                null,
                h(Input, {
                  label: "Site key",
                  value: data.site_key,
                  onChange: (v) => update("site_key", v),
                }),
                h(Input, {
                  label: data.secret_set ? "Replace secret key" : "Secret key",
                  type: "password",
                  value: data.secret_key || "",
                  onChange: (v) => update("secret_key", v),
                  help: "Leave blank to keep the stored secret. It is never returned by the API.",
                }),
              ),
        ),
        h(
          "section",
          { className: "nf-a-setting-card" },
          h("h2", null, "HubSpot CRM"),
          h(
            Badge,
            { tone: data.hubspot_token_set ? "green" : "amber" },
            data.hubspot_token_set
              ? "Private app token configured"
              : "Not connected",
          ),
          h(
            "p",
            null,
            "Create a HubSpot private app with CRM contacts write access. The token stays in WordPress and is never returned by the API or included in form exports.",
          ),
          h(Input, {
            label: data.hubspot_token_set
              ? "Replace private app token"
              : "Private app access token",
            type: "password",
            value: data.hubspot_token || "",
            onChange: (v) => update("hubspot_token", v),
            help: data.hubspot_token_set
              ? "Leave blank to keep the stored token."
              : "Required scope: crm.objects.contacts.write.",
          }),
          data.hubspot_token_set &&
            h(Toggle, {
              label: "Remove the stored HubSpot token",
              value: data.hubspot_clear_token || false,
              onChange: (v) => update("hubspot_clear_token", v),
            }),
        ),
        h(
          "button",
          {
            type: "submit",
            className: "nf-a-button nf-a-primary",
            disabled: busy,
          },
          busy ? "Saving…" : "Save settings",
        ),
      ),
      h(
        "section",
        { className: "nf-a-setting-card" },
        h("h2", null, "Lead REST API"),
        h(
          "p",
          null,
          "Use a dedicated WordPress user with the Feather Form Leads Reader role. Select the forms it may access in its user profile, then create an Application Password for each app. No form access is granted to that role until forms are selected.",
        ),
        h(
          "ol",
          null,
          h("li", null, "Create the integration user in Users → Add New."),
          h(
            "li",
            null,
            "Select Feather Form Leads Reader, then save the allowed forms in its profile.",
          ),
          h(
            "li",
            null,
            "Create an Application Password in that profile and store it in your app’s secret manager.",
          ),
          h(
            "li",
            null,
            "Send HTTPS requests using Basic authentication: the username and Application Password.",
          ),
        ),
        h(
          "div",
          { className: "nf-a-api-examples" },
          h("code", null, "GET /wp-json/noesis-forms/v1/leads?limit=50"),
          h(
            "code",
            null,
            "GET /wp-json/noesis-forms/v1/leads/sync?cursor=0&limit=50",
          ),
          h("code", null, "GET /wp-json/noesis-forms/v1/leads/{id}"),
        ),
        h(
          "p",
          null,
          "Follow next_after_id for a full export. For ongoing sync, save next_cursor after processing each batch. The change feed includes deletion markers. Lead readers cannot edit forms, change enquiries or view internal team notes.",
        ),
        h(
          "a",
          { className: "nf-a-button", href: C.adminURL + "users.php" },
          "Open WordPress users",
        ),
      ),
      h(
        "section",
        { className: "nf-a-setting-card" },
        h("h2", null, "Data and privacy"),
        h(
          "p",
          null,
          "Form definitions, enquiries, individual answers, notes, private files and delivery records use dedicated database tables. Deactivating the plugin preserves them. WordPress’s Export Personal Data and Erase Personal Data tools include these enquiries.",
        ),
        h(
          "p",
          null,
          "The original enquiry posts are preserved as migration backups. New submissions are never saved as WordPress posts. Retention settings are controlled separately on each form.",
        ),
      ),
    );
  }
  wp.element.createRoot(root).render(h(App));
})();
