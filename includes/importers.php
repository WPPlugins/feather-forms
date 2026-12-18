<?php
namespace Noesis\Forms;
defined("ABSPATH") || exit();

/**
 * Migration adapters deliberately read through each source plugin's public API
 * where one exists. Source records are never updated or deleted.
 */
function migration_adapters(): array
{
    return apply_filters("noesis_forms_migration_adapters", [
        "contact-form-7" => [
            "label" => "Contact Form 7",
            "available" => static fn() => post_type_exists("wpcf7_contact_form") || class_exists("WPCF7_ContactForm"),
            "forms" => __NAMESPACE__ . "\\cf7_forms",
            "inspect" => __NAMESPACE__ . "\\cf7_inspect",
            "entries" => __NAMESPACE__ . "\\cf7_entries",
        ],
        "gravity-forms" => [
            "label" => "Gravity Forms",
            "available" => static fn() => class_exists("GFAPI"),
            "forms" => __NAMESPACE__ . "\\gravity_forms",
            "inspect" => __NAMESPACE__ . "\\gravity_inspect",
            "entries" => __NAMESPACE__ . "\\gravity_entries",
        ],
        "wpforms" => [
            "label" => "WPForms",
            "available" => static fn() => post_type_exists("wpforms") || function_exists("wpforms"),
            "forms" => __NAMESPACE__ . "\\wpforms_forms",
            "inspect" => __NAMESPACE__ . "\\wpforms_inspect",
            "entries" => __NAMESPACE__ . "\\wpforms_entries",
        ],
        "fluent-forms" => [
            "label" => "Fluent Forms",
            "available" => static fn() => migration_table_exists($GLOBALS["wpdb"]->prefix . "fluentform_forms"),
            "forms" => __NAMESPACE__ . "\\fluent_forms",
            "inspect" => __NAMESPACE__ . "\\fluent_inspect",
            "entries" => __NAMESPACE__ . "\\fluent_entries",
        ],
    ]);
}

function migration_adapter(string $key): ?array
{
    $adapters = migration_adapters();
    $adapter = $adapters[$key] ?? null;
    return $adapter && is_callable($adapter["available"]) && $adapter["available"]() ? $adapter : null;
}

function migration_table_exists(string $table): bool
{
    global $wpdb;
    return $wpdb->get_var($wpdb->prepare("SHOW TABLES LIKE %s", $wpdb->esc_like($table))) === $table;
}

function source_value($item, string $key, $default = null)
{
    if (is_array($item)) return $item[$key] ?? $default;
    if (is_object($item)) return $item->{$key} ?? $default;
    return $default;
}

function migration_label(string $key): string
{
    $label = trim(preg_replace('/[_\-]+/', ' ', $key));
    return $label === "" ? "Field" : ucwords($label);
}

function migration_role(string $key, string $type): string
{
    $key = strtolower($key);
    if ($type === "email" || preg_match('/(?:^|[_-])e-?mail(?:$|[_-])/', $key)) return "email";
    if (preg_match('/(?:^|[_-])(?:full[-_ ]?)?name(?:$|[_-])|your-name/', $key)) return "name";
    if (preg_match('/company|organisation|organization|business/', $key)) return "company";
    if (preg_match('/subject|service|interest|topic/', $key)) return "subject";
    return "";
}

function normalized_field(
    string $key,
    string $source_type,
    string $type,
    string $label,
    bool $required = false,
    array $options = [],
    string $placeholder = "",
    string $help = "",
    int $page = 0,
    array $entry_keys = [],
    string $warning = ""
): array {
    $supported = isset(field_types()[$type]);
    if (!$supported) {
        $warning = $warning ?: "This field will be imported as long text because Feather Forms has no direct equivalent.";
        $type = "textarea";
    }
    if ($type === "file") {
        $type = "url";
        $warning = "Stored upload references will be retained as text links; source files are not copied automatically.";
    }
    return [
        "source_key" => (string) $key,
        "entry_keys" => $entry_keys ?: [(string) $key],
        "source_type" => $source_type,
        "type" => $type,
        "label" => sanitize_text_field($label ?: migration_label($key)),
        "required" => $required,
        "options" => array_values($options),
        "placeholder" => sanitize_text_field($placeholder),
        "help" => sanitize_textarea_field($help),
        "role" => migration_role($key . "-" . $label, $type),
        "page" => max(0, $page),
        "warning" => $warning,
    ];
}

function cf7_forms(): array
{
    return array_map(static fn($post) => [
        "id" => (string) $post->ID,
        "name" => $post->post_title ?: "Contact Form 7 #" . $post->ID,
    ], get_posts([
        "post_type" => "wpcf7_contact_form",
        "post_status" => ["publish", "draft", "private"],
        "numberposts" => -1,
        "orderby" => "title",
        "order" => "ASC",
    ]));
}

function cf7_tag_parts(string $markup): array
{
    preg_match_all('/"[^"]*"|\'[^\']*\'|\S+/', trim($markup), $matches);
    return array_map(static fn($value) => trim($value, " \t\n\r\0\x0B\"'"), $matches[0] ?? []);
}

