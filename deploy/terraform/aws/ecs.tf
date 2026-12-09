# The server: an ECS Fargate service on ARM, registered in a private DNS namespace so the edge
# finds every running task by name. And the migrate step: a task definition of the same image that
# the deploy workflow runs once, as the owner role, before it rolls the service.

resource "aws_ecs_cluster" "this" {
  name = local.id

  setting {
    name  = "containerInsights"
    value = "disabled"
  }
}

resource "aws_cloudwatch_log_group" "server" {
  name              = "/odeon/${var.name}/server"
  retention_in_days = var.log_retention_days
}

resource "aws_cloudwatch_log_group" "migrate" {
  name              = "/odeon/${var.name}/migrate"
  retention_in_days = var.log_retention_days
}

resource "aws_service_discovery_private_dns_namespace" "this" {
  name        = local.namespace
  description = "openodeon ${var.name}: server tasks for the edge"
  vpc         = aws_vpc.this.id
}

resource "aws_service_discovery_service" "server" {
  name = "server"

  dns_config {
    namespace_id   = aws_service_discovery_private_dns_namespace.this.id
    routing_policy = "MULTIVALUE"

    dns_records {
      type = "A"
      ttl  = 10
    }
  }

  # ECS registers and deregisters tasks itself, by their own health. The threshold is the only
  # value AWS accepts; an empty block is not kept in the state, and every later plan would then
  # replace this service.
  health_check_custom_config {
    failure_threshold = 1
  }
}

# --- IAM --------------------------------------------------------------------------------------

data "aws_iam_policy_document" "ecs_tasks_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }
  }
}

locals {
  ssm_arn = "arn:${data.aws_partition.current.partition}:ssm:${var.region}:${data.aws_caller_identity.current.account_id}:parameter${local.ssm_prefix}"
}

# The server's execution role pulls the image, writes logs and reads server/* only.
resource "aws_iam_role" "server_execution" {
  name               = "${local.id}-server-exec"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

resource "aws_iam_role_policy_attachment" "server_execution" {
  role       = aws_iam_role.server_execution.name
  policy_arn = "arn:${data.aws_partition.current.partition}:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "server_execution_secrets" {
  name = "server-secrets"
  role = aws_iam_role.server_execution.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["ssm:GetParameters"]
      Resource = "${local.ssm_arn}/server/*"
    }]
  })
}

# The migrate step's execution role reads owner/* only.
resource "aws_iam_role" "migrate_execution" {
  name               = "${local.id}-migrate-exec"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

resource "aws_iam_role_policy_attachment" "migrate_execution" {
  role       = aws_iam_role.migrate_execution.name
  policy_arn = "arn:${data.aws_partition.current.partition}:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "migrate_execution_secrets" {
  name = "owner-secrets"
  role = aws_iam_role.migrate_execution.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["ssm:GetParameters"]
      Resource = "${local.ssm_arn}/owner/*"
    }]
  })
}

