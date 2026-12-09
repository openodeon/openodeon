# --- The install ------------------------------------------------------------------------------

variable "name" {
  description = "Short name of the install, unique per AWS account and region (e.g. eu-1). Part of every resource name."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,14}[a-z0-9]$", var.name))
    error_message = "name must be 2 to 16 characters: lowercase letters, digits and hyphens, starting with a letter."
  }
}

variable "region" {
  description = "AWS region of the install. Must be the region of the aws provider the caller passes in; the module checks."
  type        = string
}

variable "release" {
  description = "The openodeon release the images belong to (e.g. 0.1.0). Stamped on applied migrations and reported by the server. Empty for a development build."
  type        = string
  default     = ""
}

# --- Images -----------------------------------------------------------------------------------

variable "server_image" {
  description = "Server image, pinned by registry digest: registry/name@sha256:<digest> (images.server of the release manifest). Also runs the migrate step."
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9./_:-]+@sha256:[a-f0-9]{64}$", var.server_image))
    error_message = "server_image must be a registry reference pinned by digest: name@sha256:<64 hex>."
  }
}

variable "site_image" {
  description = "Site image, pinned by registry digest (images.site of the release manifest)."
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9./_:-]+@sha256:[a-f0-9]{64}$", var.site_image))
    error_message = "site_image must be a registry reference pinned by digest: name@sha256:<64 hex>."
  }
}

variable "caddy_image" {
  description = "Caddy image on the edge, pinned by digest (images.caddy of the release manifest). The default is the one deploy/compose/docker-compose.yml pins."
  type        = string
  default     = "caddy@sha256:0bbb055bda6793c999bde78b1b5ce3e89f829fb031af2cf50056ea1246559fee"
  # null from a caller (an entry without a Caddy pin) means the default.
  nullable = false

  validation {
    condition     = can(regex("^[a-z0-9./_:-]+@sha256:[a-f0-9]{64}$", var.caddy_image))
    error_message = "caddy_image must be pinned by digest: name@sha256:<64 hex>."
  }
}

# --- Hostnames --------------------------------------------------------------------------------

variable "api_host" {
  description = "Hostname of the API and the admin (ODEON_API_HOST). ODEON_BASE_URL is https://<api_host>."
  type        = string
}

variable "site_base_domain" {
  description = "Base domain of the events' platform hostnames (ODEON_SITE_BASE_DOMAIN): every event answers at {label}.<site_base_domain>. Empty: events answer only at custom domains."
  type        = string
  default     = ""
}

variable "acme_email" {
  description = "Contact address of the Let's Encrypt account. Caddy does not start without it."
  type        = string
}

variable "tls_issuer" {
  description = "acme (Let's Encrypt) or internal (Caddy's own CA, for a test install nobody browses to)."
  type        = string
  default     = "acme"

  validation {
    condition     = contains(["acme", "internal"], var.tls_issuer)
    error_message = "tls_issuer must be acme or internal."
  }
}

# --- Server -----------------------------------------------------------------------------------

variable "server_count" {
  description = "Server tasks. Changing it needs no downtime. The live streams of the install are live_streams, shared between the tasks."
  type        = number
  default     = 1

  validation {
    condition     = var.server_count >= 1
    error_message = "server_count must be at least 1."
  }
}

variable "server_cpu" {
  description = "CPU units of a server task (1024 = 1 vCPU). A Fargate CPU and memory pair."
  type        = number
  default     = 1024
}

variable "server_memory" {
  description = "Memory of a server task in MiB. 2048 is the size that passed the load test at 10,000 apps."
  type        = number
  default     = 2048
}

variable "live_streams" {
  description = "Live streams the install holds at most, shared equally between the server tasks (ODEON_LIVE_MAX_SUBSCRIBERS of each); further apps are refused with 503 live_full and come back later. It is what the edge can hold: Caddy keeps about 160 KB per stream and more while every app re-reads a feed, and an edge out of memory serves nothing. 5,000 on a t4g.small edge was run in the load test; about 12,000 on a t4g.medium is that figure scaled, not run."
  type        = number
  default     = 5000

  validation {
    condition     = var.live_streams >= 0 && floor(var.live_streams) == var.live_streams
    error_message = "live_streams must be a whole number, 0 or more."
  }
}

variable "server_environment" {
  description = "Extra ODEON_* settings for the server and the migrate step, non-secret (see deploy/compose/.env.example). They override the module's own."
  type        = map(string)
  default     = {}
}

variable "secrets_key_previous" {
  description = "ODEON_SECRETS_KEY_PREVIOUS: secrets keys the current one replaced, comma-separated, newest first. Stored as a SecureString parameter. Empty on a new install; see deploy/compose/README.md, \"Secrets\"."
  type        = string
  default     = ""
  sensitive   = true
}

variable "availability_zones" {
  description = "The two availability zones of the install's subnets, e.g. [\"eu-west-3a\", \"eu-west-3b\"]. Empty: the first two the region lists as available, which can differ from one apply to the next. Name them for an install that holds data."
  type        = list(string)
  default     = []

  validation {
    condition     = contains([0, 2], length(var.availability_zones)) && length(distinct(var.availability_zones)) == length(var.availability_zones)
    error_message = "availability_zones is empty or names two different zones."
  }
}