function cf7_inspect($source_id): array
{
    $post = get_post(absint($source_id));
    if (!$post || $post->post_type !== "wpcf7_contact_form") return [];
    $markup = (string) get_post_meta($post->ID, "_form", true);
    if (class_exists("WPCF7_ContactForm")) {
        $object = \WPCF7_ContactForm::get_instance($post->ID);
        if ($object) $markup = (string) $object->prop("form");
    }
    $labels = [];
    if (preg_match_all('~<label[^>]*>\s*([^<\[]+).*?\[[a-z][a-z0-9_-]*\*?\s+([a-z0-9_-]+)~is', $markup, $matches, PREG_SET_ORDER)) {
        foreach ($matches as $match) $labels[$match[2]] = trim(wp_strip_all_tags($match[1]));
    }
    $fields = [];
    $submit = "Send enquiry";
    preg_match_all('~\[(?<type>[a-z][a-z0-9_-]*)(?<required>\*)?(?:\s+(?<name>[a-z0-9_-]+))?(?<rest>[^\]]*)\]~i', $markup, $tags, PREG_SET_ORDER);
    $type_map = [
        "text"=>"text", "email"=>"email", "tel"=>"tel", "url"=>"url", "textarea"=>"textarea",
        "number"=>"number", "date"=>"date", "select"=>"select", "checkbox"=>"checkboxes",
        "radio"=>"radio", "acceptance"=>"consent", "file"=>"file", "hidden"=>"hidden",
        "range"=>"range", "quiz"=>"text",
    ];
    foreach ($tags as $tag) {
        $source_type = strtolower($tag["type"]);
        $parts = cf7_tag_parts($tag["rest"] ?? "");
        if ($source_type === "submit") {
            $submit = sanitize_text_field($parts[0] ?? $submit);
            continue;
        }
        $key = sanitize_key($tag["name"] ?? "");
        if (!$key || in_array($source_type, ["response", "captchar", "captchac"], true)) continue;
        $known_options = ["placeholder", "first_as_label", "label_first", "use_label_element", "exclusive", "free_text", "readonly"];
        $values = array_values(array_filter($parts, static function ($part) use ($known_options) {
            if (in_array($part, $known_options, true)) return false;
            return !preg_match('/^(?:id|class|default|autocomplete|min|max|step|filetypes|limit):/i', $part);
        }));
        $options = in_array($source_type, ["select", "checkbox", "radio"], true)
            ? array_map(static fn($value) => ["label"=>$value, "value"=>$value], $values)
            : [];
        $warning = $source_type === "quiz" ? "The question is imported as a normal text field; the Contact Form 7 quiz answer is not copied." : "";
        $fields[] = normalized_field(
            $key,
            $source_type,
            $type_map[$source_type] ?? "textarea",
            $labels[$key] ?? migration_label($key),
            ($tag["required"] ?? "") === "*",
            $options,
            in_array("placeholder", $parts, true) ? ($values[0] ?? "") : "",
            "",
            0,
            [$key],
            $warning,
        );
    }
    $mail = (array) get_post_meta($post->ID, "_mail", true);
    $recipient_candidates = preg_split('/[,;\s]+/', (string) ($mail["recipient"] ?? ""));
    $recipients = implode(", ", array_values(array_filter(array_map("sanitize_email", $recipient_candidates), "is_email")));
    $stores = [];
    $flamingo = cf7_flamingo_count($post->ID);
    if ($flamingo) $stores[] = ["key"=>"flamingo", "label"=>"Flamingo", "count"=>$flamingo];
    $cfdb7 = cf7_cfdb7_count($post->ID);
    if ($cfdb7) $stores[] = ["key"=>"cfdb7", "label"=>"Contact Form CFDB7", "count"=>$cfdb7];
    $warnings = array_values(array_filter(array_column($fields, "warning")));
    if (!$stores) $warnings[] = "Contact Form 7 does not store enquiries itself. No Flamingo or CFDB7 submissions were found, so only the form can be imported.";
    if (count($stores) > 1) $warnings[] = "More than one enquiry store was found. Choose one to avoid importing duplicate copies of the same submissions.";
    return [
        "id"=>(string) $post->ID, "name"=>$post->post_title ?: "Contact Form 7 #".$post->ID,
        "fields"=>$fields, "pages"=>[["title"=>$post->post_title ?: "Contact form"]],
        "settings"=>[
            "submit_label"=>$submit,
            "recipients"=>$recipients,
            "email_subject"=>preg_replace_callback('/\[([a-z0-9_-]+)\]/i', static fn($match)=>'{field:'.sanitize_key($match[1]).'}', (string) ($mail["subject"] ?? "New enquiry: {form_name}")),
        ],
        "stores"=>$stores, "entry_count"=>$stores ? (int) $stores[0]["count"] : 0,
        "warnings"=>array_values(array_unique($warnings)),
    ];
}

