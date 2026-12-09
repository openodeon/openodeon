# The AWS module

A Terraform (or OpenTofu) module for one openodeon install on AWS: the same signed images as the [Compose install](../../compose/README.md), in a shape that grows by changing a number. One edge machine runs Caddy and the website, the server runs on ECS Fargate, the data is in RDS Postgres and S3.

## What it creates

```
                   80, 443 ┌──────────── edge (EC2, Elastic IP) ────────────┐
 visitors, apps ──────────►│ Caddy ── every other host ──► site :3001       │
                           │   │ API host; on site hosts /_/media/*, /app,  │
                           │   │ /app/* and the two app link /.well-known   │
                           │   │ files, Host kept                           │
                           └───┼────────────────────────────────────────────┘
                               │ dynamic a server.<name>.odeon.internal :3000
                               ▼
                 ECS Fargate service "server" (ARM, N tasks, public subnets,
                 security group admits the edge only)
                               │ odeon_server (login role, RLS)
                               ▼
                 RDS Postgres 17 (isolated subnets)        S3: files, backups
```

| Part | Resources | Notes |
|---|---|---|
| Network | A VPC, two public subnets, two isolated database subnets, an internet gateway | No NAT gateway and no load balancer. Server tasks get a public address to pull images and reach AWS, and a security group that admits only the edge on port 3000 |
| Edge | One EC2 Graviton machine (`edge_instance_type`), an Elastic IP, an instance role for Systems Manager | Amazon Linux 2023. User-data installs Docker and the Compose plugin and runs [`edge/compose.yml`](edge/compose.yml) (Caddy and the site, host network) with [`edge/Caddyfile`](edge/Caddyfile). No SSH: use Session Manager |
| Server | An ECS cluster, the `server` service (`server_count` tasks of `server_cpu`/`server_memory`), a Cloud Map private DNS namespace | Each task registers an A record under `server.<name>.odeon.internal`. Caddy looks it up every 5 seconds (`dynamic a`), so a new task gets traffic without a change on the edge |
| Migrate step | A task definition of the server image running `packages/db/scripts/migrate.ts` | Never runs on its own: the deploy job runs it once before it moves the service (below) |
| Database | RDS Postgres (`db_engine_version`, `db_instance_class`), gp3 storage with autoscaling, encrypted | Not publicly accessible. Automated backups for `db_backup_retention_days`, which is the point-in-time restore window. Multi-AZ is `db_multi_az` |
| Files | An S3 bucket, versioned, private, and an IAM user whose key the server's S3 driver signs with | The driver signs with a static key pair, so it cannot use the task role's temporary credentials |
| Backups | An S3 bucket that expires objects after `backup_retention_days` | Where the nightly `odeon backup` goes: what a customer leaves with. RDS snapshots are our own recovery |
| Secrets | SecureString parameters under `/odeon/<name>/` | Generated here. See below |
| Logs | CloudWatch log groups for the server, the migrate step, the edge and the database, kept `log_retention_days` | |

### Roles and secrets

The roles are split: the owner role owns the schema and runs migrations; the server connects as a login role subject to row-level security.

| Parameter | Holds | Read by |
|---|---|---|
| `owner/database-url` | The owner role's connection (RDS master user `odeon_owner`) | The migrate step's execution role; the edge, for the nightly backup |
| `owner/app-db-password` | The password the migrate step gives the login role | The migrate step's execution role |
| `owner/files-read-access-key-id`, `owner/files-read-secret-access-key` | A key that may only list and read the files bucket | The edge, for the nightly backup's object list |
| `server/database-url` | The login role's connection (`odeon_server`) | The server's execution role |
| `server/auth-secret`, `server/secrets-key` | `ODEON_AUTH_SECRET`, `ODEON_SECRETS_KEY` | The server's execution role |
| `server/secrets-key-previous` | `ODEON_SECRETS_KEY_PREVIOUS`, when `secrets_key_previous` is set | The server's execution role |
| `server/s3-access-key-id`, `server/s3-secret-access-key` | The files user's key | The server's execution role |
| `server/smtp-url` | `ODEON_SMTP_URL`, when `mail_from` is set | The server's execution role |