variable "alarm_email" {
  description = "Address the install's alarms are mailed to (alarms.tf): the edge, the server tasks and the database. It confirms the subscription from a mail AWS sends. Empty: no alarm exists."
  type        = string
  default     = ""
}

variable "mail_from" {
  description = "ODEON_MAIL_FROM: sender of the server's mail, an address or `Name <address>`. Set together with smtp_url. Empty: no mail, and sign-in codes go to the server log."
  type        = string
  default     = ""
}

variable "smtp_url" {
  description = "ODEON_SMTP_URL, e.g. smtp://user:pass@mail.example.com:587. Stored as a SecureString parameter. Required with mail_from."
  type        = string
  default     = ""
  sensitive   = true
}

# --- Database ---------------------------------------------------------------------------------

variable "external_database" {
  description = <<-EOT
    A Postgres the module does not create, such as PlanetScale: with it there is no RDS instance,
    no database subnets and no database alarms, and the `db_*` variables do nothing. The server,
    the migrate step and the edge reach it over the internet with TLS.
    `host` and `port`: a direct connection, not a transaction pooler (the server holds a LISTEN
    connection and session advisory locks). `name`: the database. `owner_role`: the role that
    owns the schema and runs the migrate step, which needs CREATEROLE to make the server's login
    role; its password is `external_database_password`. `user_suffix`: appended to both roles'
    names in the connection URLs, for a service that routes by user name (PlanetScale:
    `.<branch id>`). `sslmode`: `verify-full` checks the certificate against the public
    authorities the server image carries.
  EOT
  type = object({
    host        = string
    port        = optional(number, 5432)
    name        = string
    owner_role  = string
    user_suffix = optional(string, "")
    sslmode     = optional(string, "verify-full")
  })
  default = null

  validation {
    condition     = var.external_database == null || contains(["verify-full", "no-verify"], try(var.external_database.sslmode, ""))
    error_message = "external_database.sslmode is verify-full or no-verify: the connection crosses the internet."
  }
}

variable "external_database_password" {
  description = "Password of external_database.owner_role. Stored in the owner's connection parameter."
  type        = string
  default     = ""
  sensitive   = true
}

variable "db_instance_class" {
  description = "RDS instance class."
  type        = string
  default     = "db.t4g.micro"
}

variable "db_multi_az" {
  description = "Run RDS with a standby in a second zone. Turning it on needs no downtime."
  type        = bool
  default     = false
}

variable "db_allocated_storage" {
  description = "RDS disk in GB at creation."
  type        = number
  default     = 20
}

variable "db_max_allocated_storage" {
  description = "RDS storage autoscaling ceiling in GB. 0 turns autoscaling off."
  type        = number
  default     = 100
}

variable "db_engine_version" {
  description = "Postgres version. A major version only lets RDS pick and upgrade the minor."
  type        = string
  default     = "17"
}

variable "db_backup_retention_days" {
  description = "Days of RDS automated backups, which is the point-in-time restore window. At least 1."
  type        = number
  default     = 7

  validation {
    condition     = var.db_backup_retention_days >= 1 && var.db_backup_retention_days <= 35
    error_message = "db_backup_retention_days must be between 1 and 35: point-in-time restore needs automated backups."
  }
}

variable "db_deletion_protection" {
  description = "Refuse to delete the database. Turn off, apply, then destroy, to remove an install."
  type        = bool
  default     = true
}

variable "db_apply_immediately" {
  description = "Apply database changes (size, Multi-AZ) now instead of in the maintenance window."
  type        = bool
  default     = false
}

# --- Edge -------------------------------------------------------------------------------------

variable "edge_instance_type" {
  description = "EC2 type of the edge (Caddy and the site). Graviton: t4g.*. Resizing stops it for a few minutes; the Elastic IP stays."
  type        = string
  default     = "t4g.small"
}

variable "edge_volume_size" {
  description = "Root disk of the edge in GB."
  type        = number
  default     = 20
}

# --- Network, files, logs, backups ------------------------------------------------------------

variable "vpc_cidr" {
  description = "CIDR of the install's VPC. A /16; subnets are cut from it."
  type        = string
  default     = "10.80.0.0/16"
}

variable "log_retention_days" {
  description = "Days CloudWatch keeps the logs of the server, the migrate step, the edge and the database."
  type        = number
  default     = 30
}

variable "files_noncurrent_days" {
  description = "Days the files bucket keeps an overwritten or deleted object's previous version."
  type        = number
  default     = 30
}

variable "media_variants_expiration_days" {
  description = "Days the files bucket keeps a rendered media variant (media-variants/) before it expires and is rendered again on the next request. 0: never."
  type        = number
  default     = 90
}

variable "backup_retention_days" {
  description = "Days the backups bucket keeps an odeon backup."
  type        = number
  default     = 30
}