function cf7_flamingo_query(int $form_id, int $offset, int $limit): \WP_Query
{
    $flamingo = (array) get_post_meta($form_id, "_flamingo", true);
    $tax = [];
    if (!empty($flamingo["channel"])) {
        $tax[] = ["taxonomy"=>"flamingo_inbound_channel", "field"=>"term_id", "terms"=>[(int) $flamingo["channel"]]];
    } else {
        $form = get_post($form_id);
        if ($form) $tax[] = ["taxonomy"=>"flamingo_inbound_channel", "field"=>"slug", "terms"=>[$form->post_name]];
    }
    return new \WP_Query([
        "post_type"=>"flamingo_inbound", "post_status"=>["publish", "flamingo-spam", "trash"],
        "posts_per_page"=>$limit, "offset"=>$offset, "orderby"=>"ID", "order"=>"ASC",
        "fields"=>"ids",
        // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query -- Flamingo stores the source-form relationship in its indexed channel taxonomy; this is the supported way to scope historical messages.
        "tax_query"=>$tax,
    ]);
}

function cf7_flamingo_count(int $form_id): int
{
    if (!post_type_exists("flamingo_inbound")) return 0;
    return (int) cf7_flamingo_query($form_id, 0, 1)->found_posts;
}

function cf7_cfdb7_count(int $form_id): int
{
    global $wpdb;
    $table = $wpdb->prefix . "db7_forms";
    if (!migration_table_exists($table)) return 0;
    return (int) $wpdb->get_var($wpdb->prepare("SELECT COUNT(*) FROM %i WHERE form_post_id=%d", $table, $form_id));
}

function cf7_entries($source_id, int $offset, int $limit, string $store = ""): array
{
    global $wpdb;
    $form_id = absint($source_id);
    $store = $store ?: (cf7_flamingo_count($form_id) ? "flamingo" : "cfdb7");
    $rows = [];
    if ($store === "flamingo") {
        $query = cf7_flamingo_query($form_id, $offset, $limit);
        foreach ($query->posts as $id) {
            $post = get_post($id);
            $values = (array) get_post_meta($id, "_fields", true);
            foreach (array_keys($values) as $key) {
                $meta_key = sanitize_key("_field_" . $key);
                if (metadata_exists("post", $id, $meta_key)) $values[$key] = get_post_meta($id, $meta_key, true);
            }
            $meta = (array) get_post_meta($id, "_meta", true);
            $rows[] = [
                "id"=>(string) $id, "values"=>$values,
                "created_at"=>$post->post_date_gmt !== "0000-00-00 00:00:00" ? $post->post_date_gmt : get_gmt_from_date($post->post_date),
                "status"=>$post->post_status === "flamingo-spam" ? "spam" : ($post->post_status === "trash" ? "trash" : "new"),
                "starred"=>false, "source_path"=>wp_make_link_relative((string) ($meta["url"] ?? "")),
            ];
        }
        return ["entries"=>$rows, "total"=>(int) $query->found_posts];
    }
    $table = $wpdb->prefix . "db7_forms";
    if (!migration_table_exists($table)) return ["entries"=>[], "total"=>0];
    $total = cf7_cfdb7_count($form_id);
    $data = $wpdb->get_results($wpdb->prepare("SELECT form_id,form_value,form_date FROM %i WHERE form_post_id=%d ORDER BY form_id ASC LIMIT %d OFFSET %d", $table, $form_id, $limit, $offset), ARRAY_A);
    foreach ($data as $row) {
        $values = is_serialized($row["form_value"]) ? @unserialize($row["form_value"], ["allowed_classes"=>false]) : [];
        if (!is_array($values)) $values = [];
        $status = ($values["cfdb7_status"] ?? "") === "read" ? "read" : "new";
        unset($values["cfdb7_status"]);
        $rows[] = ["id"=>(string) $row["form_id"], "values"=>$values, "created_at"=>get_gmt_from_date($row["form_date"]), "status"=>$status, "starred"=>false, "source_path"=>""];
    }
    return ["entries"=>$rows, "total"=>$total];
}

function gravity_forms(): array
{
    if (!class_exists("GFAPI")) return [];
    $forms = array_merge(
        (array) \GFAPI::get_forms(true, false),
        (array) \GFAPI::get_forms(false, false),
    );
    usort($forms, static fn($a, $b) => strcasecmp((string) ($a["title"] ?? ""), (string) ($b["title"] ?? "")));
    return array_map(static fn($form) => ["id"=>(string) $form["id"], "name"=>(string) $form["title"]], $forms);
}

function gravity_field_options($field): array
{
    $options = [];
    foreach ((array) source_value($field, "choices", []) as $choice) {
        $label = (string) source_value($choice, "text", source_value($choice, "value", ""));
        $value = (string) source_value($choice, "value", $label);
        if ($label !== "" && $value !== "") $options[] = ["label"=>$label, "value"=>$value];
    }
    return $options;
}