What each server secret protects and what rotating it does: [deploy/compose/README.md, "Secrets"](../../compose/README.md#secrets). Here, `tofu apply -replace=random_password.auth_secret` rotates the auth secret. To rotate the secrets key, read the current `server/secrets-key` and put it first in `secrets_key_previous`, then `tofu apply -replace=random_password.secrets_key` in the same apply.

ECS injects them into the containers when a task starts. No output carries them. They are also in the Terraform state: keep the state in an encrypted bucket that only the people and jobs who deploy can read.

## Using it

The module configures no provider. Pass one for the install's region; the module refuses a provider in another region than `var.region`.

```hcl
provider "aws" {
  region = "eu-west-3"
}

module "install" {
  source = "git::https://github.com/openodeon/openodeon.git//deploy/terraform/aws?ref=<release tag>"

  name         = "eu-1"
  region       = "eu-west-3"
  release      = "0.1.0"
  server_image = "<registry>/openodeon/server@sha256:<digest>"
  site_image   = "<registry>/openodeon/site@sha256:<digest>"
  caddy_image  = "caddy@sha256:<digest>"

  api_host         = "api.festival.example"
  site_base_domain = "sites.festival.example"
  acme_email       = "ops@festival.example"
}
```

Then create the DNS records of [the Compose install](../../compose/README.md#setting-up-the-hostnames) with the `edge_ip` output as the address: the API host, and `*.<site_base_domain>`.

Several installs, in one region or several, come from the same module with one state each. Every name AWS keeps unique per account (IAM roles, the IAM user) carries `name` and `region`, buckets add a random suffix, and the rest is regional.

### Deploying a release

`terraform apply` with new image digests registers new task definition revisions and changes the edge's image parameters, and leaves the running service and the edge alone: the schema must move before the code. A deploy then:

1. checks the release's signed manifest (`cosign verify-blob`, [releases](../../releases/README.md#signing)) and that the digests passed to the module are the ones it pins;
2. applies the module;
3. runs the migrate task definition (`migrate_task_definition` output) once with `aws ecs run-task` in `task_subnets` with `task_security_group`, and waits for exit code 0;
4. moves the service to `server_task_definition` with `aws ecs update-service` and waits for it to be stable. ECS starts the new tasks before it stops the old ones, and rolls back on its own if the new ones fail their health check;
5. runs `/opt/odeon/deploy-site.sh` on the edge through Systems Manager Run Command (`edge_instance_id`). It reads the image parameters, starts the new site, waits for its health check, then recreates Caddy only if its image changed.

This replaces `odeon upgrade` for this install. The service ignores changes to its task definition for this reason: an environment change made through the module also goes out with step 4.

### Replacing the edge

Terraform ignores changes to the edge's AMI and user-data, so an apply never replaces it by accident. To bring a new AMI or a changed `edge/` file to an install, `terraform apply -replace=module.install.aws_instance.edge`. The Elastic IP moves to the new machine. Certificates are issued again on first visit to each name, which counts against Let's Encrypt's rate limits ([Compose README](../../compose/README.md#certificates)).

## Variables

| Variable | Default | What |
|---|---|---|
| `name` | required | Short name, unique per account and region, e.g. `eu-1` |
| `region` | required | The install's region; must match the provider |
| `availability_zones` | `[]` | The two zones of the subnets. Empty: the first two the region lists, which can change from one apply to the next and replace the subnets with what sits in them. Name them for an install that holds data |
| `release` | `""` | The release the images belong to (`ODEON_RELEASE`) |
| `server_image`, `site_image` | required | Registry references pinned by digest (`name@sha256:…`). A public registry, or a private ECR registry (`<account>.dkr.ecr.<region>.amazonaws.com/…`) in the install's account: the server tasks pull through their execution roles, and the edge's role may pull and logs in before it does |
| `caddy_image` | the digest of `deploy/compose/docker-compose.yml` | Caddy on the edge |
| `api_host` | required | Hostname of the API and the admin. `ODEON_BASE_URL` is `https://<api_host>` |
| `site_base_domain` | `""` | Base domain of platform hostnames |
| `acme_email` | required | Let's Encrypt contact |
| `tls_issuer` | `acme` | `internal` for a test install |
| `server_count` | 1 | Server tasks |
| `live_streams` | 5000 | Live streams the install holds at most, shared between the tasks; further apps get `503 live_full` and come back. It is what the edge's memory can hold: 5,000 on a t4g.small (run), about 12,000 on a t4g.medium (scaled, not run) |
| `server_cpu`, `server_memory` | 1024, 2048 | Size of a server task (a Fargate pair) |
| `server_environment` | `{}` | Extra non-secret `ODEON_*` settings ([`.env.example`](../../compose/.env.example)) |
| `mail_from`, `smtp_url` | `""` | Mail, set together: the sender and any SMTP service. Without them nothing is mailed and sign-in codes go to the server log |
| `alarm_email` | `""` | Where the alarms are mailed ([Alarms](#alarms)). Empty: none exists |
| `db_instance_class` | `db.t4g.micro` | RDS size |
| `db_multi_az` | false | A standby in a second zone |
| `db_allocated_storage`, `db_max_allocated_storage` | 20, 100 | GB at creation, autoscaling ceiling |
| `db_engine_version` | `17` | Major version; RDS keeps the minor current |
| `db_backup_retention_days` | 7 | Point-in-time restore window (1 to 35) |
| `db_deletion_protection` | true | Turn off, apply, then destroy, to remove an install |
| `db_apply_immediately` | false | Apply size and Multi-AZ changes now instead of in the maintenance window |
| `external_database`, `external_database_password` | null, `""` | A Postgres the module does not create ([An external database](#an-external-database)). With it the `db_*` variables do nothing |
| `edge_instance_type` | `t4g.small` | Edge size |
| `edge_volume_size` | 20 | Edge disk in GB |
| `vpc_cidr` | `10.80.0.0/16` | |
| `log_retention_days` | 30 | CloudWatch retention |
| `files_noncurrent_days` | 30 | How long a replaced or deleted file's previous version stays |
| `media_variants_expiration_days` | 90 | How long a rendered media variant stays under `media-variants/` before it expires and is rendered again when asked for. `0`: never |
| `backup_retention_days` | 30 | How long an `odeon backup` stays |

## An external database

With `external_database` the module creates no RDS instance, no database subnets and no database alarms. The server, the migrate step and the edge reach the database over the internet with TLS, from the public addresses the tasks and the edge already have.

```hcl
external_database = {
  host        = "xxxxxxxxxx-euwest1-1.horizon.psdb.cloud"
  name        = "openodeon"
  owner_role  = "postgres"
  user_suffix = ".<branch id>"   # PlanetScale routes by user name
}
external_database_password = var.database_password
```

- `host` and `port` (5432) are a direct connection, not a transaction pooler: the server holds a `LISTEN` connection and session advisory locks, and so do the job worker and the migrate step.
- `owner_role` owns the schema and runs the migrate step. It needs `CREATEROLE`: the migrate step makes the server's login role, `odeon_server`, with a password the module generates. `user_suffix` is added to both roles' names in the connection URLs.
- `sslmode` is `verify-full` unless set to `no-verify`: the certificate is checked against the public authorities the server image carries.
- Backups, restores, sizing and metrics of the database are its provider's. The module's database alarms and the `database` log group do not exist.

Not run against a real external database yet: the module validates, and nothing more.

Outputs: `edge_ip`, `api_url`, `files_bucket`, `files_bucket_arn`, `files_bucket_domain_name`, `backups_bucket`, `cluster_name`, `service_name`, `server_task_definition`, `migrate_task_definition`, `task_subnets`, `task_security_group`, `edge_instance_id`, `server_dns_name`, `owner_database_url_parameter` (the name, not the value), `log_groups`.

## Alarms

With `alarm_email`, `alarms.tf` creates an SNS topic that mails that address (it confirms the subscription from a mail AWS sends) and these alarms, each on a metric AWS records by itself:

- the edge: its host fails its status check (EC2 then recovers the instance, with its disk and address), the instance fails its own for 5 minutes (EC2 reboots it), CPU above 80% for 15 minutes;
- the server: no task has run for 3 minutes, CPU above 80% or memory above 85% for 15 minutes;
- the database: less than 4 GiB of free disk, less than 100 MiB of free memory for 15 minutes, CPU above 80% for 15 minutes, fewer than 30 CPU credits on a burstable class.

Not watched: the edge's memory and disk (no agent runs on it), certificates, and whether the API answers from outside. An operator adds a check from outside, as a Route 53 health check on `/readyz`.

The server task's health check is `/livez`: ECS replaces a task that never became ready or whose job worker stopped, and leaves the tasks alone while the database is away.

## What it costs

The defaults are the smallest shape: one edge machine, one server task, a single-zone db.t4g.micro and S3. No figures here have been checked against a bill; price an install in the AWS calculator.

Going without a load balancer and a NAT gateway saves their monthly charges. Each server task has a public IPv4 address, which AWS bills.

## When to grow

Each row is a variable, or a change this module does not make yet.

| When | Change | Variable |
|---|---|---|
| Before the first real event | RDS Multi-AZ | `db_multi_az = true` |
| Events most weekends | A second server task all year | `server_count = 2` |
| Events with more than 5,000 apps open at once | Edge to t4g.medium, and the streams it can hold | `edge_instance_type = "t4g.medium"`, `live_streams = 12000` (stops the edge for a few minutes; the IP stays) |
| The edge is the last single point of failure | A second edge, a Network Load Balancer, certificates on EFS | not in the module |
| The database runs hot | The next RDS size | `db_instance_class` (a failover of about a minute with Multi-AZ, a few minutes without) |
| Media should not depend on the server | CloudFront on a media host, reading rendered variants from the files bucket (`media-variants/`, the outputs `files_bucket_arn` and `files_bucket_domain_name`) and asking the API host for the rest; `ODEON_MEDIA_BASE_URL` in `server_environment` | not in the module |
| A client in another region, or one with its own upgrade schedule | Another install | another instance of this module |

For an event weekend, raise `server_count` (no downtime), and `edge_instance_type` and `db_instance_class` days before, not that morning.
