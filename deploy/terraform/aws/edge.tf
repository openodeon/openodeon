# The edge: one Graviton EC2 machine with an Elastic IP, running Caddy and the site (edge/). Managed
# through AWS Systems Manager: no SSH key, no port 22.

locals {
  # docker/compose v5.7.1, docker-compose-linux-aarch64, from the release's checksums.txt.
  compose_version = "v5.7.1"
  compose_sha256  = "f2f49f903240895fa764c0dca3a14548b754ad9426f6b609ccaf55ec5a3aa2a5"
}

data "aws_ssm_parameter" "al2023_arm64" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64"
}

resource "aws_cloudwatch_log_group" "edge" {
  name              = "/odeon/${var.name}/edge"
  retention_in_days = var.log_retention_days
}

data "aws_iam_policy_document" "ec2_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "edge" {
  name               = "${local.id}-edge"
  assume_role_policy = data.aws_iam_policy_document.ec2_assume.json
}

# Run Command and Session Manager.
resource "aws_iam_role_policy_attachment" "edge_ssm" {
  role       = aws_iam_role.edge.name
  policy_arn = "arn:${data.aws_partition.current.partition}:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_role_policy" "edge" {
  name = "edge"
  role = aws_iam_role.edge.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Images"
        Effect   = "Allow"
        Action   = ["ssm:GetParameter"]
        Resource = "${local.ssm_arn}/edge/*"
      },
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.edge.arn}:*"
      },
      {
        # The nightly odeon backup runs here: the owner connection, a read-only key to the files
        # bucket (for the object list) and the backups bucket.
        Sid    = "Backup"
        Effect = "Allow"
        Action = ["ssm:GetParameter"]
        Resource = [
          aws_ssm_parameter.owner_database_url.arn,
          aws_ssm_parameter.files_read_access_key_id.arn,
          aws_ssm_parameter.files_read_secret_access_key.arn,
        ]
      },
      {
        Sid      = "BackupBucket"
        Effect   = "Allow"
        Action   = ["s3:PutObject"]
        Resource = "${aws_s3_bucket.backups.arn}/*"
      },
      {
        # The source of the release whose CLI takes the backup, which the operator's backup job
        # puts there: the edge has no way to fetch it from a private repository.
        Sid      = "BackupCli"
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = "${aws_s3_bucket.backups.arn}/odeon/cli/*"
      },
    ]
  })
}

# Images kept in a private ECR registry: the edge logs in with its role before it pulls them
# (edge/deploy-site.sh). The server tasks pull through their execution roles.
locals {
  edge_ecr_registries = distinct([
    for image in [var.site_image, var.caddy_image] : split("/", image)[0]
    if can(regex("^[0-9]{12}\\.dkr\\.ecr\\.[a-z0-9-]+\\.amazonaws\\.com/", image))
  ])
}

resource "aws_iam_role_policy" "edge_ecr" {
  count = length(local.edge_ecr_registries) > 0 ? 1 : 0
  name  = "edge-ecr"
  role  = aws_iam_role.edge.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Login"
        Effect   = "Allow"
        Action   = ["ecr:GetAuthorizationToken"]
        Resource = "*"
      },
      {
        Sid    = "Pull"
        Effect = "Allow"
        Action = ["ecr:BatchCheckLayerAvailability", "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer"]
        Resource = [
          for registry in local.edge_ecr_registries :
          "arn:${data.aws_partition.current.partition}:ecr:${split(".", registry)[3]}:${split(".", registry)[0]}:repository/*"
        ]
      },
    ]
  })
}

resource "aws_iam_instance_profile" "edge" {
  name = "${local.id}-edge"
  role = aws_iam_role.edge.name
}

resource "aws_instance" "edge" {
  ami                    = data.aws_ssm_parameter.al2023_arm64.value
  instance_type          = var.edge_instance_type
  subnet_id              = aws_subnet.public[0].id
  vpc_security_group_ids = [aws_security_group.edge.id]
  iam_instance_profile   = aws_iam_instance_profile.edge.name

  metadata_options {
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }

  root_block_device {
    volume_type = "gp3"
    volume_size = var.edge_volume_size
    encrypted   = true
  }

  user_data = templatefile("${path.module}/edge/user-data.sh.tftpl", {
    compose_version       = local.compose_version
    compose_sha256        = local.compose_sha256
    compose_yml           = filebase64("${path.module}/edge/compose.yml")
    caddyfile             = filebase64("${path.module}/edge/Caddyfile")
    deploy_site_sh        = filebase64("${path.module}/edge/deploy-site.sh")
    region                = var.region
    log_group             = aws_cloudwatch_log_group.edge.name
    server_host           = local.server_dns
    api_host              = var.api_host
    acme_email            = var.acme_email
    tls_issuer            = var.tls_issuer
    site_image_parameter  = aws_ssm_parameter.site_image.name
    caddy_image_parameter = aws_ssm_parameter.caddy_image.name
  })

  tags = {
    Name          = "${local.id}-edge"
    odeon-install = local.id
  }

  # First boot starts the site and Caddy, which pull images and open log streams with the role's
  # policies. The policy named "edge" waits for the database (it names the owner parameter), so
  # without this the machine boots minutes before it may write its logs, and the unit fails.
  depends_on = [
    aws_iam_role_policy.edge,
    aws_iam_role_policy.edge_ecr,
    aws_iam_role_policy_attachment.edge_ssm,
  ]

  lifecycle {
    # A new AMI or edge configuration would replace the machine and drop every certificate: done
    # on purpose (README.md, Replacing the edge), never as a side effect of an apply.
    ignore_changes = [ami, user_data]
  }
}

resource "aws_eip" "edge" {
  domain = "vpc"
  tags   = { Name = "${local.id}-edge" }
}

resource "aws_eip_association" "edge" {
  allocation_id = aws_eip.edge.id
  instance_id   = aws_instance.edge.id
}