function gravity_inspect($source_id): array
{
    if (!class_exists("GFAPI") || !($form = \GFAPI::get_form(absint($source_id)))) return [];
    $map = ["text"=>"text", "textarea"=>"textarea", "email"=>"email", "phone"=>"tel", "website"=>"url", "number"=>"number", "date"=>"date", "time"=>"time", "select"=>"select", "multiselect"=>"multiselect", "radio"=>"radio", "checkbox"=>"checkboxes", "consent"=>"consent", "fileupload"=>"file", "slider"=>"range", "hidden"=>"hidden", "html"=>"paragraph", "section"=>"heading"];
    $fields = []; $page = 0; $pages = [["title"=>$form["title"]]];
    foreach ((array) ($form["fields"] ?? []) as $field) {
        $source_type = (string) source_value($field, "type", "text");
        if ($source_type === "page") { $page++; $pages[$page] = ["title"=>"Page ".($page+1)]; continue; }
        if (in_array($source_type, ["captcha"], true)) continue;
        $id = (string) source_value($field, "id", "");
        if ($id === "") continue;
        $label = (string) source_value($field, "label", migration_label($id));
        $raw_inputs = source_value($field, "inputs", []);
        $inputs = is_array($raw_inputs) ? $raw_inputs : [];
        if ($inputs && !in_array($source_type, ["checkbox", "email"], true)) {
            foreach ($inputs as $input) {
                $input_id = (string) source_value($input, "id", "");
                if ($input_id === "") continue;
                $input_label = trim($label . " — " . (string) source_value($input, "label", migration_label($input_id)));
                $fields[] = normalized_field($input_id, $source_type, "text", $input_label, (bool) source_value($field, "isRequired", false), [], "", (string) source_value($field, "description", ""), $page);
            }
            continue;
        }
        $entry_keys = $source_type === "checkbox" && $inputs ? array_map(static fn($input)=>(string) source_value($input, "id", ""), $inputs) : [$id];
        $fields[] = normalized_field($id, $source_type, $map[$source_type] ?? "textarea", $label, (bool) source_value($field, "isRequired", false), gravity_field_options($field), (string) source_value($field, "placeholder", ""), (string) source_value($field, "description", ""), $page, $entry_keys);
    }
    $count = (int) \GFAPI::count_entries(absint($source_id));
    return ["id"=>(string) $form["id"], "name"=>(string) $form["title"], "fields"=>$fields, "pages"=>$pages, "settings"=>["submit_label"=>(string) ($form["button"]["text"] ?? "Submit")], "stores"=>$count ? [["key"=>"gravity", "label"=>"Gravity Forms entries", "count"=>$count]] : [], "entry_count"=>$count, "warnings"=>array_values(array_unique(array_filter(array_column($fields, "warning"))))];
}

function gravity_entries($source_id, int $offset, int $limit, string $store = ""): array
{
    $total = 0;
    $entries = \GFAPI::get_entries(absint($source_id), [], ["key"=>"id", "direction"=>"ASC"], ["offset"=>$offset, "page_size"=>$limit], $total);
    if (is_wp_error($entries)) return ["entries"=>[], "total"=>0, "error"=>$entries->get_error_message()];
    $rows = [];
    foreach ($entries as $entry) {
        $values = [];
        foreach ($entry as $key=>$value) if (is_numeric((string) $key)) $values[(string) $key] = $value;
        $status = ($entry["status"] ?? "active") === "spam" ? "spam" : (($entry["status"] ?? "active") === "trash" ? "trash" : (!empty($entry["is_read"]) ? "read" : "new"));
        $rows[] = ["id"=>(string) $entry["id"], "values"=>$values, "created_at"=>(string) ($entry["date_created"] ?? now()), "status"=>$status, "starred"=>!empty($entry["is_starred"]), "source_path"=>wp_make_link_relative((string) ($entry["source_url"] ?? ""))];
    }
    return ["entries"=>$rows, "total"=>(int) $total];
}

function wpforms_forms(): array
{
    return array_map(static fn($post)=>["id"=>(string) $post->ID, "name"=>$post->post_title ?: "WPForms #".$post->ID], get_posts(["post_type"=>"wpforms", "post_status"=>["publish", "draft"], "numberposts"=>-1, "orderby"=>"title", "order"=>"ASC"]));
}

function wpforms_entry_handler()
{
    if (!function_exists("wpforms")) return null;
    $app = wpforms();
    if (is_object($app->entry ?? null)) return $app->entry;
    if (is_object($app) && method_exists($app, "obj")) {
        $handler = $app->obj("entry");
        if (is_object($handler)) return $handler;
    }
    return null;
}

function wpforms_inspect($source_id): array
{
    $post = get_post(absint($source_id));
    if (!$post || $post->post_type !== "wpforms") return [];
    $data = json_decode($post->post_content, true) ?: [];
    $map = ["text"=>"text", "textarea"=>"textarea", "email"=>"email", "phone"=>"tel", "url"=>"url", "number"=>"number", "date-time"=>"datetime-local", "dropdown"=>"select", "payment-select"=>"select", "checkbox"=>"checkboxes", "radio"=>"radio", "gdpr-checkbox"=>"consent", "file-upload"=>"file", "rating"=>"rating", "hidden"=>"hidden", "html"=>"paragraph", "divider"=>"heading"];
    $fields = []; $page = 0; $pages = [["title"=>$post->post_title]];
    foreach ((array) ($data["fields"] ?? []) as $field) {
        $type = (string) ($field["type"] ?? "text");
        if ($type === "pagebreak") { $page++; $pages[$page] = ["title"=>sanitize_text_field($field["label"] ?? "Page ".($page+1))]; continue; }
        if (in_array($type, ["captcha"], true)) continue;
        $id = (string) ($field["id"] ?? ""); if ($id === "") continue;
        $options = [];
        foreach ((array) ($field["choices"] ?? []) as $choice) {
            $label = (string) ($choice["label"] ?? $choice["value"] ?? "");
            $value = (string) ($choice["value"] ?? $label);
            if ($label !== "") $options[] = ["label"=>$label,"value"=>$value];
        }
        $fields[] = normalized_field($id, $type, $map[$type] ?? "textarea", (string) ($field["label"] ?? migration_label($id)), !empty($field["required"]), $options, (string) ($field["placeholder"] ?? ""), (string) ($field["description"] ?? ""), $page);
    }
    $count = 0;
    $entry_handler = wpforms_entry_handler();
    if ($entry_handler && method_exists($entry_handler, "get_entries")) $count = (int) $entry_handler->get_entries(["form_id"=>$post->ID], true);
    $warnings = array_values(array_unique(array_filter(array_column($fields, "warning"))));
    if (!$entry_handler) $warnings[] = "This WPForms edition does not provide local entry storage. The form can be imported; historical enquiries require WPForms Pro with its entries available locally.";
    return ["id"=>(string) $post->ID, "name"=>$post->post_title, "fields"=>$fields, "pages"=>$pages, "settings"=>["submit_label"=>(string) ($data["settings"]["submit_text"] ?? "Submit")], "stores"=>$count ? [["key"=>"wpforms", "label"=>"WPForms entries", "count"=>$count]] : [], "entry_count"=>$count, "warnings"=>$warnings];
}

