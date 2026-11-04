<?php
namespace Noesis\Forms;
defined("ABSPATH") || exit();

function register_embed(): void
{
    add_shortcode(
        "noesis_form",
        static fn($attributes) => render_form(absint($attributes["id"] ?? 0)),
    );
    wp_register_script(
        "noesis-forms-block",
        plugins_url("assets/block.min.js", FILE),
        [
            "wp-blocks",
            "wp-element",
            "wp-block-editor",
            "wp-components",
            "wp-api-fetch",
            "wp-server-side-render",
        ],
        asset_stamp("block.min.js"),
        true,
    );
    wp_add_inline_script(
        "noesis-forms-block",
        "window.NF_BLOCK=" .
            wp_json_encode(
                [
                    "logoURL" => wp_make_link_relative(
                        plugins_url("assets/feather-forms.svg", FILE),
                    ),
                ],
                JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT,
            ) .
            ";",
        "before",
    );
    register_block_type("noesis-forms/form", [
        "api_version" => 3,
        "title" => "Feather Forms",
        "category" => "widgets",
        "icon" => "feedback",
        "attributes" => ["formId" => ["type" => "integer", "default" => 0]],
        "editor_script" => "noesis-forms-block",
        "render_callback" => static fn($attributes) => render_form(
            (int) ($attributes["formId"] ?? 0),
        ),
    ]);
}
function contact_embed(): string
{
    $copy = function_exists("noesis_content") ? \noesis_content("contact") : [];
    // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Read-only view selection; changes and private data use separate capability and nonce checks.
    $interest = sanitize_key(wp_unslash($_GET["interest"] ?? ""));
    $product = $copy["productEnquiries"][$interest] ?? [];
    $prefill = [];
    if ($product) {
        $prefill = [
            "service" => $product["service"] ?? "",
            "message" => $product["message"] ?? "",
        ];
    }
    $context = $product
        ? '<div class="product-enquiry-context"><h2>' .
            esc_html($product["heading"] ?? "") .
            "</h2><p>" .
            esc_html($product["text"] ?? "") .
            "</p></div>"
        : "";
    return '<div id="enquiry-form" class="contact-form-wrap">' .
        $context .
        render_form((int) get_option("noesis_forms_contact_id"), $prefill) .
        "</div>";
}
function render_form(
    int $id,
    array $prefill = [],
    bool $preview = false,
): string {
    $form = get_form($id);
    if (!$form || (!$preview && !form_open($form))) {
        return $form && $form["status"] === "active"
            ? '<p class="nf-closed" role="status">' .
                    esc_html($form["settings"]["closed_message"]) .
                    "</p>"
            : "";
    }
    if (!defined("DONOTCACHEPAGE")) {
        // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedConstantFound -- Standard WordPress cache integration constant, not a plugin-defined API.
        define("DONOTCACHEPAGE", true);
    }
    if (!headers_sent()) {
        nocache_headers();
    }
    $framework = $form["settings"]["framework"] ?? "native";
    wp_enqueue_style(
        $framework === "native" ? "noesis-forms-native" : "noesis-forms-base",
        plugins_url(
            $framework === "native"
                ? "assets/forms.min.css"
                : "assets/forms-base.min.css",
            FILE,
        ),
        [],
        asset_stamp(
            $framework === "native" ? "forms.min.css" : "forms-base.min.css",
        ),
    );
    wp_enqueue_script(
        "noesis-forms",
        plugins_url("assets/forms.min.js", FILE),
        [],
        asset_stamp("forms.min.js"),
        ["strategy" => "defer", "in_footer" => true],
    );
    $instance = wp_unique_id("nf-" . $id . "-");
    $s = $form["settings"];
    $captcha = captcha_config();
    $config = [
        "restNonce" => is_user_logged_in() ? wp_create_nonce("wp_rest") : "",
        "preview" => $preview,
        "frameworkClasses" => framework_classes($framework),
        "conversions" => array_filter(
            $s,
            static fn($key) => str_starts_with($key, "conversion_"),
            ARRAY_FILTER_USE_KEY,
        ),
        "id" => $id,
        "schema" => $form["schema"],
        "settings" => array_intersect_key(
            $s,
            array_flip([
                "submit_label",
                "next_label",
                "back_label",
                "show_progress",
            ]),
        ),
        "endpoint" => wp_make_link_relative(
            rest_url("noesis-forms/v1/submit/" . $id),
        ),
        "tokenEndpoint" => wp_make_link_relative(
            rest_url("noesis-forms/v1/token/" . $id),
        ),
        "captcha" => [
            "required" => !$preview && $captcha["required"],
            "siteKey" => $captcha["site_key"],
        ],
    ];
    ob_start();
    ?>
    <div class="nf-wrap nf-framework-<?php echo esc_attr(
        $framework,
    ); ?>" style="--nf-accent:<?php echo esc_attr(
    $s["accent"],
); ?>;--nf-hover:<?php echo esc_attr($s["button_hover"]); ?>" data-nf-wrap>
      <script type="application/json" data-nf-config><?php echo wp_json_encode(
          $config,
          JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT,
      ); ?></script>
      <form class="nf-form nf-<?php echo esc_attr(
          $s["density"],
      ); ?>" data-nf-form method="post" enctype="multipart/form-data" action="<?php echo esc_url(
    wp_make_link_relative(admin_url("admin-post.php")),
); ?>">
        <input type="hidden" name="action" value="noesis_forms_submit"><input type="hidden" name="nf_form_id" value="<?php echo esc_attr(
            (string) $id,
        ); ?>"><input type="hidden" name="nf_nonce" value="<?php echo esc_attr(
    wp_create_nonce("nf_submit_" . $id),
); ?>"><input type="hidden" name="nf_started" value="<?php echo esc_attr(
    started_token($id),
); ?>"><input type="hidden" name="nf_request" value="<?php echo esc_attr(
    wp_generate_uuid4(),
); ?>"><input type="hidden" name="nf_source" value="<?php echo esc_attr(
    wp_parse_url(
        esc_url_raw(wp_unslash($_SERVER["REQUEST_URI"] ?? "/")),
        PHP_URL_PATH,
    ) ?:
    "/",
); ?>">
        <?php if (
            count($form["schema"]["pages"]) > 1 &&
            $s["show_progress"]
        ): ?><div class="nf-progress" data-nf-progress hidden><p><strong data-nf-step-label></strong><span data-nf-step-count></span></p><div class="nf-progress-track" role="progressbar" aria-label="Form progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span></span></div></div><?php endif; ?>
        <div class="nf-errors" data-nf-errors role="alert" tabindex="-1" hidden></div>
        <?php foreach ($form["schema"]["pages"] as $i => $page): ?>
          <fieldset class="nf-page" data-nf-page="<?php echo esc_attr(
              $page["id"],
          ); ?>">
            <legend class="nf-page-title"<?php echo count(
                $form["schema"]["pages"],
            ) === 1
                ? " hidden"
                : ""; ?>><?php echo esc_html($page["title"]); ?></legend>
            <?php if ($page["description"]) {
                echo '<p class="nf-page-description">' .
                    esc_html($page["description"]) .
                    "</p>";
            } ?>
            <div class="nf-grid"><?php foreach ($page["fields"] as $field) {
                $value = $prefill[$field["id"]] ?? $field["default"];
                if (
                    !isset($prefill[$field["id"]]) &&
                    $field["query_key"] &&
                    // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Optional public URL prefill, not a saved change. Submission has its own nonce and validation.
                    isset($_GET[$field["query_key"]])
                ) {
                    $query_value = sanitize_text_field(
                        // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Sanitized public URL prefill only; submission is independently authorized and validated.
                        wp_unslash($_GET[$field["query_key"]]),
                    );
                    $value = substr($query_value, 0, $field["max_length"]);
                }
                // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- render_field builds form HTML with context-escaped labels, attributes and values.
                echo render_field($field, $instance, $value, $framework);
            } ?></div>
          </fieldset>
        <?php endforeach; ?>
        <div class="nf-trap" aria-hidden="true"><label for="<?php echo esc_attr(
            $instance . "website",
        ); ?>">Leave this empty</label><input id="<?php echo esc_attr(
    $instance . "website",
); ?>" name="website_url" autocomplete="off" tabindex="-1"></div>
        <div class="nf-actions"><button type="button" class="nf-back" data-nf-back hidden><?php echo esc_html(
            $s["back_label"],
        ); ?></button><button type="button" class="nf-button" data-nf-next hidden><?php echo esc_html(
    $s["next_label"],
); ?><span aria-hidden="true"> →</span></button><button class="nf-button" type="submit" data-nf-submit><?php echo esc_html(
    $s["submit_label"],
); ?></button><span class="nf-status" role="status" aria-live="polite" data-nf-status></span></div>
        <?php if (
            $captcha["required"]
        ): ?><p class="nf-spam-note">Protected by reCAPTCHA. Google’s <a href="https://policies.google.com/privacy">Privacy Policy</a> and <a href="https://policies.google.com/terms">Terms of Service</a> apply.</p><noscript><p>Enable JavaScript to complete the spam check and send this form.</p></noscript><?php endif; ?>
      </form><div class="nf-success" data-nf-success role="status" tabindex="-1" hidden></div>
    </div>
    <?php return adapt_markup(ob_get_clean(), $framework);
}
function render_field(
    array $f,
    string $instance,
    string $value = "",
    string $framework = "native",
): string {
    $id = $instance . $f["id"];
    $name = "fields[" . $f["id"] . "]";
    $type = $f["type"];
    $label = esc_html($f["label"]);
    $required = $f["required"] ? " required" : "";
    $described = $id . "-help " . $id . "-error";
    if ($type === "hidden") {
        return '<div data-nf-field="' .
            esc_attr($f["id"]) .
            '" hidden><input type="hidden" name="' .
            esc_attr($name) .
            '" value="' .
            esc_attr($f["default"]) .
            '"></div>';
    }
    $content = "";
    if ($type === "heading") {
        $content = "<h3>" . $label . "</h3>";
    } elseif ($type === "paragraph") {
        $content = "<p>" . nl2br(esc_html($f["help"] ?: $f["label"])) . "</p>";
    } elseif ($type === "divider") {
        $content = "<hr>";
    } else {
        $mark = $f["required"]
            ? ' <span class="nf-required" aria-hidden="true">*</span>'
            : ' <span class="nf-optional">(optional)</span>';
        $group = in_array(
            $type,
            ["radio", "checkboxes", "rating", "repeater"],
            true,
        );
        if ($group) {
            $content .=
                '<fieldset class="nf-choices"><legend>' .
                $label .
                $mark .
                "</legend>";
        } elseif (!in_array($type, ["checkbox", "consent"], true)) {
            $content .=
                '<label for="' .
                esc_attr($id) .
                '">' .
                $label .
                $mark .
                "</label>";
        }
        $attrs =
            ' id="' .
            esc_attr($id) .
            '" name="' .
            esc_attr($name) .
            '" aria-describedby="' .
            esc_attr($described) .
            '"' .
            $required;
        if ($f["autocomplete"]) {
            $attrs .= ' autocomplete="' . esc_attr($f["autocomplete"]) . '"';
        }
        if ($f["placeholder"]) {
            $attrs .= ' placeholder="' . esc_attr($f["placeholder"]) . '"';
        }
        if ($type === "textarea") {
            $content .=
                "<textarea" .
                $attrs .
                ' rows="5" minlength="' .
                $f["min_length"] .
                '" maxlength="' .
                $f["max_length"] .
                '">' .
                esc_textarea($value) .
                "</textarea>";
        } elseif (in_array($type, ["select", "multiselect"], true)) {
            if ($type === "multiselect") {
                $attrs = str_replace(
                    'name="' . esc_attr($name) . '"',
                    'name="' . esc_attr($name) . '[]" multiple size="4"',
                    $attrs,
                );
            }
            $content .=
                ($framework === "bulma"
                    ? '<div class="select is-fullwidth">'
                    : ($framework === "elementor"
                        ? '<div class="elementor-select-wrapper">'
                        : "")) .
                "<select" .
                $attrs .
                ">" .
                ($type === "select"
                    ? '<option value="">Choose an option</option>'
                    : "");
            foreach ($f["options"] as $option) {
                $content .=
                    '<option value="' .
                    esc_attr($option["value"]) .
                    '"' .
                    selected($value, $option["value"], false) .
                    ">" .
                    esc_html($option["label"]) .
                    "</option>";
            }
            $content .=
                "</select>" .
                (in_array($framework, ["bulma", "elementor"], true)
                    ? "</div>"
                    : "");
        } elseif ($group && $type !== "repeater") {
            $options =
                $type === "rating"
                    ? array_map(
                        static fn($i) => [
                            "label" => (string) $i,
                            "value" => (string) $i,
                        ],
                        range(1, 5),
                    )
                    : $f["options"];
            $content .=
                '<div class="nf-choice-list' .
                ($type === "rating" ? " nf-rating" : "") .
                '">';
            foreach ($options as $i => $option) {
                $content .=
                    '<label class="nf-choice"><input type="' .
                    ($type === "checkboxes" ? "checkbox" : "radio") .
                    '" name="' .
                    esc_attr($name . ($type === "checkboxes" ? "[]" : "")) .
                    '" value="' .
                    esc_attr($option["value"]) .
                    '" aria-describedby="' .
                    esc_attr($described) .
                    '"' .
                    ($type !== "checkboxes" ? $required : "") .
                    checked($value, $option["value"], false) .
                    "><span>" .
                    esc_html($option["label"]) .
                    "</span></label>";
            }
            $content .= "</div></fieldset>";
        } elseif (in_array($type, ["checkbox", "consent"], true)) {
            $content .=
                '<label class="nf-choice nf-consent"><input type="checkbox"' .
                $attrs .
                ' value="yes"' .
                checked($value, "yes", false) .
                "><span>" .
                $label .
                $mark .
                ($f["link_url"]
                    ? ' <a href="' .
                        esc_url($f["link_url"]) .
                        '">' .
                        esc_html($f["link_label"] ?: "Read more") .
                        "</a>"
                    : "") .
                "</span></label>";
        } elseif ($type === "file") {
            $content .=
                '<input type="file" id="' .
                esc_attr($id) .
                '" name="uploads[' .
                esc_attr($f["id"]) .
                '][]" accept="' .
                esc_attr(
                    implode(
                        ",",
                        array_map(
                            static fn($ext) => "." . $ext,
                            $f["extensions"],
                        ),
                    ),
                ) .
                '"' .
                ($f["max_files"] > 1 ? " multiple" : "") .
                $required .
                ' aria-describedby="' .
                esc_attr($described) .
                '"><span class="nf-file-hint">' .
                esc_html(
                    strtoupper(implode(", ", $f["extensions"])) .
                        " · Up to " .
                        $f["max_mb"] .
                        " MB per file · " .
                        $f["max_files"] .
                        " file" .
                        ($f["max_files"] === 1 ? "" : "s"),
                ) .
                "</span>";
        } elseif ($type === "repeater") {
            $content .=
                '<div class="nf-repeater" data-nf-repeater="' .
                esc_attr($f["id"]) .
                '"><div data-nf-rows></div><button type="button" class="nf-add-row" data-nf-add>Add a row</button><noscript><p>Enable JavaScript to add rows.</p></noscript></div></fieldset>';
        } else {
            if ($type === "calculation") {
                $attrs .= " readonly";
            }
            if (in_array($type, ["number", "range"], true)) {
                if ($f["min"] !== null) {
                    $attrs .= ' min="' . esc_attr($f["min"]) . '"';
                }
                if ($f["max"] !== null) {
                    $attrs .= ' max="' . esc_attr($f["max"]) . '"';
                }
                $attrs .= ' step="' . esc_attr($f["step"]) . '"';
            }
            $content .=
                '<input type="' .
                esc_attr($type === "calculation" ? "text" : $type) .
                '"' .
                $attrs .
                ' value="' .
                esc_attr($value) .
                '"' .
                (!in_array(
                    $type,
                    ["number", "range", "date", "time", "datetime-local"],
                    true,
                )
                    ? ' minlength="' .
                        $f["min_length"] .
                        '" maxlength="' .
                        $f["max_length"] .
                        '"'
                    : "") .
                ">";
            if ($type === "range") {
                $content .=
                    '<output class="nf-range-value" for="' .
                    esc_attr($id) .
                    '"></output>';
            }
        }
        $content .=
            '<span class="nf-help" id="' .
            esc_attr($id . "-help") .
            '">' .
            esc_html($f["help"]) .
            '</span><span class="nf-field-error" id="' .
            esc_attr($id . "-error") .
            '" data-nf-field-error></span>';
    }
    return '<div class="nf-field nf-field-' .
        esc_attr($type) .
        " nf-width-" .
        esc_attr($f["width"]) .
        '" data-nf-field="' .
        esc_attr($f["id"]) .
        '">' .
        $content .
        "</div>";
}
