<?php
/**
 * Plugin Name: Feather Forms by NOESIS
 * Description: Visual form builder, accessible multi-page forms and a private, table-based enquiry inbox.
 * Version: 1.3.0
 * Requires at least: 6.5
 * Requires PHP: 8.2
 * Author: Govind Prajapati
 * Author URI: https://profiles.wordpress.org/noesispixelart/
 * Author Email: info@noesis.in
 * Company: NOESIS Pixel Art Private Limited
 * License: GPL-2.0-or-later
 * License URI: https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain: feather-forms
 */
namespace Noesis\Forms;
defined("ABSPATH") || exit();
const VERSION = "1.3.0";
const DB_VERSION = "1.0.0";
const FILE = __FILE__;
foreach (
    [
        "database",
        "schema",
        "frameworks",
        "smtp",
        "emails",
        "delivery",
        "submission",
        "render",
        "importers",
        "admin",
        "leads-api",
    ]
    as $noesis_forms_part
) {
    require_once __DIR__ . "/includes/" . $noesis_forms_part . ".php";
}
register_activation_hook(FILE, __NAMESPACE__ . "\\install");
register_deactivation_hook(FILE, static function () {
    wp_clear_scheduled_hook("noesis_forms_jobs");
    wp_clear_scheduled_hook("noesis_forms_maintenance");
});
add_action("plugins_loaded", static function () {
    if (get_option("noesis_forms_version") !== DB_VERSION) {
        install();
    }
    update_reader_role_label();
});
add_action("init", __NAMESPACE__ . '\\register_embed');
add_action("rest_api_init", __NAMESPACE__ . '\\register_routes');
add_action("rest_api_init", __NAMESPACE__ . '\\register_import_routes');
add_action("admin_menu", __NAMESPACE__ . "\\admin_menu");
add_action("admin_enqueue_scripts", __NAMESPACE__ . "\\admin_assets");
add_action("noesis_forms_jobs", __NAMESPACE__ . '\\run_jobs');
add_action("noesis_forms_maintenance", __NAMESPACE__ . "\\maintenance");
add_action(
    "admin_post_nopriv_noesis_forms_submit",
    __NAMESPACE__ . "\\post_submit",
);
add_action("admin_post_noesis_forms_submit", __NAMESPACE__ . "\\post_submit");
add_action("admin_post_noesis_forms_csv", __NAMESPACE__ . '\\export_csv');
add_action("admin_post_noesis_forms_json", __NAMESPACE__ . '\\export_json');
add_action("admin_post_noesis_forms_file", __NAMESPACE__ . "\\download_file");
add_filter(
    "wp_privacy_personal_data_exporters",
    __NAMESPACE__ . "\\privacy_exporters",
);
add_filter(
    "wp_privacy_personal_data_erasers",
    __NAMESPACE__ . "\\privacy_erasers",
);
add_action("rest_api_init", __NAMESPACE__ . '\\register_leads_api');
add_action("rest_api_init", __NAMESPACE__ . '\\register_email_routes');
add_action("rest_api_init", __NAMESPACE__ . '\\register_smtp_routes');
add_action("phpmailer_init", __NAMESPACE__ . '\\configure_smtp_mailer', 100);
add_action("show_user_profile", __NAMESPACE__ . "\\scope_profile");
add_action("edit_user_profile", __NAMESPACE__ . "\\scope_profile");
add_action("personal_options_update", __NAMESPACE__ . "\\save_scope_profile");
add_action("edit_user_profile_update", __NAMESPACE__ . "\\save_scope_profile");
add_action("template_redirect", __NAMESPACE__ . "\\preview_page", 0);

function purge(): void
{
    if (function_exists("noesis_purge_page_cache")) {
        \noesis_purge_page_cache();
    }
}
function table(string $name): string
{
    global $wpdb;
    return $wpdb->prefix . "noesis_forms_" . $name;
}
function now(): string
{
    return current_time("mysql", true);
}
function json($value): string
{
    return (string) wp_json_encode(
        $value,
        JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES,
    );
}
function problem(
    string $message,
    int $status = 400,
    array $extra = [],
): \WP_Error {
    return new \WP_Error(
        "noesis_forms",
        $message,
        ["status" => $status] + $extra,
    );
}
function allowed(string $cap = "manage_noesis_forms"): bool
{
    return current_user_can($cap);
}
function settings(): array
{
    return array_replace(
        [
            "recipient" => get_option("admin_email"),
            "sender_name" => get_bloginfo("name"),
            "site_key" => "",
            "secret_key" => "",
            "hubspot_token" => "",
            "smtp_feather_mode" => "wordpress",
            "smtp_form" => smtp_profile_defaults(),
            "smtp_site" => smtp_profile_defaults(),
            "rate_limit" => 6,
        ],
        (array) get_option("noesis_forms_settings", []),
    );
}

function nonce_link(string $url, string $action): string
{
    return html_entity_decode(
        \wp_nonce_url($url, $action),
        ENT_QUOTES,
        "UTF-8",
    );
}
function asset_stamp(string $file): string
{
    return VERSION .
        "." .
        substr(hash_file("sha256", __DIR__ . "/assets/" . $file), 0, 12);
}