function wpforms_entries($source_id, int $offset, int $limit, string $store = ""): array
{
    $entry_handler = wpforms_entry_handler();
    if (!$entry_handler || !method_exists($entry_handler, "get_entries")) return ["entries"=>[],"total"=>0];
    $args = ["form_id"=>absint($source_id), "number"=>$limit, "offset"=>$offset, "orderby"=>"entry_id", "order"=>"ASC"];
    $total = (int) $entry_handler->get_entries(["form_id"=>absint($source_id)], true);
    $entries = $entry_handler->get_entries($args);
    $rows = [];
    foreach ((array) $entries as $entry) {
        $entry = (array) $entry;
        $decoded = json_decode((string) ($entry["fields"] ?? ""), true) ?: [];
        $values = [];
        foreach ($decoded as $key=>$field) $values[(string) ($field["id"] ?? $key)] = $field["value_raw"] ?? $field["value"] ?? "";
        $status = !empty($entry["viewed"]) ? "read" : "new";
        if (($entry["status"] ?? "") === "spam") $status = "spam";
        if (($entry["status"] ?? "") === "trash") $status = "trash";
        $created = (string) ($entry["date"] ?? $entry["date_created"] ?? now());
        $rows[] = ["id"=>(string) ($entry["entry_id"] ?? $entry["id"] ?? ""), "values"=>$values, "created_at"=>get_gmt_from_date($created), "status"=>$status, "starred"=>!empty($entry["starred"]), "source_path"=>wp_make_link_relative((string) ($entry["referer"] ?? ""))];
    }
    return ["entries"=>$rows, "total"=>$total];
}

function fluent_forms(): array
{
    global $wpdb;
    $table = $wpdb->prefix . "fluentform_forms";
    if (!migration_table_exists($table)) return [];
    return array_map(static fn($row)=>["id"=>(string) $row["id"], "name"=>(string) $row["title"]], $wpdb->get_results($wpdb->prepare("SELECT id,title FROM %i ORDER BY title,id", $table), ARRAY_A) ?: []);
}

function fluent_collect_fields(array $nodes, array &$fields, int &$page, array &$pages, int &$content_index): void
{
    $map = [
        "input_text"=>"text", "input_email"=>"email", "textarea"=>"textarea", "phone"=>"tel",
        "input_url"=>"url", "input_number"=>"number", "input_date"=>"date", "input_time"=>"time",
        "select"=>"select", "select_country"=>"select", "multi_select"=>"multiselect",
        "input_radio"=>"radio", "input_checkbox"=>"checkboxes", "terms_and_condition"=>"consent",
        "gdpr_agreement"=>"consent", "file_upload"=>"file", "input_file"=>"file", "input_image"=>"file",
        "rangeslider"=>"range", "ratings"=>"rating", "input_hidden"=>"hidden", "custom_html"=>"paragraph",
        "section_break"=>"heading", "payment_item"=>"number", "item_quantity"=>"number",
    ];
    foreach ($nodes as $node) {
        if (!is_array($node)) continue;
        $element = (string) ($node["element"] ?? "input_text");
        if ($element === "container") {
            foreach ((array) ($node["columns"] ?? []) as $column) fluent_collect_fields((array) ($column["fields"] ?? []), $fields, $page, $pages, $content_index);
            continue;
        }
        if (in_array($element, ["form_step", "step_start", "form_step_start"], true)) {
            $page++;
            $pages[$page] = ["title"=>sanitize_text_field($node["settings"]["title"] ?? "Page ".($page+1))];
            continue;
        }
        if (in_array($element, ["button", "custom_submit_button", "recaptcha", "hcaptcha", "turnstile"], true)) continue;
        if (!empty($node["fields"]) && is_array($node["fields"])) {
            fluent_collect_fields(array_values($node["fields"]), $fields, $page, $pages, $content_index);
            continue;
        }
        $settings = (array) ($node["settings"] ?? []);
        $attributes = (array) ($node["attributes"] ?? []);
        $key = sanitize_key((string) ($attributes["name"] ?? ""));
        if (!$key && in_array($element, ["custom_html", "section_break"], true)) $key = "content_" . ++$content_index;
        if (!$key) continue;
        $label = (string) ($settings["label"] ?? $settings["admin_field_label"] ?? migration_label($key));
        if ($element === "custom_html" && empty($settings["label"])) $label = wp_strip_all_tags((string) ($settings["html_codes"] ?? "Information"));
        $required = !empty($settings["validation_rules"]["required"]["value"]);
        $options = [];
        $raw_options = (array) ($settings["advanced_options"] ?? $node["options"] ?? []);
        foreach ($raw_options as $option_key=>$option) {
            if (is_array($option)) {
                $option_label = (string) ($option["label"] ?? $option["value"] ?? "");
                $option_value = (string) ($option["value"] ?? $option_label);
            } else {
                $option_label = (string) $option;
                $option_value = is_string($option_key) ? $option_key : $option_label;
            }
            if ($option_label !== "") $options[] = ["label"=>$option_label, "value"=>$option_value];
        }
        $warning = in_array($element, ["signature", "checkable_grid", "net_promoter_score"], true) ? "This specialised Fluent Forms field is imported as long text." : "";
        $fields[] = normalized_field($key, $element, $map[$element] ?? "textarea", $label, $required, $options, (string) ($attributes["placeholder"] ?? $settings["placeholder"] ?? ""), (string) ($settings["help_message"] ?? ""), $page, [$key], $warning);
    }
}

