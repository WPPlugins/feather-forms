(() => {
  const h = wp.element.createElement,
    { useState, useEffect } = wp.element;
  wp.blocks.registerBlockType("noesis-forms/form", {
    title: "Feather Forms",
    icon: h("img", { src: window.NF_BLOCK.logoURL, width: 24, height: 24, alt: "" }),
    category: "widgets",
    attributes: { formId: { type: "integer", default: 0 } },
    edit({ attributes, setAttributes }) {
      const [forms, setForms] = useState([]);
      useEffect(() => {
        wp.apiFetch({ path: "/noesis-forms/v1/embed-forms" })
          .then(setForms)
          .catch(() => setForms([]));
      }, []);
      return h(
        "div",
        wp.blockEditor.useBlockProps(),
        h(wp.components.SelectControl, {
          label: "Choose a form",
          value: attributes.formId,
          options: [
            { label: "Select a form", value: 0 },
            ...forms.map((f) => ({ label: f.name, value: Number(f.id) })),
          ],
          onChange: (value) => setAttributes({ formId: Number(value) }),
        }),
        attributes.formId
          ? h(wp.serverSideRender, { block: "noesis-forms/form", attributes })
          : h(
              "p",
              null,
              "Create and activate a form in Feather Forms, then select it here.",
            ),
      );
    },
    save() {
      return null;
    },
  });
})();