# The containers themselves call no AWS API (files go through the S3 key), so their task role
# has no policy. It exists so that a later need is added here, not to the execution roles.
resource "aws_iam_role" "task" {
  name               = "${local.id}-task"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

# --- Task definitions -------------------------------------------------------------------------

locals {
  server_environment = merge(
    {
      ODEON_CONFIG_VERSION = "1"
      ODEON_BASE_URL       = local.base_url
      ODEON_RELEASE        = var.release
      ODEON_FILES_DRIVER   = "s3"
      ODEON_S3_ENDPOINT    = "https://s3.${var.region}.amazonaws.com"
      ODEON_S3_REGION      = var.region
      ODEON_S3_BUCKET      = aws_s3_bucket.files.id
      # Virtual-hosted style: the bucket name has no dots.
      ODEON_S3_FORCE_PATH_STYLE = "false"
      ODEON_SITE_BASE_DOMAIN    = var.site_base_domain
      ODEON_SITE_IPV4           = aws_eip.edge.public_ip
      # Requests reach the tasks from Caddy and the site on the edge, inside the VPC.
      ODEON_TRUSTED_PROXIES = "127.0.0.0/8,::1/128,${var.vpc_cidr}"
      ODEON_MAIL_FROM       = var.mail_from
      # Per process: the install's streams, shared between the tasks.
      ODEON_LIVE_MAX_SUBSCRIBERS = tostring(floor(var.live_streams / var.server_count))
    },
    var.server_environment,
  )

  server_secrets = concat(
    [
      { name = "ODEON_DATABASE_URL", valueFrom = aws_ssm_parameter.app_database_url.arn },
      { name = "ODEON_AUTH_SECRET", valueFrom = aws_ssm_parameter.auth_secret.arn },
      { name = "ODEON_SECRETS_KEY", valueFrom = aws_ssm_parameter.secrets_key.arn },
      { name = "ODEON_S3_ACCESS_KEY_ID", valueFrom = aws_ssm_parameter.s3_access_key_id.arn },
      { name = "ODEON_S3_SECRET_ACCESS_KEY", valueFrom = aws_ssm_parameter.s3_secret_access_key.arn },
    ],
    [for p in aws_ssm_parameter.smtp_url : { name = "ODEON_SMTP_URL", valueFrom = p.arn }],
    [for p in aws_ssm_parameter.secrets_key_previous : { name = "ODEON_SECRETS_KEY_PREVIOUS", valueFrom = p.arn }],
  )
}

resource "aws_ecs_task_definition" "server" {
  family                   = "${local.id}-server"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.server_cpu
  memory                   = var.server_memory
  execution_role_arn       = aws_iam_role.server_execution.arn
  task_role_arn            = aws_iam_role.task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "ARM64"
  }

  container_definitions = jsonencode([{
    name      = "server"
    image     = var.server_image
    essential = true

    portMappings = [{ containerPort = 3000, protocol = "tcp" }]

    environment = [for k, v in local.server_environment : { name = k, value = v } if v != ""]
    secrets     = local.server_secrets

    # As docker-compose.yml: after a live event thousands of apps connect in the same second, and
    # the kernel caps the listen backlog at somaxconn. Every stream holds a descriptor.
    systemControls = [{ namespace = "net.core.somaxconn", value = "65535" }]
    ulimits        = [{ name = "nofile", softLimit = 65535, hardLimit = 65535 }]

    # /livez, not the image's /readyz: ECS replaces a task that fails this. A task that never
    # became ready fails it, so a bad deploy rolls back; one that was ready keeps passing while
    # the database is away (an RDS reboot or failover), and keeps its live streams.
    healthCheck = {
      command     = ["CMD", "node", "-e", "fetch('http://127.0.0.1:3000/livez').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
      interval    = 10
      timeout     = 3
      retries     = 3
      startPeriod = 20
    }

    # SIGTERM: the worker stops taking jobs and gives running ones five seconds (deploy/cli).
    stopTimeout = 30

    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.server.name
        awslogs-region        = var.region
        awslogs-stream-prefix = "server"
      }
    }
  }])
}

resource "aws_ecs_task_definition" "migrate" {
  family                   = "${local.id}-migrate"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 512
  memory                   = 1024
  execution_role_arn       = aws_iam_role.migrate_execution.arn
  task_role_arn            = aws_iam_role.task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "ARM64"
  }

  container_definitions = jsonencode([{
    name      = "migrate"
    image     = var.server_image
    essential = true
    # As the migrate service of docker-compose.yml: migrations and the job schema as the owner
    # role, then the server's login role.
    command = ["node", "packages/db/scripts/migrate.ts"]

    environment = [for k, v in {
      ODEON_APP_DB_USER = local.app_user
      ODEON_RELEASE     = var.release
    } : { name = k, value = v } if v != ""]

    secrets = [
      { name = "ODEON_MIGRATE_DATABASE_URL", valueFrom = aws_ssm_parameter.owner_database_url.arn },
      { name = "ODEON_APP_DB_PASSWORD", valueFrom = aws_ssm_parameter.app_db_password.arn },
    ]

    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.migrate.name
        awslogs-region        = var.region
        awslogs-stream-prefix = "migrate"
      }
    }
  }])
}

# --- Service ----------------------------------------------------------------------------------

resource "aws_ecs_service" "server" {
  name            = "server"
  cluster         = aws_ecs_cluster.this.id
  task_definition = aws_ecs_task_definition.server.arn
  desired_count   = var.server_count
  launch_type     = "FARGATE"

  # A deploy starts the new task before it stops the old one.
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  network_configuration {
    subnets          = aws_subnet.public[*].id
    security_groups  = [aws_security_group.server.id]
    assign_public_ip = true
  }

  service_registries {
    registry_arn = aws_service_discovery_service.server.arn
  }

  lifecycle {
    # The deploy job moves the service to a new task definition after the migrate step has run
    # (README.md, Deploying a release). An apply registers the new revision and leaves the service on
    # the running one, so the schema is never behind the code.
    ignore_changes = [task_definition]
  }
}