function fluent_inspect($source_id): array
{
    global $wpdb;
    $forms_table = $wpdb->prefix . "fluentform_forms";
    $entries_table = $wpdb->prefix . "fluentform_submissions";
    if (!migration_table_exists($forms_table)) return [];
    $row = $wpdb->get_row($wpdb->prepare("SELECT id,title,form_fields FROM %i WHERE id=%d", $forms_table, absint($source_id)), ARRAY_A);
    if (!$row) return [];
    $definition = json_decode((string) $row["form_fields"], true) ?: [];
    $fields = []; $page = 0; $pages = [["title"=>$row["title"]]]; $content_index = 0;
    fluent_collect_fields((array) ($definition["fields"] ?? []), $fields, $page, $pages, $content_index);
    $submit = (string) ($definition["submitButton"]["settings"]["button_ui"]["text"] ?? "Submit");
    $count = migration_table_exists($entries_table) ? (int) $wpdb->get_var($wpdb->prepare("SELECT COUNT(*) FROM %i WHERE form_id=%d", $entries_table, absint($source_id))) : 0;
    return [
        "id"=>(string) $row["id"], "name"=>(string) $row["title"], "fields"=>$fields, "pages"=>$pages,
        "settings"=>["submit_label"=>$submit],
        "stores"=>$count ? [["key"=>"fluent", "label"=>"Fluent Forms submissions", "count"=>$count]] : [],
        "entry_count"=>$count, "warnings"=>array_values(array_unique(array_filter(array_column($fields, "warning")))),
    ];
}

function fluent_entries($source_id, int $offset, int $limit, string $store = ""): array
{
    global $wpdb;
    $table = $wpdb->prefix . "fluentform_submissions";
    if (!migration_table_exists($table)) return ["entries"=>[],"total"=>0];
    $form_id = absint($source_id);
    $total = (int) $wpdb->get_var($wpdb->prepare("SELECT COUNT(*) FROM %i WHERE form_id=%d", $table, $form_id));
    $data = $wpdb->get_results($wpdb->prepare("SELECT id,response,source_url,status,is_favourite,created_at FROM %i WHERE form_id=%d ORDER BY id ASC LIMIT %d OFFSET %d", $table, $form_id, $limit, $offset), ARRAY_A) ?: [];
    $rows = [];
    foreach ($data as $row) {
        $values = json_decode((string) $row["response"], true) ?: [];
        $source_status = (string) $row["status"];
        $status = $source_status === "read" ? "read" : ($source_status === "trashed" ? "trash" : (in_array($source_status, ["spam","declined"], true) ? "spam" : "new"));
        $rows[] = [
            "id"=>(string) $row["id"], "values"=>$values,
            "created_at"=>get_gmt_from_date((string) $row["created_at"]), "status"=>$status,
            "starred"=>!empty($row["is_favourite"]), "source_path"=>wp_make_link_relative((string) $row["source_url"]),
        ];
    }
    return ["entries"=>$rows, "total"=>$total];
}

function migration_map_key(string $source, $source_id): string
{
    return sanitize_key($source) . ":" . sanitize_text_field((string) $source_id);
}

function migration_default_map(array $fields): array
{
    $used = [];
    $map = [];
    foreach ($fields as $index=>$field) {
        $base = sanitize_key((string) $field["source_key"]);
        if (!$base || is_numeric($base[0] ?? "")) $base = "field_" . ($base ?: ($index + 1));
        $id = substr($base, 0, 70); $suffix = 1;
        while (isset($used[$id])) $id = substr($base, 0, 65) . "_" . ++$suffix;
        $used[$id] = true;
        $map[$field["source_key"]] = ["id"=>$id, "type"=>$field["type"], "label"=>$field["label"], "include"=>true];
    }
    return $map;
}

