# Secrets are generated here and kept as SecureString parameters under /odeon/<name>/. ECS injects
# them into the containers at start; no output carries them. They are also in the Terraform state,
# so the state bucket must be encrypted and readable only by whoever deploys.
#
# Two sets, one per database role:
#   owner/*  the owner role's connection, read only by the migrate step's execution role (and the
#            edge, for the nightly backup, with the backup's read-only key to the files bucket).
#   server/* the app login role's connection and the server's own secrets, read by the server's.

# Hex only: the passwords go into connection URLs (as .env.example asks).
resource "random_password" "owner_db" {
  count   = local.external_db ? 0 : 1
  length  = 40
  special = false
}

resource "random_password" "app_db" {
  length  = 40
  special = false
}

resource "random_password" "auth_secret" {
  length  = 64
  special = false
}

resource "random_password" "secrets_key" {
  length  = 64
  special = false
}

locals {
  external_db = var.external_database != null
  db_name     = local.external_db ? var.external_database.name : "openodeon"
  owner_user  = local.external_db ? var.external_database.owner_role : "odeon_owner"
  app_user    = "odeon_server"
  # A service that routes by user name wants more than the role's name in the URL.
  user_suffix    = local.external_db ? var.external_database.user_suffix : ""
  owner_password = local.external_db ? var.external_database_password : random_password.owner_db[0].result
  # RDS for Postgres 15 and later refuses connections without TLS (rds.force_ssl). node-postgres
  # reads sslmode=no-verify as TLS without checking the certificate: the RDS CA is not in Node's
  # trust store and the image does not carry it.
  #
  # The URLs are the ones deploy/compose/docker-compose.yml builds for an external database (ADR
  # 057) from ODEON_PG_HOST (the instance's address), ODEON_PG_PORT, ODEON_PG_DATABASE,
  # ODEON_PG_OWNER_USER or ODEON_APP_DB_USER, and ODEON_PG_SSLMODE, which takes "", "disable",
  # "no-verify" or "verify-full": an `odeon` install directory that points at this database (the
  # nightly backup) sets those variables to these values.
  #
  # An external database is reached over the internet, so its certificate is checked
  # (verify-full) against the public authorities Node carries.
  db_sslmode = local.external_db ? var.external_database.sslmode : "no-verify"
  db_params  = "sslmode=${local.db_sslmode}"
  db_host    = local.external_db ? "${var.external_database.host}:${var.external_database.port}" : "${aws_db_instance.this[0].address}:${aws_db_instance.this[0].port}"

  owner_url = "postgres://${urlencode("${local.owner_user}${local.user_suffix}")}:${urlencode(local.owner_password)}@${local.db_host}/${local.db_name}?${local.db_params}"
  app_url   = "postgres://${urlencode("${local.app_user}${local.user_suffix}")}:${random_password.app_db.result}@${local.db_host}/${local.db_name}?${local.db_params}"
}

resource "aws_ssm_parameter" "owner_database_url" {
  name        = "${local.ssm_prefix}/owner/database-url"
  description = "Owner role connection (ODEON_MIGRATE_DATABASE_URL): the migrate step and backups only"
  type        = "SecureString"
  value       = local.owner_url

  lifecycle {
    precondition {
      condition     = !local.external_db || nonsensitive(var.external_database_password != "")
      error_message = "external_database_password is required with external_database."
    }
  }
}

resource "aws_ssm_parameter" "files_read_access_key_id" {
  name        = "${local.ssm_prefix}/owner/files-read-access-key-id"
  description = "ODEON_S3_ACCESS_KEY_ID of the backup's read-only files user"
  type        = "SecureString"
  value       = aws_iam_access_key.files_read.id
}

resource "aws_ssm_parameter" "files_read_secret_access_key" {
  name        = "${local.ssm_prefix}/owner/files-read-secret-access-key"
  description = "ODEON_S3_SECRET_ACCESS_KEY of the backup's read-only files user"
  type        = "SecureString"
  value       = aws_iam_access_key.files_read.secret
}

resource "aws_ssm_parameter" "app_db_password" {
  name        = "${local.ssm_prefix}/owner/app-db-password"
  description = "Password the migrate step gives the server's login role (ODEON_APP_DB_PASSWORD)"
  type        = "SecureString"
  value       = random_password.app_db.result
}

resource "aws_ssm_parameter" "app_database_url" {
  name        = "${local.ssm_prefix}/server/database-url"
  description = "The server's login role connection (ODEON_DATABASE_URL), subject to row-level security"
  type        = "SecureString"
  value       = local.app_url
}

# The two server secrets (deploy/compose/README.md, "Secrets"). Rotating the auth secret signs
# everyone out: `-replace=random_password.auth_secret`. Rotating the secrets key keeps what it
# sealed readable when the old value goes into var.secrets_key_previous in the same apply:
# `-replace=random_password.secrets_key`.
resource "aws_ssm_parameter" "auth_secret" {
  name        = "${local.ssm_prefix}/server/auth-secret"
  description = "ODEON_AUTH_SECRET. Rotating it signs everyone out and voids preview and download links"
  type        = "SecureString"
  value       = random_password.auth_secret.result
}

resource "aws_ssm_parameter" "secrets_key" {
  name        = "${local.ssm_prefix}/server/secrets-key"
  description = "ODEON_SECRETS_KEY. Before replacing it, put its value in secrets_key_previous"
  type        = "SecureString"
  value       = random_password.secrets_key.result
}

# Counted on whether the variable is empty, which is not itself a secret.
resource "aws_ssm_parameter" "secrets_key_previous" {
  count       = nonsensitive(var.secrets_key_previous == "") ? 0 : 1
  name        = "${local.ssm_prefix}/server/secrets-key-previous"
  description = "ODEON_SECRETS_KEY_PREVIOUS: the secrets keys the current one replaced"
  type        = "SecureString"
  value       = var.secrets_key_previous
}

resource "aws_ssm_parameter" "s3_access_key_id" {
  name        = "${local.ssm_prefix}/server/s3-access-key-id"
  description = "ODEON_S3_ACCESS_KEY_ID of the files user"
  type        = "SecureString"
  value       = aws_iam_access_key.files.id
}

resource "aws_ssm_parameter" "s3_secret_access_key" {
  name        = "${local.ssm_prefix}/server/s3-secret-access-key"
  description = "ODEON_S3_SECRET_ACCESS_KEY of the files user"
  type        = "SecureString"
  value       = aws_iam_access_key.files.secret
}

# Counted on mail_from, which is known when planning: smtp_url may hold a credential that the
# same apply creates.
resource "aws_ssm_parameter" "smtp_url" {
  count       = var.mail_from == "" ? 0 : 1
  name        = "${local.ssm_prefix}/server/smtp-url"
  description = "ODEON_SMTP_URL"
  type        = "SecureString"
  value       = var.smtp_url

  lifecycle {
    precondition {
      condition     = var.smtp_url != ""
      error_message = "smtp_url is required with mail_from."
    }
  }
}

# Not secret: what the edge runs. The deploy workflow changes it through Terraform, then tells
# the edge to pull it (edge/deploy-site.sh).
resource "aws_ssm_parameter" "site_image" {
  name        = "${local.ssm_prefix}/edge/site-image"
  description = "Site image the edge runs"
  type        = "String"
  value       = var.site_image
}

resource "aws_ssm_parameter" "caddy_image" {
  name        = "${local.ssm_prefix}/edge/caddy-image"
  description = "Caddy image the edge runs"
  type        = "String"
  value       = var.caddy_image
}
