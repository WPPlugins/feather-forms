<?php
namespace Noesis\Forms;
defined("ABSPATH") || exit();

function smtp_profile_defaults(): array
{
    return [
        "enabled" => false,
        "host" => "",
        "port" => 587,
        "encryption" => "tls",
        "auto_tls" => true,
        "authentication" => true,
        "username" => "",
        "password" => "",
        "from_email" => "",
        "from_name" => "",
        "force_from_email" => false,
        "force_from_name" => false,
        "return_path" => false,
    ];
}

function smtp_profile(array $settings, string $key): array
{
    return array_replace(
        smtp_profile_defaults(),
        is_array($settings[$key] ?? null) ? $settings[$key] : [],
    );
}

function clean_smtp_profile(array $input, array $old): array
{
    $profile = smtp_profile_defaults();
    $host = strtolower(trim(scalar($input["host"] ?? "")));
    $host = preg_replace('/[\x00-\x20\x7f]+/', "", $host);
    $profile["enabled"] = !empty($input["enabled"]);
    $profile["host"] = sanitize_text_field(substr($host, 0, 253));
    $profile["port"] = max(1, min(65535, (int) ($input["port"] ?? 587)));
    $profile["encryption"] = in_array(
        $input["encryption"] ?? "tls",
        ["none", "ssl", "tls"],
        true,
    )
        ? $input["encryption"]
        : "tls";
    $profile["auto_tls"] = !empty($input["auto_tls"]);
    $profile["authentication"] = !empty($input["authentication"]);
    $profile["username"] = sanitize_text_field(
        substr(scalar($input["username"] ?? ""), 0, 320),
    );
    if (!empty($input["clear_password"])) {
        $profile["password"] = "";
    } elseif (array_key_exists("password", $input) && $input["password"] !== "") {
        $profile["password"] = substr(scalar($input["password"]), 0, 1024);
    } else {
        $profile["password"] = scalar($old["password"] ?? "");
    }
    $profile["from_email"] = sanitize_email($input["from_email"] ?? "");
    $profile["from_name"] = sanitize_text_field(
        substr(scalar($input["from_name"] ?? ""), 0, 100),
    );
    foreach (
        ["force_from_email", "force_from_name", "return_path"] as $flag
    ) {
        $profile[$flag] = !empty($input[$flag]);
    }
    return $profile;
}

function validate_smtp_profile(array $profile, string $label): ?\WP_Error
{
    if (empty($profile["enabled"])) {
        return null;
    }
    if (
        !$profile["host"] ||
        str_contains($profile["host"], "://") ||
        !preg_match('/^[a-z0-9._:-]+$/i', $profile["host"])
    ) {
        return problem("Enter a valid SMTP host for " . $label . ".");
    }
    if (
        !empty($profile["authentication"]) &&
        (!$profile["username"] || !$profile["password"])
    ) {
        return problem(
            "Enter both the SMTP username and password for " . $label . ".",
        );
    }
    if ($profile["from_email"] && !is_email($profile["from_email"])) {
        return problem("Enter a valid From email for " . $label . ".");
    }
    return null;
}

function public_smtp_profile(array $profile): array
{
    $profile["password_set"] = !empty($profile["password"]);
    $profile["password"] = "";
    $profile["clear_password"] = false;
    return $profile;
}

function smtp_context(?string $context = null): ?string
{
    static $current = null;
    if (func_num_args()) {
        $previous = $current;
        $current = $context;
        return $previous;
    }
    return $current;
}

function feather_mail(
    $to,
    string $subject,
    string $message,
    array $headers = [],
    array $attachments = [],
): bool {
    $previous = smtp_context("feather");
    try {
        return wp_mail($to, $subject, $message, $headers, $attachments);
    } finally {
        smtp_context($previous);
    }
}

function smtp_profile_for_message(array $settings): ?array
{
    $context = smtp_context();
    if ($context === "smtp_form") {
        return smtp_profile($settings, "smtp_form");
    }
    if ($context === "smtp_site") {
        return smtp_profile($settings, "smtp_site");
    }
    if ($context === "feather") {
        $mode = $settings["smtp_feather_mode"] ?? "wordpress";
        if ($mode === "form") {
            return smtp_profile($settings, "smtp_form");
        }
        if ($mode === "site") {
            return smtp_profile($settings, "smtp_site");
        }
        return null;
    }
    $site = smtp_profile($settings, "smtp_site");
    return !empty($site["enabled"]) ? $site : null;
}

function configure_smtp_mailer($mailer): void
{
    $profile = smtp_profile_for_message(settings());
    if (!$profile || empty($profile["enabled"]) || empty($profile["host"])) {
        return;
    }
    $mailer->isSMTP();
    $mailer->Host = $profile["host"];
    $mailer->Port = (int) $profile["port"];
    $mailer->SMTPAuth = !empty($profile["authentication"]);
    $mailer->Username = $profile["username"];
    $mailer->Password = $profile["password"];
    $mailer->Timeout = 15;
    $mailer->SMTPAutoTLS = !empty($profile["auto_tls"]);
    $mailer->SMTPSecure = $profile["encryption"] === "none"
        ? ""
        : $profile["encryption"];
    if (
        !empty($profile["force_from_email"]) &&
        is_email($profile["from_email"])
    ) {
        $name = !empty($profile["force_from_name"])
            ? $profile["from_name"]
            : $mailer->FromName;
        $mailer->setFrom($profile["from_email"], $name, false);
    } elseif (!empty($profile["force_from_name"]) && $profile["from_name"]) {
        $mailer->setFrom($mailer->From, $profile["from_name"], false);
    }
    if (!empty($profile["return_path"]) && is_email($mailer->From)) {
        $mailer->Sender = $mailer->From;
    }
}

function smtp_test(string $which, string $recipient)
{
    $context = $which === "site" ? "smtp_site" : "smtp_form";
    $profile = smtp_profile(settings(), $context);
    if (empty($profile["enabled"])) {
        return problem("Enable this SMTP profile before sending a test.");
    }
    if ($error = validate_smtp_profile($profile, $which . " SMTP")) {
        return $error;
    }
    $rate = "feather_forms_smtp_test_" . get_current_user_id();
    $count = (int) get_transient($rate);
    if ($count >= 5) {
        return problem(
            "Five SMTP tests have been sent. Please wait ten minutes before trying again.",
            429,
        );
    }
    set_transient($rate, $count + 1, 10 * MINUTE_IN_SECONDS);
    $previous = smtp_context($context);
    try {
        $sent = wp_mail(
            $recipient,
            "[TEST] Feather Forms " . ucfirst($which) . " SMTP",
            "This test confirms that WordPress handed an email to the selected SMTP server. Inbox delivery still depends on the mail provider and domain authentication.",
            ["Content-Type: text/plain; charset=UTF-8"],
        );
    } finally {
        smtp_context($previous);
    }
    return $sent
        ? ["sent" => true, "message" => "Test email handed to the SMTP server."]
        : problem(
            "The SMTP server did not accept the test email. Recheck the host, port, encryption and credentials.",
            502,
        );
}

function register_smtp_routes(): void
{
    register_rest_route("noesis-forms/v1", "/settings/smtp-test", [
        "methods" => "POST",
        "permission_callback" => static fn() => allowed(),
        "callback" => static function ($request) {
            $body = (array) $request->get_json_params();
            $which = ($body["profile"] ?? "") === "site" ? "site" : "form";
            $recipient = sanitize_email($body["recipient"] ?? "");
            if (!is_email($recipient)) {
                return problem("Enter one valid test recipient.");
            }
            return smtp_test($which, $recipient);
        },
    ]);
}