function migration_build_form(array $inspection, array $requested_map): array
{
    $default_map = migration_default_map($inspection["fields"]);
    $allowed = field_types();
    $pages = [];
    foreach ((array) ($inspection["pages"] ?? [["title"=>$inspection["name"]]]) as $index=>$page) {
        $pages[$index] = ["id"=>"page_".($index+1), "title"=>sanitize_text_field($page["title"] ?? "Page ".($index+1)), "description"=>"", "conditions"=>["mode"=>"all","rules"=>[]], "fields"=>[]];
    }
    if (!$pages) $pages[0] = ["id"=>"page_1", "title"=>$inspection["name"], "description"=>"", "conditions"=>["mode"=>"all","rules"=>[]], "fields"=>[]];
    $final_map = [];
    foreach ($inspection["fields"] as $field) {
        $source_key = (string) $field["source_key"];
        $choice = array_merge($default_map[$source_key], is_array($requested_map[$source_key] ?? null) ? $requested_map[$source_key] : []);
        if (empty($choice["include"])) continue;
        $id = sanitize_key((string) $choice["id"]);
        $type = isset($allowed[$choice["type"] ?? ""]) ? $choice["type"] : $field["type"];
        if (!$id || isset($final_map[$source_key])) continue;
        $page = min(count($pages)-1, max(0, (int) ($field["page"] ?? 0)));
        $pages[$page]["fields"][] = [
            "id"=>$id, "type"=>$type, "label"=>sanitize_text_field($choice["label"] ?: $field["label"]),
            "help"=>$field["help"], "placeholder"=>$field["placeholder"], "required"=>(bool) $field["required"],
            "width"=>"full", "default"=>"", "conditions"=>["mode"=>"all","rules"=>[]],
            "role"=>$field["role"], "options"=>$field["options"],
        ];
        $final_map[$source_key] = ["id"=>$id, "type"=>$type, "label"=>$choice["label"] ?: $field["label"], "entry_keys"=>$field["entry_keys"], "role"=>$field["role"]];
    }
    $pages = array_values(array_filter($pages, static fn($page)=>!empty($page["fields"])));
    $settings = array_merge(form_defaults(), (array) ($inspection["settings"] ?? []));
    if (empty($settings["recipients"])) $settings["recipients"] = form_defaults()["recipients"];
    return ["form"=>["name"=>$inspection["name"]." (imported)", "status"=>"draft", "schema"=>["pages"=>$pages], "settings"=>$settings], "map"=>$final_map];
}

function migration_entry_value(array $entry_values, array $mapping)
{
    $values = [];
    foreach ((array) ($mapping["entry_keys"] ?? []) as $key) {
        if (!array_key_exists((string) $key, $entry_values)) continue;
        $value = $entry_values[(string) $key];
        if ($value === "" || $value === null) continue;
        if (is_array($value)) $values = array_merge($values, $value);
        else $values[] = $value;
    }
    if (!$values) return "";
    if (in_array($mapping["type"], ["checkboxes","multiselect"], true)) return array_values(array_map("strval", $values));
    return implode(" ", array_map("strval", $values));
}

function migration_import_entry(int $form_id, array $form, string $source, $source_form_id, string $store, array $entry, array $map): string
{
    global $wpdb;
    $source_entry_id = sanitize_text_field((string) ($entry["id"] ?? ""));
    if ($source_entry_id === "") return "failed";
    $submission_key = hash("sha256", "migration|$source|$source_form_id|$store|$source_entry_id");
    if ($wpdb->get_var($wpdb->prepare("SELECT id FROM %i WHERE submission_key=%s", table("entries"), $submission_key))) return "skipped";
    $field_lookup = array_column(flatten($form["schema"]), null, "id");
    $answers = [];
    foreach ($map as $source_key=>$mapping) {
        if (!isset($field_lookup[$mapping["id"]])) continue;
        $value = migration_entry_value((array) ($entry["values"] ?? []), $mapping);
        if ($value !== "" && $value !== []) $answers[$mapping["id"]] = $value;
    }
    $roles = ["name"=>"", "email"=>"", "company"=>"", "subject"=>""];
    foreach ($map as $mapping) if (!empty($mapping["role"]) && isset($roles[$mapping["role"]], $answers[$mapping["id"]])) $roles[$mapping["role"]] = value_text($answers[$mapping["id"]]);
    $created = preg_match('/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/', (string) ($entry["created_at"] ?? "")) ? $entry["created_at"] : now();
    $status = in_array($entry["status"] ?? "", ["new","read","in_progress","closed","spam","trash"], true) ? $entry["status"] : "new";
    $wpdb->query("START TRANSACTION");
    $ok = $wpdb->insert(table("entries"), [
        "reference"=>wp_generate_uuid4(), "form_id"=>$form_id, "status"=>$status, "starred"=>!empty($entry["starred"]),
        "contact_name"=>$roles["name"], "email"=>sanitize_email($roles["email"]), "company"=>$roles["company"], "subject"=>$roles["subject"],
        "source_path"=>substr((string) ($entry["source_path"] ?? ""), 0, 500), "schema_json"=>json($form["schema"]),
        "submission_key"=>$submission_key, "request_hash"=>hash("sha256", json($entry["values"] ?? [])),
        "notification_status"=>"imported", "created_at"=>$created, "updated_at"=>$created,
    ]);
    $entry_id = (int) $wpdb->insert_id;
    foreach (flatten($form["schema"]) as $position=>$field) {
        if (!array_key_exists($field["id"], $answers)) continue;
        $ok = $ok && (bool) $wpdb->insert(table("values"), ["entry_id"=>$entry_id, "field_id"=>$field["id"], "field_type"=>$field["type"], "label"=>$field["label"], "value_json"=>json($answers[$field["id"]]), "position"=>$position]);
    }
    if ($ok) $ok = record_change($entry_id, "upsert", true);
    if ($ok) {
        $wpdb->query("COMMIT");
    } else {
        $wpdb->query("ROLLBACK");
    }
    return $ok ? "imported" : "failed";
}

function migration_sources_response(): array
{
    $map = (array) get_option("noesis_forms_import_map", []);
    $sources = [];
    foreach (migration_adapters() as $key=>$adapter) {
        if (!is_callable($adapter["available"]) || !$adapter["available"]()) continue;
        $forms = [];
        foreach ((array) call_user_func($adapter["forms"]) as $form) {
            $mapped = $map[migration_map_key($key, $form["id"])] ?? [];
            $forms[] = $form + ["imported_form_id"=>absint($mapped["form_id"] ?? 0)];
        }
        if ($forms) $sources[] = ["key"=>$key, "label"=>$adapter["label"], "forms"=>$forms];
    }
    return $sources;
}

function register_import_routes(): void
{
    $permission = static fn() => allowed();
    register_rest_route("noesis-forms/v1", "/migration/sources", ["methods"=>"GET", "permission_callback"=>$permission, "callback"=>static fn()=>migration_sources_response()]);
    register_rest_route("noesis-forms/v1", "/migration/preview", ["methods"=>"GET", "permission_callback"=>$permission, "callback"=>static function($request) {
        $source = sanitize_key((string) $request->get_param("source"));
        $adapter = migration_adapter($source);
        if (!$adapter) return problem("That form plugin is not available.", 404);
        $inspection = call_user_func($adapter["inspect"], sanitize_text_field((string) $request->get_param("form_id")));
        if (!$inspection) return problem("The source form could not be read.", 404);
        $inspection["mapping"] = migration_default_map($inspection["fields"]);
        return $inspection;
    }]);
    register_rest_route("noesis-forms/v1", "/migration/import", ["methods"=>"POST", "permission_callback"=>$permission, "callback"=>static function($request) {
        $body = $request->get_json_params();
        $source = sanitize_key((string) ($body["source"] ?? ""));
        $source_id = sanitize_text_field((string) ($body["form_id"] ?? ""));
        $adapter = migration_adapter($source);
        if (!$adapter || $source_id === "") return problem("Choose a supported source form.");
        $inspection = call_user_func($adapter["inspect"], $source_id);
        if (!$inspection) return problem("The source form could not be read.", 404);
        $key = migration_map_key($source, $source_id);
        $imports = (array) get_option("noesis_forms_import_map", []);
        $saved = (array) ($imports[$key] ?? []);
        $form_id = absint($saved["form_id"] ?? 0);
        $form = $form_id ? get_form($form_id, true) : null;
        if (!$form) {
            $built = migration_build_form($inspection, (array) ($body["mapping"] ?? []));
            if (empty($built["form"]["schema"]["pages"])) return problem("Select at least one field to import.");
            $form = create_form($built["form"]);
            if (is_wp_error($form)) return $form;
            $form_id = (int) $form["id"];
            $saved = ["form_id"=>$form_id, "field_map"=>$built["map"], "source"=>$source, "source_form_id"=>$source_id, "created_at"=>now()];
            $imports[$key] = $saved;
            update_option("noesis_forms_import_map", $imports, false);
        }
        $include_entries = !empty($body["include_entries"]);
        $store = sanitize_key((string) ($body["store"] ?? ($inspection["stores"][0]["key"] ?? "")));
        $cursor = max(0, (int) ($body["cursor"] ?? 0));
        $stats = ["imported"=>0,"skipped"=>0,"failed"=>0];
        $total = 0; $next = $cursor; $has_more = false;
        if ($include_entries && $store) {
            $batch = call_user_func($adapter["entries"], $source_id, $cursor, 100, $store);
            if (!empty($batch["error"])) return problem((string) $batch["error"]);
            $total = (int) ($batch["total"] ?? 0);
            foreach ((array) ($batch["entries"] ?? []) as $entry) {
                $result = migration_import_entry($form_id, $form, $source, $source_id, $store, $entry, (array) ($saved["field_map"] ?? []));
                $stats[$result]++;
            }
            $next += count((array) ($batch["entries"] ?? []));
            $has_more = $next < $total && $next > $cursor;
        }
        purge();
        return ["form_id"=>$form_id, "form_name"=>$form["name"], "cursor"=>$next, "total"=>$total, "has_more"=>$has_more, "stats"=>$stats, "edit_url"=>wp_make_link_relative(admin_url("admin.php?page=noesis-forms&form=".$form_id))];
    }]);
}
